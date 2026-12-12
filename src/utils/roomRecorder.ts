export interface RoomRecorderSources {
  cameraStream?: MediaStream | null;
  screenStream?: MediaStream | null;
  audioStreams?: Array<MediaStream | null | undefined>;
  participantNames?: string[];
}

export interface RecordedSessionResult {
  blob: Blob;
  mimeType: string;
  durationSeconds: number;
}

const SOFT_MAX_BYTES = 20 * 1024 * 1024;
const RECORDING_WIDTH = 960;
const RECORDING_HEIGHT = 540;
const RECORDING_FPS = 15;
const RECORDING_VIDEO_BPS = 420_000;

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'video/webm';
  }
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore probe error
    }
  }
  return '';
}

function hasLiveVideoTrack(stream: MediaStream | null | undefined): stream is MediaStream {
  if (!stream) return false;
  return stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled);
}

export class RoomRecorder {
  private readonly title: string;
  private readonly topic: string;
  private readonly hostName: string;
  private readonly onStatusChange?: (recording: boolean) => void;
  private readonly onAutoStop?: (result: RecordedSessionResult) => void;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private audioCtx: AudioContext | null = null;
  private audioDest: MediaStreamAudioDestinationNode | null = null;
  private connectedAudioTracks = new Map<
    string,
    { track: MediaStreamTrack; source: MediaStreamAudioSourceNode }
  >();
  private drawTimer: number | null = null;
  private canvasStream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private totalBytes = 0;
  private startedAt = 0;
  private mimeType = 'video/webm';
  private activeVisualStream: MediaStream | null = null;
  private participantNames: string[] = [];
  private isRecordingFlag = false;
  private stopPromise: Promise<RecordedSessionResult | null> | null = null;
  private autoStopTriggered = false;

  constructor(opts: {
    title: string;
    topic?: string;
    hostName: string;
    onStatusChange?: (recording: boolean) => void;
    onAutoStop?: (result: RecordedSessionResult) => void;
  }) {
    this.title = opts.title || 'Live Study Session';
    this.topic = opts.topic || 'PeerGroup Live';
    this.hostName = opts.hostName || 'Session Host';
    this.onStatusChange = opts.onStatusChange;
    this.onAutoStop = opts.onAutoStop;
  }

  static isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof document !== 'undefined' &&
      typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function'
    );
  }

  get recording(): boolean {
    return this.isRecordingFlag;
  }

  start(): boolean {
    if (this.isRecordingFlag) return true;
    if (!RoomRecorder.isSupported()) return false;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = RECORDING_WIDTH;
      canvas.height = RECORDING_HEIGHT;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;

      const videoEl = document.createElement('video');
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;

      this.canvas = canvas;
      this.ctx = ctx;
      this.videoEl = videoEl;
      this.chunks = [];
      this.totalBytes = 0;
      this.startedAt = Date.now();
      this.stopPromise = null;
      this.autoStopTriggered = false;

      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextCtor) {
        this.audioCtx = new AudioContextCtor();
        this.audioDest = this.audioCtx.createMediaStreamDestination();
        this.audioCtx.resume().catch(() => {});
      }

      this.drawFrame();
      this.drawTimer = window.setInterval(
        () => this.drawFrame(),
        Math.round(1000 / RECORDING_FPS)
      );

      const canvasStream = canvas.captureStream(RECORDING_FPS);
      this.canvasStream = canvasStream;

      const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
      if (this.audioDest) {
        tracks.push(...this.audioDest.stream.getAudioTracks());
      }
      const combinedStream = new MediaStream(tracks);

      const chosenMime = pickSupportedMimeType();
      this.mimeType = chosenMime || 'video/webm';

      const recorder = chosenMime
        ? new MediaRecorder(combinedStream, {
            mimeType: chosenMime,
            videoBitsPerSecond: RECORDING_VIDEO_BPS,
            audioBitsPerSecond: 64_000,
          })
        : new MediaRecorder(combinedStream);

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          this.chunks.push(event.data);
          this.totalBytes += event.data.size;
          if (
            this.totalBytes >= SOFT_MAX_BYTES &&
            !this.autoStopTriggered &&
            this.recorder?.state === 'recording'
          ) {
            this.autoStopTriggered = true;
            void this.stop().then((result) => {
              if (result && this.onAutoStop) {
                this.onAutoStop(result);
              }
            });
          }
        }
      };

      recorder.onstop = () => {
        this.isRecordingFlag = false;
        this.onStatusChange?.(false);
      };

      recorder.start(1000);
      this.recorder = recorder;
      this.isRecordingFlag = true;
      this.onStatusChange?.(true);
      return true;
    } catch {
      this.cleanupResources();
      return false;
    }
  }

  updateSources(sources: RoomRecorderSources) {
    if (sources.participantNames) {
      this.participantNames = sources.participantNames;
    }

    const nextVisual = hasLiveVideoTrack(sources.screenStream)
      ? sources.screenStream
      : hasLiveVideoTrack(sources.cameraStream)
      ? sources.cameraStream
      : null;

    if (this.videoEl && nextVisual !== this.activeVisualStream) {
      this.activeVisualStream = nextVisual;
      this.videoEl.srcObject = nextVisual;
      if (nextVisual) {
        this.videoEl.play().catch(() => {});
      }
    }

    if (!this.audioCtx || !this.audioDest) return;
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    const desiredTracks = new Map<string, MediaStreamTrack>();
    const allCandidateStreams = [
      sources.cameraStream,
      sources.screenStream,
      ...(sources.audioStreams || []),
    ];

    for (const stream of allCandidateStreams) {
      if (!stream) continue;
      for (const track of stream.getAudioTracks()) {
        if (track.readyState === 'live') {
          desiredTracks.set(track.id, track);
        }
      }
    }

    // Disconnect removed or ended audio tracks
    for (const [trackId, entry] of this.connectedAudioTracks.entries()) {
      if (!desiredTracks.has(trackId) || entry.track.readyState !== 'live') {
        try {
          entry.source.disconnect();
        } catch {
          // Ignore disconnect errors
        }
        this.connectedAudioTracks.delete(trackId);
      }
    }

    // Connect new live audio tracks
    for (const [trackId, track] of desiredTracks.entries()) {
      if (this.connectedAudioTracks.has(trackId)) continue;
      try {
        const singleStream = new MediaStream([track]);
        const source = this.audioCtx.createMediaStreamSource(singleStream);
        source.connect(this.audioDest);
        this.connectedAudioTracks.set(trackId, { track, source });
      } catch {
        // Ignore browser audio-graph restrictions on specific tracks
      }
    }
  }

  async stop(): Promise<RecordedSessionResult | null> {
    if (this.stopPromise) return this.stopPromise;

    this.stopPromise = new Promise<RecordedSessionResult | null>((resolve) => {
      const recorder = this.recorder;
      if (!recorder) {
        this.cleanupResources();
        resolve(null);
        return;
      }

      const durationSeconds = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
      const finalize = () => {
        const mimeType = recorder.mimeType || this.mimeType || 'video/webm';
        const blob = new Blob(this.chunks, { type: mimeType.split(';')[0] || 'video/webm' });
        this.cleanupResources();
        if (blob.size < 1024) {
          resolve(null);
          return;
        }
        resolve({
          blob,
          mimeType: mimeType.split(';')[0] || 'video/webm',
          durationSeconds,
        });
      };

      if (recorder.state === 'inactive') {
        finalize();
        return;
      }

      const timeout = window.setTimeout(() => finalize(), 2500);
      recorder.onstop = () => {
        window.clearTimeout(timeout);
        this.isRecordingFlag = false;
        this.onStatusChange?.(false);
        finalize();
      };

      try {
        recorder.stop();
      } catch {
        window.clearTimeout(timeout);
        finalize();
      }
    });

    return this.stopPromise;
  }

  private drawFrame() {
    const canvas = this.canvas;
    const ctx = this.ctx;
    if (!canvas || !ctx) return;

    const w = canvas.width;
    const h = canvas.height;

    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#040b18');
    bg.addColorStop(1, '#0b1830');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const videoEl = this.videoEl;
    const hasVideo =
      Boolean(this.activeVisualStream) &&
      videoEl &&
      videoEl.readyState >= 2 &&
      videoEl.videoWidth > 0 &&
      videoEl.videoHeight > 0;

    if (hasVideo && videoEl) {
      const vw = videoEl.videoWidth;
      const vh = videoEl.videoHeight;
      const scale = Math.min((w - 64) / vw, (h - 140) / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      const dx = (w - dw) / 2;
      const dy = 84 + (h - 116 - dh) / 2;

      ctx.save();
      ctx.fillStyle = '#071122';
      ctx.fillRect(dx - 4, dy - 4, dw + 8, dh + 8);
      ctx.drawImage(videoEl, dx, dy, dw, dh);
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 212, 255, 0.25)';
      ctx.lineWidth = 2;
      ctx.fillStyle = 'rgba(13, 25, 48, 0.85)';
      ctx.fillRect(80, 120, w - 160, h - 200);
      ctx.strokeRect(80, 120, w - 160, h - 200);

      ctx.fillStyle = '#00d4ff';
      ctx.font = '600 18px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.topic.toUpperCase(), w / 2, h / 2 - 48);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 36px Inter, system-ui, sans-serif';
      ctx.fillText(this.title.slice(0, 48), w / 2, h / 2);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 20px Inter, system-ui, sans-serif';
      const peersText =
        this.participantNames.length > 0
          ? `Peers in room: ${this.participantNames.slice(0, 4).join(', ')}`
          : `Hosted by ${this.hostName}`;
      ctx.fillText(peersText, w / 2, h / 2 + 48);
      ctx.restore();
    }

    // Header overlay bar
    ctx.save();
    ctx.fillStyle = 'rgba(4, 10, 22, 0.82)';
    ctx.fillRect(0, 0, w, 64);

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(36, 32, 7, 0, Math.PI * 2);
    ctx.fill();

    const elapsed = Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000));
    const mins = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const secs = String(elapsed % 60).padStart(2, '0');

    ctx.fillStyle = '#f8fafc';
    ctx.font = '600 18px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`REC ${mins}:${secs} · ${this.title.slice(0, 44)}`, 54, 38);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 15px Inter, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`Host: ${this.hostName} · PeerGroup`, w - 32, 37);
    ctx.restore();
  }

  private cleanupResources() {
    this.isRecordingFlag = false;
    if (this.drawTimer !== null) {
      window.clearInterval(this.drawTimer);
      this.drawTimer = null;
    }
    for (const entry of this.connectedAudioTracks.values()) {
      try {
        entry.source.disconnect();
      } catch {
        // Ignore
      }
    }
    this.connectedAudioTracks.clear();

    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.audioDest = null;
    }

    if (this.canvasStream) {
      this.canvasStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore
        }
      });
      this.canvasStream = null;
    }

    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }

    this.activeVisualStream = null;
    this.recorder = null;
    this.canvas = null;
    this.ctx = null;
  }
}
