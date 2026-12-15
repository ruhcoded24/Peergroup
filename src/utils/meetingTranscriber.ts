export interface TranscriberAudioSources {
  localStream?: MediaStream | null;
  screenStream?: MediaStream | null;
  remoteStreams?: Record<string, MediaStream>;
  remoteScreenStream?: MediaStream | null;
  remoteScreenPeerId?: string | null;
  participantNames?: Record<string, string>;
}

export interface TranscriberChunkPayload {
  audioBase64: string;
  mimeType: string;
  speakerId: string;
  speakerName: string;
  timestampMs: number;
  seq: number;
}

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_DURATION_MS = 6_000;
const MIN_PAUSE_FLUSH_MS = 3_500;
const TRAILING_SILENCE_MS = 450;
const MIN_RMS_SPEECH_THRESHOLD = 0.008;

function downsampleTo16kHz(
  input: Float32Array,
  inputSampleRate: number
): Int16Array {
  if (inputSampleRate <= 0 || input.length === 0) {
    return new Int16Array(0);
  }
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    const avg = count > 0 ? sum / count : input[start] ?? 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Encodes raw float audio samples into a standalone 16kHz mono PCM WAV chunk
 * purely in memory and zeroes temporary buffers immediately.
 */
export function encodePcm16ToWavBase64(
  samples: Float32Array,
  sourceSampleRate: number
): string {
  const pcm = downsampleTo16kHz(samples, sourceSampleRate);
  if (pcm.length === 0) return '';

  const dataByteLength = pcm.length * 2;
  const wavBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(wavBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(offset, pcm[i], true);
    offset += 2;
  }

  const bytes = new Uint8Array(wavBuffer);
  const base64 = uint8ToBase64(bytes);

  // Zero temporary audio buffers immediately
  pcm.fill(0);
  bytes.fill(0);

  return base64;
}

interface ConnectedTrackEntry {
  trackId: string;
  peerId: string;
  peerName: string;
  streamSource: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  freqBins: Float32Array<ArrayBuffer>;
}

/**
 * Ephemeral mixed-meeting audio transcriber:
 * Combines ZEGOCLOUD local + remote + screen-share audio tracks via Web Audio,
 * detects dominant active speaker per 2.4s window, emits single standalone WAV chunks
 * over WebSocket, and immediately zeroes all temporary audio buffers.
 * Never uses MediaRecorder and never saves or persists any audio.
 */
export class MeetingAudioTranscriber {
  private readonly localUserId: string;
  private readonly localUserName: string;
  private readonly onChunkReady: (chunk: TranscriberChunkPayload) => void;
  private readonly onAudioLevel?: (level: number) => void;

  private audioCtx: AudioContext | null = null;
  private mixGain: GainNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private tracks = new Map<string, ConnectedTrackEntry>();
  private participantNames: Record<string, string> = {};

  private sampleChunks: Float32Array[] = [];
  private accumulatedSamples = 0;
  private trailingSilenceSamples = 0;
  private startedAt = 0;
  private seq = 0;
  private active = false;
  private speakerEnergy = new Map<string, { name: string; energy: number }>();

  constructor(opts: {
    localUserId: string;
    localUserName: string;
    onChunkReady: (chunk: TranscriberChunkPayload) => void;
    onAudioLevel?: (level: number) => void;
  }) {
    this.localUserId = opts.localUserId;
    this.localUserName = opts.localUserName;
    this.onChunkReady = opts.onChunkReady;
    this.onAudioLevel = opts.onAudioLevel;
  }

  static isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      Boolean(
        window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext
      )
    );
  }

  get running(): boolean {
    return this.active;
  }

  start(sources?: TranscriberAudioSources): boolean {
    if (this.active) return true;
    if (!MeetingAudioTranscriber.isSupported()) return false;

    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return false;

    try {
      const ctx = new Ctor();
      const mixGain = ctx.createGain();
      mixGain.gain.value = 1;

      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      mixGain.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      this.audioCtx = ctx;
      this.mixGain = mixGain;
      this.processor = processor;
      this.silentGain = silentGain;
      this.sampleChunks = [];
      this.accumulatedSamples = 0;
      this.trailingSilenceSamples = 0;
      this.speakerEnergy.clear();
      this.startedAt = Date.now();
      this.active = true;

      ctx.resume().catch(() => {});

      processor.onaudioprocess = (event) => {
        if (!this.active || !this.audioCtx) return;
        const channelData = event.inputBuffer.getChannelData(0);
        if (!channelData || channelData.length === 0) return;

        // Copy samples for this small frame and meter active speakers
        const copy = new Float32Array(channelData.length);
        copy.set(channelData);
        this.sampleChunks.push(copy);
        this.accumulatedSamples += copy.length;

        let frameSumSq = 0;
        for (let i = 0; i < copy.length; i++) {
          frameSumSq += copy[i] * copy[i];
        }
        const frameRms = Math.sqrt(frameSumSq / copy.length);
        if (frameRms < MIN_RMS_SPEECH_THRESHOLD) {
          this.trailingSilenceSamples += copy.length;
        } else {
          this.trailingSilenceSamples = 0;
        }

        this.sampleSpeakerEnergies();

        const sampleRate = this.audioCtx.sampleRate;
        const maxSamples = Math.floor((sampleRate * CHUNK_DURATION_MS) / 1000);
        const minPauseSamples = Math.floor(
          (sampleRate * MIN_PAUSE_FLUSH_MS) / 1000
        );
        const silenceSamplesNeeded = Math.floor(
          (sampleRate * TRAILING_SILENCE_MS) / 1000
        );

        if (
          this.accumulatedSamples >= maxSamples ||
          (this.accumulatedSamples >= minPauseSamples &&
            this.trailingSilenceSamples >= silenceSamplesNeeded)
        ) {
          this.trailingSilenceSamples = 0;
          this.flushBufferedSamples();
        }
      };

      if (sources) {
        this.updateSources(sources);
      }
      return true;
    } catch {
      this.stop();
      return false;
    }
  }

  updateSources(sources: TranscriberAudioSources): void {
    if (!this.active || !this.audioCtx || !this.mixGain) return;
    if (sources.participantNames) {
      this.participantNames = { ...sources.participantNames };
    }

    const desiredTracks = new Map<
      string,
      { track: MediaStreamTrack; stream: MediaStream; peerId: string; peerName: string }
    >();

    const registerStream = (
      stream: MediaStream | null | undefined,
      peerId: string,
      peerName: string
    ) => {
      if (!stream) return;
      for (const track of stream.getAudioTracks()) {
        if (track.readyState !== 'live') continue;
        if (!desiredTracks.has(track.id)) {
          desiredTracks.set(track.id, { track, stream, peerId, peerName });
        }
      }
    };

    registerStream(sources.localStream, this.localUserId, this.localUserName);
    registerStream(sources.screenStream, this.localUserId, this.localUserName);

    if (sources.remoteStreams) {
      for (const [peerId, stream] of Object.entries(sources.remoteStreams)) {
        const peerName = this.participantNames[peerId] || 'Peer';
        registerStream(stream, peerId, peerName);
      }
    }

    if (sources.remoteScreenStream && sources.remoteScreenPeerId) {
      const peerName =
        this.participantNames[sources.remoteScreenPeerId] || 'Peer';
      registerStream(
        sources.remoteScreenStream,
        sources.remoteScreenPeerId,
        peerName
      );
    }

    // Disconnect tracks that are no longer live
    for (const [trackId, entry] of this.tracks.entries()) {
      if (!desiredTracks.has(trackId)) {
        try {
          entry.streamSource.disconnect();
          entry.analyser.disconnect();
        } catch {
          // Ignore already disconnected node
        }
        this.tracks.delete(trackId);
      }
    }

    // Connect newly arrived audio tracks
    for (const [trackId, info] of desiredTracks.entries()) {
      const existing = this.tracks.get(trackId);
      if (existing) {
        existing.peerName = info.peerName;
        continue;
      }
      try {
        const singleTrackStream = new MediaStream([info.track]);
        const streamSource = this.audioCtx.createMediaStreamSource(singleTrackStream);
        const analyser = this.audioCtx.createAnalyser();
        analyser.fftSize = 256;
        streamSource.connect(analyser);
        streamSource.connect(this.mixGain);
        this.tracks.set(trackId, {
          trackId,
          peerId: info.peerId,
          peerName: info.peerName,
          streamSource,
          analyser,
          freqBins: new Float32Array(analyser.fftSize),
        });
      } catch {
        // Ignore single-track connect failure
      }
    }
  }

  private sampleSpeakerEnergies(): void {
    for (const entry of this.tracks.values()) {
      try {
        entry.analyser.getFloatTimeDomainData(entry.freqBins);
        let sumSq = 0;
        for (let i = 0; i < entry.freqBins.length; i++) {
          const v = entry.freqBins[i];
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, entry.freqBins.length));
        const prev = this.speakerEnergy.get(entry.peerId) ?? {
          name: entry.peerName,
          energy: 0,
        };
        prev.name = entry.peerName;
        prev.energy += rms;
        this.speakerEnergy.set(entry.peerId, prev);
      } catch {
        // Ignore meter error
      }
    }
  }

  private flushBufferedSamples(): void {
    if (!this.audioCtx || this.accumulatedSamples === 0) return;

    const merged = new Float32Array(this.accumulatedSamples);
    let offset = 0;
    let sumSq = 0;
    for (const chunk of this.sampleChunks) {
      merged.set(chunk, offset);
      for (let i = 0; i < chunk.length; i++) {
        sumSq += chunk[i] * chunk[i];
      }
      offset += chunk.length;
      chunk.fill(0);
    }
    this.sampleChunks = [];
    this.accumulatedSamples = 0;

    const rms = Math.sqrt(sumSq / Math.max(1, merged.length));
    this.onAudioLevel?.(Math.min(1, rms * 8));

    // Determine dominant speaker in this window
    let dominantId = this.localUserId;
    let dominantName = this.localUserName;
    let maxEnergy = -1;
    for (const [peerId, info] of this.speakerEnergy.entries()) {
      if (info.energy > maxEnergy) {
        maxEnergy = info.energy;
        dominantId = peerId;
        dominantName = info.name;
      }
    }
    this.speakerEnergy.clear();

    if (rms < MIN_RMS_SPEECH_THRESHOLD) {
      merged.fill(0);
      return;
    }

    const audioBase64 = encodePcm16ToWavBase64(merged, this.audioCtx.sampleRate);
    merged.fill(0);

    if (!audioBase64) return;
    this.seq += 1;
    this.onChunkReady({
      audioBase64,
      mimeType: 'audio/wav',
      speakerId: dominantId,
      speakerName: dominantName,
      timestampMs: Math.max(0, Date.now() - this.startedAt),
      seq: this.seq,
    });
  }

  stop(flushPending = false): void {
    if (flushPending && this.active) {
      this.flushBufferedSamples();
    }
    this.active = false;

    for (const chunk of this.sampleChunks) {
      chunk.fill(0);
    }
    this.sampleChunks = [];
    this.accumulatedSamples = 0;
    this.speakerEnergy.clear();

    for (const entry of this.tracks.values()) {
      try {
        entry.streamSource.disconnect();
        entry.analyser.disconnect();
      } catch {
        // Ignore
      }
    }
    this.tracks.clear();

    if (this.processor) {
      this.processor.onaudioprocess = null;
      try {
        this.processor.disconnect();
      } catch {
        // Ignore
      }
      this.processor = null;
    }
    if (this.mixGain) {
      try {
        this.mixGain.disconnect();
      } catch {
        // Ignore
      }
      this.mixGain = null;
    }
    if (this.silentGain) {
      try {
        this.silentGain.disconnect();
      } catch {
        // Ignore
      }
      this.silentGain = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}
