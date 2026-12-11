import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Check,
  Circle,
  Clock,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Send,
  Shield,
  Smile,
  Star,
  Unlock,
  UserCheck,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import {
  mockVideoProvider,
  type LiveRoomConfig,
  type LiveRoomParticipant,
  type LiveWaitingPeer,
} from '../services/videoProvider';
import {
  broadcastRoomReaction,
  realtimeClient,
} from '../services/realtimeClient';
import { PeerAvatar } from './PeerAvatar';
import { StudyAvatar3D } from './StudyAvatar3D';

interface LiveVideoRoomProps {
  config: LiveRoomConfig;
  currentUser: { id: string; name: string; photoUrl: string };
  onLeave: (completionSummary?: {
    markCompleted: boolean;
    rating?: number;
    reviewComment?: string;
    personalNotes?: string;
  }) => void;
}

interface RoomChatMessage {
  id: string;
  author: string;
  text: string;
  time: string;
}

interface FloatingReaction {
  id: string;
  peerId: string;
  emoji: string;
  offsetX: number;
}

const REACTION_OPTIONS = [
  { emoji: '👍', label: 'Thumbs up' },
  { emoji: '👏', label: 'Clap' },
  { emoji: '❤️', label: 'Heart' },
  { emoji: '😂', label: 'Laugh' },
  { emoji: '🎉', label: 'Celebrate' },
  { emoji: '💡', label: 'Idea' },
  { emoji: '❓', label: 'Question' },
] as const;

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function LiveVideoRoom({
  config,
  currentUser,
  onLeave,
}: LiveVideoRoomProps) {
  const connection = useMemo(
    () => mockVideoProvider.connect(config, currentUser),
    [config, currentUser]
  );

  const [participants, setParticipants] = useState<LiveRoomParticipant[]>(
    connection.initialParticipants
  );
  const [waitingRoom, setWaitingRoom] = useState<LiveWaitingPeer[]>(
    connection.initialWaitingRoom
  );
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [screenSharing, setScreenSharing] = useState(false);
  const [recordingPlaceholder, setRecordingPlaceholder] = useState(false);
  const [roomLocked, setRoomLocked] = useState(false);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [hasLocalVideoTrack, setHasLocalVideoTrack] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false);
  const [activeReactions, setActiveReactions] = useState<FloatingReaction[]>([]);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const reactionPickerRef = useRef<HTMLDivElement | null>(null);
  const reactionButtonRef = useRef<HTMLButtonElement | null>(null);
  const reactionItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const reactionTimersRef = useRef<number[]>([]);

  const [sidePanel, setSidePanel] = useState<'chat' | 'participants' | 'host'>('chat');
  const [chatInput, setChatInput] = useState('');
  const [messages, setMessages] = useState<RoomChatMessage[]>([
    {
      id: 'sys-1',
      author: config.hostName,
      text: `Welcome to ${config.title}! Live WebRTC audio/video & room chat are connected.`,
      time: '00:00',
    },
  ]);
  const [hostNotice, setHostNotice] = useState<string | null>(null);

  // Post-session leave & rating modal
  const [leavePromptOpen, setLeavePromptOpen] = useState(false);
  const [markCompleted, setMarkCompleted] = useState(true);
  const [rating, setRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [personalNotes, setPersonalNotes] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Attempt real camera & microphone acquisition with graceful fallback
  useEffect(() => {
    let active = true;
    async function initMedia() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraOn(false);
        setMicOn(false);
        setMediaNotice(
          'Camera & mic preview unavailable in this browser context; joined in avatar mode.'
        );
        return;
      }

      let stream: MediaStream | null = null;
      let lastErr: unknown = null;

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
      } catch (err) {
        lastErr = err;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
          if (active) {
            setMicOn(false);
            setMediaNotice('Microphone unavailable — camera connected without audio.');
          }
        } catch (videoErr) {
          lastErr = videoErr;
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: false,
              audio: true,
            });
            if (active) {
              setCameraOn(false);
              setMediaNotice('Camera unavailable — microphone connected in avatar mode.');
            }
          } catch (audioErr) {
            lastErr = audioErr;
          }
        }
      }

      if (!active) {
        stream?.getTracks().forEach((t) => t.stop());
        return;
      }

      if (stream) {
        localStreamRef.current = stream;
        setLocalStream(stream);
        const hasVideo = stream.getVideoTracks().length > 0;
        setHasLocalVideoTrack(hasVideo);
        if (!hasVideo) {
          setCameraOn(false);
        }
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
          localVideoRef.current.play().catch(() => {});
        }
      } else {
        setCameraOn(false);
        setMicOn(false);
        const errName =
          typeof lastErr === 'object' && lastErr !== null && 'name' in lastErr
            ? String((lastErr as { name?: unknown }).name)
            : '';
        setMediaNotice(
          errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
            ? 'Camera/microphone permission was denied. Allow access in your browser site settings, then click Camera to retry.'
            : 'No camera/microphone detected or device is in use by another app — joined in peer avatar mode.'
        );
      }
    }
    initMedia();

    return () => {
      active = false;
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      for (const pc of peerConnectionsRef.current.values()) {
        pc.close();
      }
      peerConnectionsRef.current.clear();
      for (const timer of reactionTimersRef.current) {
        window.clearTimeout(timer);
      }
      reactionTimersRef.current = [];
    };
  }, []);

  const spawnReactionBubble = useCallback(
    (peerId: string, emoji: string, id?: string) => {
      const reactionId =
        id || `react-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const offsetX = Math.round((Math.random() - 0.5) * 48);
      setActiveReactions((prev) => [
        ...prev.slice(-24),
        { id: reactionId, peerId, emoji, offsetX },
      ]);
      const timer = window.setTimeout(() => {
        setActiveReactions((prev) => prev.filter((item) => item.id !== reactionId));
      }, 2200);
      reactionTimersRef.current.push(timer);
    },
    []
  );

  // Focus first reaction item when picker opens and close on outside click / Escape
  useEffect(() => {
    if (!reactionPickerOpen) return;

    const frame = window.requestAnimationFrame(() => {
      reactionItemRefs.current[0]?.focus();
    });

    const handlePointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (
        reactionPickerRef.current?.contains(target) ||
        reactionButtonRef.current?.contains(target)
      ) {
        return;
      }
      setReactionPickerOpen(false);
    };

    const handleWindowKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        setReactionPickerOpen(false);
        reactionButtonRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [reactionPickerOpen]);

  // Attach local MediaStream whenever the <video> element mounts or stream/camera state updates
  const attachLocalVideo = (node: HTMLVideoElement | null) => {
    localVideoRef.current = node;
    if (node && localStream && cameraOn && node.srcObject !== localStream) {
      node.srcObject = localStream;
      node.play().catch(() => {});
    }
  };

  useEffect(() => {
    const el = localVideoRef.current;
    if (!el) return;
    if (cameraOn && localStream) {
      if (el.srcObject !== localStream) {
        el.srcObject = localStream;
      }
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [cameraOn, localStream, hasLocalVideoTrack]);

  // Attach screen share MediaStream whenever the screen <video> element mounts
  const attachScreenVideo = (node: HTMLVideoElement | null) => {
    screenVideoRef.current = node;
    if (node && screenStream && screenSharing && node.srcObject !== screenStream) {
      node.srcObject = screenStream;
      node.play().catch(() => {});
    }
  };

  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el) return;
    if (screenSharing && screenStream) {
      if (el.srcObject !== screenStream) {
        el.srcObject = screenStream;
      }
      el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [screenSharing, screenStream]);

  // Sync live track mute states
  useEffect(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = micOn;
      });
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = cameraOn;
      });
    }
    setParticipants((prev) =>
      prev.map((p) => (p.id === currentUser.id ? { ...p, micOn, cameraOn } : p))
    );
  }, [micOn, cameraOn, currentUser.id]);

  // Real WebSocket room chat, presence, host controls & WebRTC SDP/ICE signaling
  useEffect(() => {
    realtimeClient.send({ type: 'room:join', roomId: config.roomId });

    const createRtcPeer = (remotePeerId: string): RTCPeerConnection => {
      const existing = peerConnectionsRef.current.get(remotePeerId);
      if (existing) return existing;
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }
      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          realtimeClient.send({
            type: 'rtc:ice-candidate',
            roomId: config.roomId,
            targetPeerId: remotePeerId,
            payload: ev.candidate,
          });
        }
      };
      peerConnectionsRef.current.set(remotePeerId, pc);
      return pc;
    };

    const unsubscribe = realtimeClient.subscribe((event) => {
      if (event.roomId !== config.roomId) return;

      if (event.type === 'room:chat') {
        const senderId = String(event.senderId || '');
        if (senderId === currentUser.id) return;
        setMessages((prev) => [
          ...prev,
          {
            id: String(event.id || `ws-${Date.now()}`),
            author: String(event.authorName || 'Peer'),
            text: String(event.body || ''),
            time: String(event.timestamp || ''),
          },
        ]);
      } else if (event.type === 'room:control') {
        if (event.action === 'mute-all' && !config.isCurrentUserHost) {
          setMicOn(false);
          setHostNotice('The session host muted participants.');
        }
      } else if (event.type === 'room:reaction') {
        const peerId = String(event.peerId || '');
        const emoji = String(event.emoji || '');
        const id = String(event.id || '');
        if (peerId && emoji && peerId !== currentUser.id) {
          spawnReactionBubble(peerId, emoji, id || undefined);
        }
      } else if (event.type === 'rtc:peer-joined') {
        const remoteId = String(event.peerId || '');
        if (remoteId && remoteId !== currentUser.id && typeof RTCPeerConnection !== 'undefined') {
          const pc = createRtcPeer(remoteId);
          pc.createOffer()
            .then((offer) => pc.setLocalDescription(offer).then(() => offer))
            .then((offer) => {
              realtimeClient.send({
                type: 'rtc:offer',
                roomId: config.roomId,
                targetPeerId: remoteId,
                payload: offer,
              });
            })
            .catch(() => {
              // Ignore signaling race
            });
        }
      } else if (event.type === 'rtc:offer' && typeof RTCPeerConnection !== 'undefined') {
        const fromId = String(event.fromPeerId || '');
        const offer = event.payload as RTCSessionDescriptionInit;
        if (fromId && offer) {
          const pc = createRtcPeer(fromId);
          pc.setRemoteDescription(new RTCSessionDescription(offer))
            .then(() => pc.createAnswer())
            .then((ans) => pc.setLocalDescription(ans).then(() => ans))
            .then((ans) => {
              realtimeClient.send({
                type: 'rtc:answer',
                roomId: config.roomId,
                targetPeerId: fromId,
                payload: ans,
              });
            })
            .catch(() => {});
        }
      } else if (event.type === 'rtc:answer') {
        const fromId = String(event.fromPeerId || '');
        const ans = event.payload as RTCSessionDescriptionInit;
        const pc = peerConnectionsRef.current.get(fromId);
        if (pc && ans) {
          pc.setRemoteDescription(new RTCSessionDescription(ans)).catch(() => {});
        }
      } else if (event.type === 'rtc:ice-candidate') {
        const fromId = String(event.fromPeerId || '');
        const candidate = event.payload as RTCIceCandidateInit;
        const pc = peerConnectionsRef.current.get(fromId);
        if (pc && candidate) {
          pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
        }
      }
    });

    return () => {
      realtimeClient.send({ type: 'room:leave', roomId: config.roomId });
      unsubscribe();
    };
  }, [config.roomId, config.isCurrentUserHost, currentUser.id, spawnReactionBubble]);

  const handleSendReaction = (emoji: string) => {
    const reactionId = `react-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    spawnReactionBubble(currentUser.id, emoji, reactionId);
    broadcastRoomReaction({
      id: reactionId,
      roomId: config.roomId,
      peerId: currentUser.id,
      peerName: currentUser.name,
      emoji,
    });
    setReactionPickerOpen(false);
    reactionButtonRef.current?.focus();
  };

  const handlePickerKeyDown = (
    e: ReactKeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) => {
    const count = REACTION_OPTIONS.length;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      reactionItemRefs.current[(currentIndex + 1) % count]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      reactionItemRefs.current[(currentIndex - 1 + count) % count]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      reactionItemRefs.current[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      reactionItemRefs.current[count - 1]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setReactionPickerOpen(false);
      reactionButtonRef.current?.focus();
    }
  };

  const atCapacity = participants.length >= config.maxParticipants;

  const handleToggleCamera = async () => {
    if (cameraOn) {
      // Stop video tracks completely so hardware webcam & indicator LED turn off
      const existingVideoTracks = localStreamRef.current?.getVideoTracks() ?? [];
      existingVideoTracks.forEach((t) => {
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      for (const pc of peerConnectionsRef.current.values()) {
        for (const sender of pc.getSenders()) {
          if (sender.track?.kind === 'video') {
            sender.replaceTrack(null).catch(() => {});
          }
        }
      }
      const remainingAudio = localStreamRef.current?.getAudioTracks() ?? [];
      const audioOnlyStream =
        remainingAudio.length > 0 ? new MediaStream(remainingAudio) : null;
      localStreamRef.current = audioOnlyStream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      setLocalStream(audioOnlyStream);
      setHasLocalVideoTrack(false);
      setCameraOn(false);
      return;
    }

    const existingVideoTracks = localStreamRef.current?.getVideoTracks() ?? [];
    const hasLiveVideo = existingVideoTracks.some((t) => t.readyState === 'live');
    if (hasLiveVideo) {
      setCameraOn(true);
      setMediaNotice(null);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaNotice('Camera access is not supported in this browser window.');
      return;
    }

    try {
      const videoOnlyStream = await navigator.mediaDevices.getUserMedia({ video: true });
      const newVideoTrack = videoOnlyStream.getVideoTracks()[0];
      if (!newVideoTrack) {
        setMediaNotice('No camera video track detected.');
        return;
      }
      const existingAudioTracks = localStreamRef.current?.getAudioTracks() ?? [];
      const merged = new MediaStream([...existingAudioTracks, newVideoTrack]);
      localStreamRef.current = merged;
      for (const pc of peerConnectionsRef.current.values()) {
        const videoSender = pc
          .getSenders()
          .find((s) => s.track === null || s.track.kind === 'video');
        if (videoSender) {
          videoSender.replaceTrack(newVideoTrack).catch(() => {});
        } else {
          pc.addTrack(newVideoTrack, merged);
        }
      }
      setLocalStream(merged);
      setHasLocalVideoTrack(true);
      setCameraOn(true);
      setMediaNotice(null);
    } catch (err) {
      const errName =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      setCameraOn(false);
      setMediaNotice(
        errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
          ? 'Camera permission is blocked. Allow camera access in your browser site settings and try again.'
          : 'Could not start camera — make sure no other app is using it.'
      );
    }
  };

  const handleToggleScreenShare = async () => {
    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenStream(null);
      setScreenSharing(false);
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMediaNotice(
        'Screen sharing is unavailable in this browser window. Open http://localhost:3000 in Chrome or Edge for full screen sharing.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      screenStreamRef.current = stream;
      setScreenStream(stream);
      setScreenSharing(true);
      setMediaNotice(null);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        screenStreamRef.current = null;
        setScreenStream(null);
        setScreenSharing(false);
      });
    } catch (err) {
      const errName =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      const errDetail = errName ? ` (${errName})` : '';
      setScreenSharing(false);
      setScreenStream(null);
      setMediaNotice(
        errName === 'NotAllowedError' || errName === 'AbortError'
          ? 'Screen share was cancelled or blocked. If you are using an embedded browser pane, open http://localhost:3000 in Chrome or Edge.'
          : `Native screen sharing is not supported in this embedded browser window${errDetail}. Open http://localhost:3000 in Chrome or Edge to share your screen.`
      );
    }
  };

  const handleSendChat = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed) return;
    const msg: RoomChatMessage = {
      id: `chat-${Date.now()}`,
      author: `${currentUser.name} (You)`,
      text: trimmed,
      time: formatTimer(elapsedSeconds),
    };
    setMessages((prev) => [...prev, msg]);
    realtimeClient.send({
      type: 'room:chat',
      roomId: config.roomId,
      body: trimmed,
    });
    setChatInput('');
  };

  const handleAdmitPeer = (peer: LiveWaitingPeer) => {
    if (atCapacity) {
      setHostNotice(
        `Room is at maximum capacity (${config.maxParticipants} peers).`
      );
      return;
    }
    setWaitingRoom((prev) => prev.filter((w) => w.id !== peer.id));
    setParticipants((prev) => [
      ...prev,
      {
        id: peer.id,
        name: peer.name,
        photoUrl: peer.photoUrl,
        isHost: false,
        micOn: false,
        cameraOn: true,
      },
    ]);
    setHostNotice(`${peer.name} joined the live room.`);
  };

  const handleDeclinePeer = (peerId: string) => {
    setWaitingRoom((prev) => prev.filter((w) => w.id !== peerId));
  };

  const handleMuteAllPeers = () => {
    setParticipants((prev) =>
      prev.map((p) => (p.isHost ? p : { ...p, micOn: false }))
    );
    realtimeClient.send({
      type: 'room:control',
      roomId: config.roomId,
      action: 'mute-all',
    });
    setHostNotice('All participating peers have been muted.');
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-[#020612] text-[#F8FAFC]"
      data-testid="live-video-room"
    >
      {/* Top Session Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#050C1B] px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#7DD3FC]">
            <span className="font-semibold text-[#00D9FF]">{config.kind}</span>
            <span className="text-[#475569]">·</span>
            <span>{config.topic}</span>
            <span className="text-[#475569]">·</span>
            <span>hosted by {config.hostName}</span>
          </div>
          <h1 className="truncate font-display text-base font-bold text-white sm:text-lg">
            {config.title}
          </h1>
        </div>

        <div className="flex items-center gap-4 text-xs">
          {recordingPlaceholder && (
            <span className="inline-flex items-center gap-1.5 font-mono-num font-semibold text-rose-300">
              <Circle className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
              REC Ready
            </span>
          )}
          <div className="flex items-center gap-1.5 text-[#CBD5E1]">
            <Clock className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
            <span className="font-mono-num font-semibold" data-testid="live-session-timer">
              {formatTimer(elapsedSeconds)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[#CBD5E1]">
            <Users className="h-3.5 w-3.5 text-[#7DD3FC]" aria-hidden="true" />
            <span className="font-mono-num">
              {participants.length}/{config.maxParticipants} peers
            </span>
          </div>
          {roomLocked && (
            <span className="inline-flex items-center gap-1 font-medium text-amber-300">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Locked
            </span>
          )}
        </div>
      </header>

      {/* Main Stage + Side Panel */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Video Stage */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {mediaNotice && (
            <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-xs text-[#94A3B8]">
              <span>{mediaNotice}</span>
              <button
                type="button"
                onClick={() => setMediaNotice(null)}
                aria-label="Dismiss media notice"
                className="text-[#7DD3FC] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {hostNotice && (
            <div
              role="status"
              className="mb-4 flex items-center justify-between rounded-xl border border-[#00D9FF]/35 bg-[#00D9FF]/10 px-4 py-2.5 text-xs text-[#E0F2FE]"
            >
              <span>{hostNotice}</span>
              <button
                type="button"
                onClick={() => setHostNotice(null)}
                aria-label="Dismiss notice"
                className="text-[#7DD3FC] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Screen Share Banner */}
          {screenSharing && (
            <div className="mb-4 rounded-2xl border border-[#00D9FF]/45 bg-gradient-to-br from-[#071836] via-[#050F24] to-[#030712] p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-mono-num text-[11px] uppercase tracking-[0.16em] text-[#00D9FF]">
                    Screen share active · {currentUser.name}
                  </p>
                  <p className="mt-1 font-display text-base font-semibold text-white">
                    Live collaborative canvas & walkthrough
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleScreenShare}
                  className="min-h-[36px] rounded-lg border border-white/15 bg-white/[0.06] px-3 text-xs font-semibold text-white hover:border-[#00D9FF] cursor-pointer"
                >
                  Stop sharing
                </button>
              </div>
              {screenStream ? (
                <video
                  ref={attachScreenVideo}
                  autoPlay
                  playsInline
                  muted
                  className="mt-4 aspect-video w-full rounded-xl border border-white/10 bg-black object-contain"
                />
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-white/10 bg-[#030712]/80 p-4 font-mono-num text-xs text-[#7DD3FC] sm:grid-cols-2">
                  <div>
                    <p className="text-[#94A3B8]">Shared session outline</p>
                    <p className="mt-1.5 text-white">1. Walk through core topic goals</p>
                    <p className="mt-1 text-[#CBD5E1]">2. Live Q&A and peer pairing</p>
                    <p className="mt-1 text-[#CBD5E1]">3. Wrap up with takeaways</p>
                  </div>
                  <div className="border-t border-white/10 pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
                    <p className="text-[#94A3B8]">Transport</p>
                    <p className="mt-1.5 text-emerald-300">WebRTC signaling active</p>
                    <p className="mt-1 text-[#94A3B8]">LiveKit / Daily adapter ready</p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Video Tiles Grid */}
          <div
            className={`grid gap-6 pt-12 ${
              participants.length <= 2
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-2'
            }`}
          >
            {participants.map((peer) => {
              const isSelfWithLiveCam =
                peer.id === currentUser.id &&
                hasLocalVideoTrack &&
                cameraOn &&
                Boolean(localStream);
              const peerReactions = activeReactions.filter(
                (item) => item.peerId === peer.id
              );
              return (
                <div key={peer.id} className="relative">
                  {/* Floating Reactions Above Peer Card */}
                  {peerReactions.length > 0 && (
                    <div
                      className="pointer-events-none absolute -top-4 left-1/2 z-20 -translate-x-1/2"
                      aria-live="polite"
                      data-testid={`peer-reactions-${peer.id}`}
                    >
                      {peerReactions.map((reaction) => (
                        <span
                          key={reaction.id}
                          style={{ marginLeft: `${reaction.offsetX}px` }}
                          className="pg-reaction-float absolute bottom-0 left-0 -translate-x-1/2 select-none rounded-full border border-white/15 bg-[#071022]/90 px-2.5 py-1 text-xl shadow-[0_8px_24px_rgba(0,0,0,0.5)] backdrop-blur-sm"
                        >
                          {reaction.emoji}
                        </span>
                      ))}
                    </div>
                  )}

                  <div
                    className={`relative flex aspect-video flex-col items-center justify-center overflow-hidden rounded-2xl border bg-gradient-to-br from-[#0A1833] via-[#060E20] to-[#030712] p-4 ${
                      peer.isSpeaking
                        ? 'border-[#00D9FF] shadow-[0_0_28px_rgba(0,217,255,0.2)]'
                        : 'border-white/10'
                    }`}
                  >
                    {isSelfWithLiveCam ? (
                      <video
                        ref={attachLocalVideo}
                        autoPlay
                        playsInline
                        muted
                        className="absolute inset-0 h-full w-full object-cover scale-x-[-1]"
                      />
                    ) : peer.cameraOn && peer.id !== currentUser.id ? (
                      <StudyAvatar3D
                        peerId={peer.id}
                        peerName={peer.name}
                        photoUrl={peer.photoUrl}
                        isSpeaking={peer.isSpeaking}
                        micOn={peer.micOn}
                      />
                    ) : peer.cameraOn ? (
                      <div className="flex flex-col items-center">
                        <PeerAvatar src={peer.photoUrl} name={peer.name} size="xl" />
                        <p className="mt-3 text-xs text-[#7DD3FC]">
                          {peer.isSpeaking ? 'Speaking now' : 'Connected'}
                        </p>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center">
                        <div className="flex h-20 w-20 items-center justify-center rounded-full border border-white/15 bg-white/[0.04]">
                          <VideoOff className="h-7 w-7 text-[#64748B]" aria-hidden="true" />
                        </div>
                        <p className="mt-3 text-xs text-[#94A3B8]">Camera paused</p>
                      </div>
                    )}

                    {/* Bottom Overlay Bar */}
                    <div className="absolute inset-x-3 bottom-3 z-10 flex items-center justify-between rounded-xl bg-[#020612]/85 px-3 py-1.5 text-xs backdrop-blur-sm">
                      <div className="flex items-center gap-2 truncate">
                        {peer.id !== currentUser.id && (
                          <PeerAvatar src={peer.photoUrl} name={peer.name} size="xs" />
                        )}
                        <span className="truncate font-semibold text-white">
                          {peer.name}
                        </span>
                        {peer.isHost && (
                          <span className="text-[11px] font-medium text-[#00D9FF]">
                            · Session host
                          </span>
                        )}
                      </div>
                      {peer.micOn ? (
                        <Mic className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
                      ) : (
                        <MicOff className="h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Interactive Side Panel */}
        <aside className="flex h-80 w-full shrink-0 flex-col border-t border-white/10 bg-[#050C1B] lg:h-auto lg:w-96 lg:border-t-0 lg:border-l">
          <div className="grid grid-cols-3 border-b border-white/10 p-2 gap-1">
            <button
              type="button"
              onClick={() => setSidePanel('chat')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                sidePanel === 'chat'
                  ? 'bg-[#00D9FF]/16 text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              Chat
            </button>
            <button
              type="button"
              onClick={() => setSidePanel('participants')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                sidePanel === 'participants'
                  ? 'bg-[#00D9FF]/16 text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              Peers ({participants.length})
            </button>
            <button
              type="button"
              onClick={() => setSidePanel('host')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                sidePanel === 'host'
                  ? 'bg-[#00D9FF]/16 text-white'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              Host ({waitingRoom.length})
            </button>
          </div>

          {sidePanel === 'chat' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className="rounded-xl border border-white/8 bg-[#030712]/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#7DD3FC]">{msg.author}</span>
                      <span className="font-mono-num text-[11px] text-[#64748B]">
                        {msg.time}
                      </span>
                    </div>
                    <p className="mt-1 leading-relaxed text-[#E2E8F0]">{msg.text}</p>
                  </div>
                ))}
              </div>
              <form
                onSubmit={handleSendChat}
                className="flex items-center gap-2 border-t border-white/10 p-3"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  aria-label="Send a message in live session chat"
                  placeholder="Share a note or question…"
                  className="min-h-[40px] flex-1 rounded-xl border border-white/15 bg-white/[0.04] px-3 text-xs text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label="Send live chat message"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#00D9FF] text-[#030712] hover:bg-[#3CE3FF] cursor-pointer"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </div>
          )}

          {sidePanel === 'participants' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              <p className="text-xs text-[#94A3B8]">
                Capacity:{' '}
                <strong className="font-mono-num text-white">
                  {participants.length} / {config.maxParticipants}
                </strong>{' '}
                peers
              </p>
              <ul className="space-y-2.5">
                {participants.map((peer) => (
                  <li
                    key={peer.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#030712]/70 p-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <PeerAvatar src={peer.photoUrl} name={peer.name} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-white">{peer.name}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {peer.isHost ? 'Session host' : 'Peer participant'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 text-[#94A3B8]">
                      {peer.micOn ? (
                        <Mic className="h-3.5 w-3.5 text-emerald-300" />
                      ) : (
                        <MicOff className="h-3.5 w-3.5 text-rose-300" />
                      )}
                      {peer.cameraOn ? (
                        <Video className="h-3.5 w-3.5 text-[#7DD3FC]" />
                      ) : (
                        <VideoOff className="h-3.5 w-3.5 text-[#64748B]" />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {sidePanel === 'host' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Shield className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
                  <span>Host controls</span>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    onClick={() => setWaitingRoomEnabled((v) => !v)}
                    className="flex min-h-[40px] items-center justify-between rounded-xl border border-white/12 bg-white/[0.03] px-3 text-xs text-[#E2E8F0] hover:border-[#00D9FF]/50 cursor-pointer"
                  >
                    <span>Waiting room</span>
                    <span className="font-semibold text-[#00D9FF]">
                      {waitingRoomEnabled ? 'Enabled' : 'Off'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRoomLocked((v) => !v)}
                    className="flex min-h-[40px] items-center justify-between rounded-xl border border-white/12 bg-white/[0.03] px-3 text-xs text-[#E2E8F0] hover:border-[#00D9FF]/50 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {roomLocked ? (
                        <Lock className="h-3.5 w-3.5 text-amber-300" />
                      ) : (
                        <Unlock className="h-3.5 w-3.5 text-[#7DD3FC]" />
                      )}
                      Lock room
                    </span>
                    <span className="font-semibold text-white">
                      {roomLocked ? 'Locked' : 'Open'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecordingPlaceholder((v) => !v)}
                    className="flex min-h-[40px] items-center justify-between rounded-xl border border-white/12 bg-white/[0.03] px-3 text-xs text-[#E2E8F0] hover:border-[#00D9FF]/50 cursor-pointer"
                  >
                    <span>Session recording</span>
                    <span className="font-semibold text-[#7DD3FC]">
                      {recordingPlaceholder ? 'Armed (adapter)' : 'Off'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleMuteAllPeers}
                    className="min-h-[40px] rounded-xl border border-white/12 bg-white/[0.03] px-3 text-left text-xs font-medium text-[#E2E8F0] hover:border-[#00D9FF]/50 cursor-pointer"
                  >
                    Mute all peers
                  </button>
                </div>
              </div>

              <div className="border-t border-white/10 pt-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">Waiting room</span>
                  <span className="font-mono-num text-[#7DD3FC]">
                    {waitingRoom.length} waiting
                  </span>
                </div>
                {waitingRoom.length === 0 ? (
                  <p className="text-xs text-[#94A3B8]">
                    No peers currently waiting to enter.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {waitingRoom.map((peer) => (
                      <li
                        key={peer.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#030712]/70 p-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-white">
                            {peer.name}
                          </p>
                          <p className="text-[11px] text-[#64748B]">
                            Requested {peer.requestedAt}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleAdmitPeer(peer)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#00D9FF] px-2.5 text-[11px] font-semibold text-[#030712] hover:bg-[#3CE3FF] cursor-pointer"
                          >
                            <UserCheck className="h-3 w-3" aria-hidden="true" />
                            Admit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeclinePeer(peer.id)}
                            aria-label={`Decline ${peer.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 text-[#94A3B8] hover:text-white cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Media Controls Bar */}
      <footer className="flex flex-wrap items-center justify-center gap-2.5 border-t border-white/10 bg-[#050C1B] px-4 py-3 sm:gap-3">
        <button
          type="button"
          onClick={() => setMicOn((v) => !v)}
          aria-pressed={!micOn}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors cursor-pointer ${
            micOn
              ? 'border-white/15 bg-white/[0.06] text-white hover:border-[#00D9FF]/50'
              : 'border-rose-500/50 bg-rose-500/20 text-rose-200'
          }`}
        >
          {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          <span>{micOn ? 'Mic on' : 'Muted'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleCamera}
          aria-pressed={!cameraOn}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors cursor-pointer ${
            cameraOn
              ? 'border-white/15 bg-white/[0.06] text-white hover:border-[#00D9FF]/50'
              : 'border-rose-500/50 bg-rose-500/20 text-rose-200'
          }`}
        >
          {cameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
          <span>{cameraOn ? 'Camera on' : 'Camera off'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleScreenShare}
          aria-pressed={screenSharing}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors cursor-pointer ${
            screenSharing
              ? 'border-[#00D9FF] bg-[#00D9FF]/20 text-white'
              : 'border-white/15 bg-white/[0.06] text-white hover:border-[#00D9FF]/50'
          }`}
        >
          <MonitorUp className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
          <span>{screenSharing ? 'Sharing screen' : 'Share screen'}</span>
        </button>

        <div className="relative">
          {reactionPickerOpen && (
            <div
              id="live-reaction-picker"
              ref={reactionPickerRef}
              role="menu"
              aria-label="Choose a reaction"
              onBlur={(e) => {
                const next = e.relatedTarget as Node | null;
                if (
                  !e.currentTarget.contains(next) &&
                  !reactionButtonRef.current?.contains(next)
                ) {
                  setReactionPickerOpen(false);
                }
              }}
              className="absolute bottom-full left-1/2 z-30 mb-3 flex -translate-x-1/2 items-center gap-1 rounded-2xl border border-white/15 bg-[#071022]/95 p-1.5 shadow-[0_16px_40px_rgba(0,0,0,0.65)] backdrop-blur-md"
            >
              {REACTION_OPTIONS.map((item, idx) => (
                <button
                  key={item.emoji}
                  ref={(el) => {
                    reactionItemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="menuitem"
                  aria-label={`React with ${item.label}`}
                  title={item.label}
                  onClick={() => handleSendReaction(item.emoji)}
                  onKeyDown={(e) => handlePickerKeyDown(e, idx)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-xl transition-transform hover:scale-115 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00D9FF] cursor-pointer"
                >
                  {item.emoji}
                </button>
              ))}
            </div>
          )}

          <button
            ref={reactionButtonRef}
            type="button"
            onClick={() => setReactionPickerOpen((v) => !v)}
            aria-label="Send a reaction"
            aria-haspopup="menu"
            aria-expanded={reactionPickerOpen}
            aria-controls="live-reaction-picker"
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors cursor-pointer ${
              reactionPickerOpen
                ? 'border-[#00D9FF] bg-[#00D9FF]/20 text-white'
                : 'border-white/15 bg-white/[0.06] text-white hover:border-[#00D9FF]/50'
            }`}
          >
            <Smile className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
            <span>Reactions</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSidePanel('chat')}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 text-xs font-semibold text-white hover:border-[#00D9FF]/50 cursor-pointer"
        >
          <MessageSquare className="h-4 w-4 text-[#7DD3FC]" aria-hidden="true" />
          <span>Chat</span>
        </button>

        <button
          type="button"
          onClick={() => setLeavePromptOpen(true)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-500 px-5 text-xs font-semibold text-white hover:bg-rose-400 cursor-pointer"
        >
          <PhoneOff className="h-4 w-4" aria-hidden="true" />
          <span>Leave session</span>
        </button>
      </footer>

      {/* Post-Session Leave / Complete / Rate Modal */}
      {leavePromptOpen && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="leave-session-title"
        >
          <div
            className="fixed inset-0 bg-[#02050D]/80"
            onClick={() => setLeavePromptOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md rounded-2xl border border-white/15 bg-[#071022] p-6 shadow-2xl space-y-4">
            <h2
              id="leave-session-title"
              className="font-display text-xl font-bold text-white"
            >
              Wrap up your session
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Log this session in your learning progress and optionally leave peer feedback for{' '}
              <strong className="text-white">{config.hostName}</strong>.
            </p>

            <label className="flex items-center gap-2.5 text-xs font-medium text-[#E2E8F0] cursor-pointer">
              <input
                type="checkbox"
                checked={markCompleted}
                onChange={(e) => setMarkCompleted(e.target.checked)}
                className="h-4 w-4 rounded accent-[#00D9FF]"
              />
              <span>Mark session as completed & increment learning streak</span>
            </label>

            {!config.isCurrentUserHost && (
              <div>
                <span className="block text-xs font-medium text-[#CBD5E1]">
                  Rate this session
                </span>
                <div className="mt-2 flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((starVal) => (
                    <button
                      key={starVal}
                      type="button"
                      onClick={() => setRating(starVal)}
                      aria-label={`Rate ${starVal} out of 5`}
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border cursor-pointer ${
                        starVal <= rating
                          ? 'border-[#00D9FF] bg-[#00D9FF]/18 text-[#00D9FF]'
                          : 'border-white/10 text-[#64748B]'
                      }`}
                    >
                      <Star className="h-4 w-4 fill-current" aria-hidden="true" />
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Write a short peer review (optional)…"
                  className="mt-2.5 block w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="session-personal-notes"
                className="block text-xs font-medium text-[#CBD5E1]"
              >
                Personal learning notes (saved to Progress)
              </label>
              <textarea
                id="session-personal-notes"
                rows={2}
                value={personalNotes}
                onChange={(e) => setPersonalNotes(e.target.value)}
                placeholder="Key takeaways or next practice step…"
                className="mt-1.5 block w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setLeavePromptOpen(false)}
                className="min-h-[40px] rounded-xl border border-white/15 px-4 text-xs font-semibold text-[#CBD5E1] hover:text-white cursor-pointer"
              >
                Stay in room
              </button>
              <button
                type="button"
                onClick={() =>
                  onLeave({
                    markCompleted,
                    rating: !config.isCurrentUserHost ? rating : undefined,
                    reviewComment: reviewComment.trim() || undefined,
                    personalNotes: personalNotes.trim() || undefined,
                  })
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#00D9FF] px-5 text-xs font-semibold text-[#030712] hover:bg-[#3CE3FF] cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Leave & save</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
