import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Flag,
  Loader2,
  MessageSquare,
  MoreVertical,
  Paperclip,
  Reply,
  RotateCcw,
  Send,
  Trash2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import type { PeerUserProfile } from '../utils/phase2';
import type { DirectMessageItem } from '../server/bootstrap';
import { uploadMediaFile } from '../services/apiClient';
import { realtimeClient } from '../services/realtimeClient';
import { PeerAvatar } from './PeerAvatar';

const DELETE_FOR_EVERYONE_WINDOW_MS = 15 * 60 * 1000;

interface MessagesViewProps {
  currentUser: PeerUserProfile;
  peers: readonly PeerUserProfile[];
  messages: readonly DirectMessageItem[];
  initialPeerId?: string | null;
  typingPeerIds: readonly string[];
  onlinePeerIds?: readonly string[];
  blockedPeerIds?: readonly string[];
  mutedPeerIds?: readonly string[];
  readReceiptsEnabled?: boolean;
  onSendMessage: (payload: {
    recipientUserId: string;
    body: string;
    attachmentUrl?: string;
    replyToMessageId?: string;
    retryTempId?: string;
  }) => Promise<void>;
  onDeleteMessage?: (messageId: string, scope: 'me' | 'everyone') => Promise<void>;
  onMarkThreadRead: (peerId: string) => void;
  onSelectPeerProfile: (peerId: string) => void;
  onMutePeer?: (peer: PeerUserProfile) => void;
  onBlockPeer?: (peer: PeerUserProfile) => void;
  onReportPeer?: (peer: PeerUserProfile) => void;
}

function summarizeMessagePreview(msg: DirectMessageItem): string {
  if (msg.deletedForEveryone) return 'This message was deleted';
  if (msg.body) return msg.body.slice(0, 120);
  if (msg.attachmentUrl) return 'Shared an attachment';
  return 'Message';
}

export function MessagesView({
  currentUser,
  peers,
  messages,
  initialPeerId,
  typingPeerIds,
  onlinePeerIds = [],
  blockedPeerIds = [],
  mutedPeerIds = [],
  readReceiptsEnabled = true,
  onSendMessage,
  onDeleteMessage,
  onMarkThreadRead,
  onSelectPeerProfile,
  onMutePeer,
  onBlockPeer,
  onReportPeer,
}: MessagesViewProps) {
  const [activePeerId, setActivePeerId] = useState<string>(
    initialPeerId || peers[0]?.id || ''
  );
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<{
    url: string;
    name: string;
  } | null>(null);
  const [replyTarget, setReplyTarget] = useState<DirectMessageItem | null>(null);
  const [openMenuMessageId, setOpenMenuMessageId] = useState<string | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<{
    message: DirectMessageItem;
    scope: 'me' | 'everyone';
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [firstUnreadIdForThread, setFirstUnreadIdForThread] = useState<string | null>(
    null
  );
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [error, setError] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const messageNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevThreadPeerRef = useRef<string | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (initialPeerId) {
      setActivePeerId(initialPeerId);
    }
  }, [initialPeerId]);

  useEffect(() => {
    if (!activePeerId && peers[0]?.id) {
      setActivePeerId(peers[0].id);
    }
  }, [peers, activePeerId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deleteDialog) {
          setDeleteDialog(null);
        } else if (openMenuMessageId) {
          setOpenMenuMessageId(null);
        } else if (replyTarget) {
          setReplyTarget(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteDialog, openMenuMessageId, replyTarget]);

  const orderedPeers = useMemo(() => {
    return [...peers].sort((a, b) => {
      const chA = [currentUser.id, a.id].sort().join('__');
      const chB = [currentUser.id, b.id].sort().join('__');
      const msgsA = messages.filter((m) => m.channelId === chA);
      const msgsB = messages.filter((m) => m.channelId === chB);
      const lastA = msgsA[msgsA.length - 1]?.createdAt || '';
      const lastB = msgsB[msgsB.length - 1]?.createdAt || '';
      if (lastA !== lastB) return lastB.localeCompare(lastA);
      const onlineA = onlinePeerIds.includes(a.id) ? 1 : 0;
      const onlineB = onlinePeerIds.includes(b.id) ? 1 : 0;
      if (onlineA !== onlineB) return onlineB - onlineA;
      return a.name.localeCompare(b.name);
    });
  }, [peers, messages, currentUser.id, onlinePeerIds]);

  const activePeer = useMemo(
    () => orderedPeers.find((p) => p.id === activePeerId) ?? orderedPeers[0] ?? null,
    [orderedPeers, activePeerId]
  );

  const isActivePeerBlocked = activePeer
    ? blockedPeerIds.includes(activePeer.id)
    : false;
  const isActivePeerMuted = activePeer
    ? mutedPeerIds.includes(activePeer.id)
    : false;

  const isPeerOnline = (peerId: string) =>
    typingPeerIds.includes(peerId) || onlinePeerIds.includes(peerId);

  const threadMessages = useMemo(() => {
    if (!activePeer) return [];
    const expectedChannel = [currentUser.id, activePeer.id].sort().join('__');
    return messages.filter((m) => m.channelId === expectedChannel);
  }, [messages, currentUser.id, activePeer]);

  const threadMessageById = useMemo(
    () => new Map(threadMessages.map((m) => [m.id, m])),
    [threadMessages]
  );

  // Snapshot the first unread boundary on thread switch so the "New messages" divider remains visible
  useEffect(() => {
    if (!activePeer) return;
    if (prevThreadPeerRef.current !== activePeer.id) {
      prevThreadPeerRef.current = activePeer.id;
      const firstUnread = threadMessages.find(
        (m) => m.senderId === activePeer.id && !m.readAt && !m.deletedForEveryone
      );
      setFirstUnreadIdForThread(firstUnread?.id ?? null);
      setReplyTarget(null);
      setOpenMenuMessageId(null);
    }
  }, [activePeer, threadMessages]);

  // Mark messages read ONLY when conversation is actively viewed in a visible tab
  useEffect(() => {
    if (!activePeer) return;
    const markIfVisible = () => {
      if (document.visibilityState === 'hidden') return;
      const hasUnread = threadMessages.some(
        (m) => m.senderId === activePeer.id && !m.readAt
      );
      if (hasUnread) {
        onMarkThreadRead(activePeer.id);
      }
    };
    markIfVisible();
    document.addEventListener('visibilitychange', markIfVisible);
    return () => document.removeEventListener('visibilitychange', markIfVisible);
  }, [activePeer, threadMessages, onMarkThreadRead]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadMessages.length]);

  const handleTypingChange = (value: string) => {
    setDraft(value);
    if (!activePeer || isActivePeerBlocked) return;
    realtimeClient.send({
      type: 'dm:typing',
      targetUserId: activePeer.id,
      isTyping: value.trim().length > 0,
    });
    if (typingTimerRef.current !== null) {
      window.clearTimeout(typingTimerRef.current);
    }
    typingTimerRef.current = window.setTimeout(() => {
      realtimeClient.send({
        type: 'dm:typing',
        targetUserId: activePeer.id,
        isTyping: false,
      });
    }, 2000);
  };

  const handleAttachFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const uploaded = await uploadMediaFile(file, 'dm-attachment');
      setPendingAttachment({ url: uploaded.url, name: uploaded.name });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload file.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePeer || isActivePeerBlocked) return;
    const trimmed = draft.trim();
    if (!trimmed && !pendingAttachment) return;

    const sendBody = trimmed || `Shared file: ${pendingAttachment?.name}`;
    const sendAttachmentUrl = pendingAttachment?.url;
    const sendReplyId = replyTarget?.id;

    setError(null);
    setSending(true);
    setDraft('');
    setPendingAttachment(null);
    setReplyTarget(null);
    setFirstUnreadIdForThread(null);

    try {
      await onSendMessage({
        recipientUserId: activePeer.id,
        body: sendBody,
        attachmentUrl: sendAttachmentUrl,
        replyToMessageId: sendReplyId,
      });
      realtimeClient.send({
        type: 'dm:typing',
        targetUserId: activePeer.id,
        isTyping: false,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} Use Retry on the message bubble to resend.`
          : 'Failed to send message. Use Retry to resend.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleRetryFailedMessage = async (failedMsg: DirectMessageItem) => {
    if (!activePeer) return;
    setError(null);
    try {
      await onSendMessage({
        recipientUserId: failedMsg.recipientId || activePeer.id,
        body: failedMsg.body,
        attachmentUrl: failedMsg.attachmentUrl,
        replyToMessageId: failedMsg.replyToMessageId,
        retryTempId: failedMsg.id,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed.');
    }
  };

  const handleCopyMessage = async (msg: DirectMessageItem) => {
    const text = msg.deletedForEveryone
      ? 'This message was deleted'
      : msg.body || msg.attachmentUrl || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMessageId(msg.id);
      window.setTimeout(() => setCopiedMessageId(null), 1600);
    } catch {
      // Clipboard blocked
    } finally {
      setOpenMenuMessageId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteDialog || !onDeleteMessage) return;
    setDeleting(true);
    setError(null);
    try {
      await onDeleteMessage(deleteDialog.message.id, deleteDialog.scope);
      setDeleteDialog(null);
      setOpenMenuMessageId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete message.');
      setDeleteDialog(null);
    } finally {
      setDeleting(false);
    }
  };

  const scrollToMessage = (messageId: string) => {
    const el = messageNodeMapRef.current.get(messageId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMessageId(messageId);
    window.setTimeout(() => {
      setHighlightedMessageId((curr) => (curr === messageId ? null : curr));
    }, 1800);
  };

  const renderDeliveryTicks = (msg: DirectMessageItem) => {
    const status =
      msg.status || (msg.readAt ? 'read' : msg.deliveredAt ? 'delivered' : 'sent');

    if (status === 'sending') {
      return (
        <span title="Sending" aria-label="Sending" className="inline-flex items-center">
          <Clock className="h-3 w-3 text-slate-400 dark:text-[#64748B]" aria-hidden="true" />
        </span>
      );
    }
    if (status === 'failed') {
      return (
        <button
          type="button"
          onClick={() => void handleRetryFailedMessage(msg)}
          aria-label="Failed to send. Retry"
          title="Failed to send. Click to retry"
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-300 hover:bg-rose-500/20 cursor-pointer"
        >
          <AlertCircle className="h-3 w-3 text-rose-500 dark:text-rose-400" aria-hidden="true" />
          <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
          <span>Retry</span>
        </button>
      );
    }
    if (status === 'read') {
      return (
        <span title="Read" aria-label="Read" className="inline-flex items-center">
          <CheckCheck className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
        </span>
      );
    }
    if (status === 'delivered') {
      return (
        <span title="Delivered" aria-label="Delivered" className="inline-flex items-center">
          <CheckCheck className="h-3.5 w-3.5 text-slate-500 dark:text-[#94A3B8]" aria-hidden="true" />
        </span>
      );
    }
    return (
      <span title="Sent" aria-label="Sent" className="inline-flex items-center">
        <Check className="h-3.5 w-3.5 text-slate-500 dark:text-[#94A3B8]" aria-hidden="true" />
      </span>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="font-mono-num text-[11px] uppercase tracking-[0.18em] text-[#0284C7] dark:text-[#7DD3FC]">
            Real-time peer inbox
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white sm:text-3xl">
            Direct messages
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
            Coordinate study sessions, follow up on masterclasses, and share notes directly with peers.
          </p>
        </div>

        {!readReceiptsEnabled && (
          <span className="rounded-full border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-1 text-[11px] text-slate-600 dark:text-[#94A3B8]">
            Read receipts off
          </span>
        )}
      </div>

      {isOffline && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-amber-300 dark:border-amber-400/35 bg-amber-50 dark:bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-100"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          <span>You appear offline. Sent messages can be retried once reconnected.</span>
        </div>
      )}

      <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 lg:grid-cols-12 min-h-[560px] shadow-sm dark:shadow-none">
        {/* Peer Conversation List */}
        <aside className="border-b border-slate-200 dark:border-white/10 lg:col-span-4 lg:border-b-0 lg:border-r bg-slate-50/70 dark:bg-transparent">
          <div className="border-b border-slate-200 dark:border-white/8 px-4 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#0284C7] dark:text-[#7DD3FC]">
            Peers ({orderedPeers.length})
          </div>
          <div className="max-h-[240px] divide-y divide-slate-200/80 dark:divide-white/6 overflow-y-auto lg:max-h-[520px]">
            {orderedPeers.map((peer) => {
              const ch = [currentUser.id, peer.id].sort().join('__');
              const peerMsgs = messages.filter((m) => m.channelId === ch);
              const lastMsg = peerMsgs[peerMsgs.length - 1];
              const unreadCount = peerMsgs.filter(
                (m) =>
                  m.senderId === peer.id && !m.readAt && !m.deletedForEveryone
              ).length;
              const isSelected = activePeer?.id === peer.id;
              const online = isPeerOnline(peer.id);
              const peerBlocked = blockedPeerIds.includes(peer.id);
              const peerMuted = mutedPeerIds.includes(peer.id);

              return (
                <button
                  key={peer.id}
                  type="button"
                  onClick={() => setActivePeerId(peer.id)}
                  className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-sky-100/80 dark:bg-[#00D9FF]/12 ring-1 ring-inset ring-[#0284C7]/35 dark:ring-[#00D9FF]/35'
                      : 'hover:bg-slate-100 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="relative shrink-0">
                    <PeerAvatar src={peer.photoUrl} name={peer.name} size="sm" />
                    <span
                      aria-label={online ? 'Online' : 'Offline'}
                      className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-[#071022] ${
                        online ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-slate-400 dark:bg-[#475569]'
                      }`}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-slate-950 dark:text-white">
                        {peer.name}
                      </span>
                      {lastMsg ? (
                        <span className="font-mono-num shrink-0 text-[10px] text-slate-500 dark:text-[#64748B]">
                          {lastMsg.timeLabel}
                        </span>
                      ) : (
                        <span
                          className={`shrink-0 text-[10px] font-medium ${
                            online ? 'text-emerald-600 dark:text-emerald-300' : 'text-slate-500 dark:text-[#64748B]'
                          }`}
                        >
                          {online ? 'Online' : 'Offline'}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-600 dark:text-[#94A3B8]">
                      {peerBlocked
                        ? 'Blocked peer'
                        : typingPeerIds.includes(peer.id)
                        ? 'Typing…'
                        : lastMsg
                        ? lastMsg.deletedForEveryone
                          ? 'This message was deleted'
                          : lastMsg.body
                        : peer.skillsToShare[0]
                        ? `Shares ${peer.skillsToShare[0]}`
                        : 'Start a conversation'}
                    </p>
                  </div>
                  {peerMuted && unreadCount === 0 && (
                    <VolumeX
                      className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-[#64748B]"
                      aria-label="Muted conversation"
                    />
                  )}
                  {unreadCount > 0 && (
                    <span
                      aria-label={`${unreadCount} unread messages`}
                      className="font-mono-num flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0284C7] dark:bg-[#00D9FF] px-1.5 text-[10px] font-bold text-white dark:text-[#030712]"
                    >
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Active Chat Thread */}
        <section className="flex flex-col lg:col-span-8">
          {activePeer ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => onSelectPeerProfile(activePeer.id)}
                  className="flex items-center gap-3 text-left hover:opacity-90 cursor-pointer"
                >
                  <div className="relative shrink-0">
                    <PeerAvatar
                      src={activePeer.photoUrl}
                      name={activePeer.name}
                      size="sm"
                    />
                    <span
                      className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-[#071022] ${
                        isPeerOnline(activePeer.id)
                          ? 'bg-emerald-500 dark:bg-emerald-400'
                          : 'bg-slate-400 dark:bg-[#475569]'
                      }`}
                    />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-950 dark:text-white">
                      {activePeer.name}
                    </p>
                    <p className="text-[11px] text-[#0284C7] dark:text-[#7DD3FC]">
                      {typingPeerIds.includes(activePeer.id)
                        ? 'Typing…'
                        : `${
                            isPeerOnline(activePeer.id) ? 'Online' : 'Offline'
                          } · ${activePeer.skillLevel} · ${
                            activePeer.skillsToShare.slice(0, 2).join(', ') ||
                            'Peer member'
                          }`}
                    </p>
                  </div>
                </button>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectPeerProfile(activePeer.id)}
                    className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/12 px-3 text-xs font-medium text-slate-700 dark:text-[#CBD5E1] hover:border-[#0284C7] dark:hover:border-[#00D9FF]/50 hover:text-slate-950 dark:hover:text-white cursor-pointer"
                  >
                    View profile
                  </button>
                  {onMutePeer && (
                    <button
                      type="button"
                      onClick={() => onMutePeer(activePeer)}
                      aria-label={
                        isActivePeerMuted
                          ? `Unmute ${activePeer.name}`
                          : `Mute ${activePeer.name}`
                      }
                      className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
                        isActivePeerMuted
                          ? 'border-amber-300 dark:border-amber-400/40 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-200'
                          : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-[#94A3B8] hover:border-slate-300 dark:hover:border-white/25 hover:text-slate-950 dark:hover:text-white'
                      }`}
                    >
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">
                        {isActivePeerMuted ? 'Muted' : 'Mute'}
                      </span>
                    </button>
                  )}
                  {onBlockPeer && (
                    <button
                      type="button"
                      onClick={() => onBlockPeer(activePeer)}
                      aria-label={
                        isActivePeerBlocked
                          ? `Unblock ${activePeer.name}`
                          : `Block ${activePeer.name}`
                      }
                      className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
                        isActivePeerBlocked
                          ? 'border-rose-300 dark:border-rose-400/40 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-200'
                          : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-[#94A3B8] hover:border-amber-400/40 hover:text-amber-700 dark:hover:text-amber-200'
                      }`}
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">
                        {isActivePeerBlocked ? 'Blocked' : 'Block'}
                      </span>
                    </button>
                  )}
                  {onReportPeer && (
                    <button
                      type="button"
                      onClick={() => onReportPeer(activePeer)}
                      aria-label={`Report ${activePeer.name}`}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/10 px-2.5 text-xs font-medium text-slate-600 dark:text-[#94A3B8] hover:border-rose-400/40 hover:text-rose-700 dark:hover:text-rose-200 cursor-pointer"
                    >
                      <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Report</span>
                    </button>
                  )}
                </div>
              </div>

              {isActivePeerBlocked && (
                <div
                  role="status"
                  className="mx-5 mt-3 rounded-xl border border-amber-300 dark:border-amber-400/35 bg-amber-50 dark:bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-100"
                >
                  You blocked {activePeer.name}. Unblock them to resume sending direct messages.
                </div>
              )}

              <div
                className="flex-1 space-y-3 overflow-y-auto p-5 max-h-[395px] bg-slate-50/40 dark:bg-transparent"
                onClick={() => {
                  if (openMenuMessageId) setOpenMenuMessageId(null);
                }}
              >
                {threadMessages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                    <MessageSquare
                      className="h-8 w-8 text-[#0284C7]/60 dark:text-[#00D9FF]/50"
                      aria-hidden="true"
                    />
                    <p className="mt-3 text-sm font-medium text-slate-950 dark:text-white">
                      Start a conversation with {activePeer.name}
                    </p>
                    <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-[#94A3B8]">
                      Messages are persisted securely and delivered in real time.
                    </p>
                  </div>
                ) : (
                  threadMessages.map((msg) => {
                    const isMine = msg.senderId === currentUser.id;
                    const isDeleted = Boolean(msg.deletedForEveryone);
                    const quotedParent = msg.replyToMessageId
                      ? threadMessageById.get(msg.replyToMessageId)
                      : undefined;
                    const isHighlighted = highlightedMessageId === msg.id;
                    const canDeleteForEveryone =
                      isMine &&
                      !isDeleted &&
                      !msg.id.startsWith('local-') &&
                      Date.now() - new Date(msg.createdAt).getTime() <=
                        DELETE_FOR_EVERYONE_WINDOW_MS;
                    const canDeleteForMe =
                      isMine && !msg.id.startsWith('local-');
                    const menuOpen = openMenuMessageId === msg.id;
                    const showUnreadDivider = firstUnreadIdForThread === msg.id;

                    return (
                      <div key={msg.id}>
                        {showUnreadDivider && (
                          <div
                            role="separator"
                            aria-label="New messages"
                            className="my-3 flex items-center gap-3"
                          >
                            <div className="h-px flex-1 bg-[#0284C7]/35 dark:bg-[#00D9FF]/35" />
                            <span className="rounded-full border border-sky-200 dark:border-[#00D9FF]/40 bg-sky-50 dark:bg-[#00D9FF]/12 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#0284C7] dark:text-[#7DD3FC]">
                              New messages
                            </span>
                            <div className="h-px flex-1 bg-[#0284C7]/35 dark:bg-[#00D9FF]/35" />
                          </div>
                        )}

                        <div
                          ref={(node) => {
                            if (node) messageNodeMapRef.current.set(msg.id, node);
                            else messageNodeMapRef.current.delete(msg.id);
                          }}
                          className={`group relative flex items-end gap-1.5 ${
                            isMine ? 'justify-end' : 'justify-start'
                          }`}
                          onTouchStart={() => {
                            if (longPressTimerRef.current !== null) {
                              window.clearTimeout(longPressTimerRef.current);
                            }
                            longPressTimerRef.current = window.setTimeout(() => {
                              setOpenMenuMessageId(msg.id);
                            }, 450);
                          }}
                          onTouchEnd={() => {
                            if (longPressTimerRef.current !== null) {
                              window.clearTimeout(longPressTimerRef.current);
                              longPressTimerRef.current = null;
                            }
                          }}
                          onTouchMove={() => {
                            if (longPressTimerRef.current !== null) {
                              window.clearTimeout(longPressTimerRef.current);
                              longPressTimerRef.current = null;
                            }
                          }}
                        >
                          {/* Desktop Hover & Keyboard Action Trigger (left of own message) */}
                          {isMine && !isDeleted && (
                            <div className="relative flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReplyTarget(msg);
                                  setOpenMenuMessageId(null);
                                  composerInputRef.current?.focus();
                                }}
                                aria-label="Reply to message"
                                title="Reply"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#050C1B] text-slate-500 dark:text-[#94A3B8] hover:border-[#0284C7] dark:hover:border-[#00D9FF]/50 hover:text-slate-950 dark:hover:text-white cursor-pointer shadow-xs"
                              >
                                <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuMessageId(menuOpen ? null : msg.id);
                                }}
                                aria-label="Message options"
                                aria-expanded={menuOpen}
                                title="Message options"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#050C1B] text-slate-500 dark:text-[#94A3B8] hover:border-[#0284C7] dark:hover:border-[#00D9FF]/50 hover:text-slate-950 dark:hover:text-white cursor-pointer shadow-xs"
                              >
                                <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}

                          <div
                            className={`relative max-w-[82%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed transition-all ${
                              isHighlighted
                                ? 'ring-2 ring-[#0284C7] dark:ring-[#00D9FF] shadow-[0_0_18px_rgba(0,217,255,0.28)]'
                                : ''
                            } ${
                              isDeleted
                                ? 'border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/[0.03] text-slate-500 dark:text-[#94A3B8]'
                                : isMine
                                ? 'bg-sky-50 border border-sky-200 text-slate-900 dark:bg-[#00D9FF]/18 dark:border-[#00D9FF]/35 dark:text-white'
                                : 'bg-white border border-slate-200 text-slate-800 dark:bg-[#030712]/80 dark:border-white/10 dark:text-[#E2E8F0] shadow-xs dark:shadow-none'
                            }`}
                          >
                            {/* Quoted Parent Preview */}
                            {!isDeleted && msg.replyToMessageId && (
                              <button
                                type="button"
                                onClick={() => scrollToMessage(msg.replyToMessageId!)}
                                className="mb-2 block w-full rounded-xl border-l-2 border-[#0284C7] dark:border-[#00D9FF] bg-slate-100 dark:bg-[#030712]/70 px-3 py-1.5 text-left hover:bg-slate-200/80 dark:hover:bg-[#030712] cursor-pointer"
                                title="Jump to original message"
                              >
                                <p className="text-[10px] font-semibold text-[#0284C7] dark:text-[#7DD3FC]">
                                  {quotedParent
                                    ? quotedParent.senderId === currentUser.id
                                      ? 'You'
                                      : quotedParent.senderName
                                    : 'Original message'}
                                </p>
                                <p className="truncate text-[11px] text-slate-600 dark:text-[#94A3B8]">
                                  {quotedParent
                                    ? summarizeMessagePreview(quotedParent)
                                    : 'Referenced message unavailable'}
                                </p>
                              </button>
                            )}

                            {isDeleted ? (
                              <p className="flex items-center gap-1.5 italic text-slate-500 dark:text-[#94A3B8]">
                                <Ban className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>This message was deleted</span>
                              </p>
                            ) : (
                              <>
                                <p className="whitespace-pre-wrap break-words">
                                  {msg.body}
                                </p>
                                {msg.attachmentUrl &&
                                  (msg.attachmentType === 'image' ||
                                  /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(
                                    msg.attachmentUrl
                                  ) ? (
                                    <a
                                      href={msg.attachmentUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="mt-2 block overflow-hidden rounded-xl border border-slate-200 dark:border-white/12"
                                    >
                                      <img
                                        src={msg.attachmentUrl}
                                        alt="Message attachment"
                                        className="max-h-44 w-full object-cover"
                                      />
                                    </a>
                                  ) : (
                                    <a
                                      href={msg.attachmentUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-white/15 bg-slate-100 dark:bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#0284C7] dark:text-[#7DD3FC] hover:text-slate-950 dark:hover:text-white"
                                    >
                                      <Paperclip
                                        className="h-3 w-3"
                                        aria-hidden="true"
                                      />
                                      <span>View attachment</span>
                                    </a>
                                  ))}
                              </>
                            )}

                            <div className="mt-1 flex items-center justify-end gap-1.5 font-mono-num text-[10px] text-slate-400 dark:text-[#64748B]">
                              {copiedMessageId === msg.id && (
                                <span className="text-[#0284C7] dark:text-[#7DD3FC]">Copied</span>
                              )}
                              <span>{msg.timeLabel}</span>
                              {isMine && !isDeleted && renderDeliveryTicks(msg)}
                            </div>

                            {/* Context Menu Popover */}
                            {menuOpen && !isDeleted && (
                              <div
                                role="menu"
                                aria-label="Message actions"
                                onClick={(e) => e.stopPropagation()}
                                className={`absolute bottom-full z-30 mb-1.5 w-48 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#050C1B] p-1.5 shadow-xl dark:shadow-2xl ${
                                  isMine ? 'right-0' : 'left-0'
                                }`}
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setReplyTarget(msg);
                                    setOpenMenuMessageId(null);
                                    composerInputRef.current?.focus();
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-700 dark:text-[#E2E8F0] hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                                >
                                  <Reply className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" />
                                  <span>Reply</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => void handleCopyMessage(msg)}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-700 dark:text-[#E2E8F0] hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                                >
                                  <Copy className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#7DD3FC]" />
                                  <span>Copy</span>
                                </button>
                                {canDeleteForMe && onDeleteMessage && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuMessageId(null);
                                      setDeleteDialog({ message: msg, scope: 'me' });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-600 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5 text-slate-400 dark:text-[#94A3B8]" />
                                    <span>Delete for me</span>
                                  </button>
                                )}
                                {canDeleteForEveryone && onDeleteMessage && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuMessageId(null);
                                      setDeleteDialog({
                                        message: msg,
                                        scope: 'everyone',
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/15 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" />
                                    <span>Delete for everyone</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Desktop Hover & Keyboard Action Trigger (right of peer message) */}
                          {!isMine && !isDeleted && (
                            <div className="relative flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReplyTarget(msg);
                                  setOpenMenuMessageId(null);
                                  composerInputRef.current?.focus();
                                }}
                                aria-label="Reply to message"
                                title="Reply"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#050C1B] text-slate-500 dark:text-[#94A3B8] hover:border-[#0284C7] dark:hover:border-[#00D9FF]/50 hover:text-slate-950 dark:hover:text-white cursor-pointer shadow-xs"
                              >
                                <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuMessageId(menuOpen ? null : msg.id);
                                }}
                                aria-label="Message options"
                                aria-expanded={menuOpen}
                                title="Message options"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#050C1B] text-slate-500 dark:text-[#94A3B8] hover:border-[#0284C7] dark:hover:border-[#00D9FF]/50 hover:text-slate-950 dark:hover:text-white cursor-pointer shadow-xs"
                              >
                                <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              {error && (
                <div
                  role="alert"
                  className="mx-4 mb-2 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200"
                >
                  {error}
                </div>
              )}

              {replyTarget && (
                <div className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-xl border-l-2 border-[#0284C7] dark:border-[#00D9FF] bg-slate-100 dark:bg-[#050C1B] px-3.5 py-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[#0284C7] dark:text-[#7DD3FC]">
                      Replying to{' '}
                      {replyTarget.senderId === currentUser.id
                        ? 'yourself'
                        : replyTarget.senderName}
                      :
                    </p>
                    <p className="truncate text-slate-600 dark:text-[#CBD5E1]">
                      “{summarizeMessagePreview(replyTarget)}”
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyTarget(null)}
                    aria-label="Cancel reply"
                    title="Cancel reply"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-500 dark:text-[#94A3B8] hover:bg-slate-200 dark:hover:bg-white/10 hover:text-slate-950 dark:hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              {pendingAttachment && (
                <div className="mx-4 mb-2 flex items-center justify-between rounded-lg border border-sky-200 dark:border-[#00D9FF]/35 bg-sky-50 dark:bg-[#00D9FF]/10 px-3 py-1.5 text-xs text-sky-900 dark:text-[#E0F2FE]">
                  <span className="truncate">Attached: {pendingAttachment.name}</span>
                  <button
                    type="button"
                    onClick={() => setPendingAttachment(null)}
                    className="ml-2 text-[#0284C7] dark:text-[#7DD3FC] hover:text-slate-950 dark:hover:text-white cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              )}

              <form
                onSubmit={handleSubmit}
                className="flex items-center gap-2 border-t border-slate-200 dark:border-white/10 p-4"
              >
                <label
                  aria-label="Attach a file"
                  title="Attach a file"
                  className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] text-slate-500 dark:text-[#94A3B8] hover:border-[#0284C7] dark:hover:border-[#00D9FF]/50 hover:text-slate-950 dark:hover:text-white"
                >
                  {uploading ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#0284C7] dark:text-[#00D9FF]" />
                  ) : (
                    <Paperclip className="h-4 w-4" aria-hidden="true" />
                  )}
                  <input
                    type="file"
                    accept="image/*,.pdf,.txt,.md"
                    onChange={handleAttachFile}
                    disabled={uploading || isActivePeerBlocked}
                    className="sr-only"
                  />
                </label>

                <input
                  ref={composerInputRef}
                  type="text"
                  value={draft}
                  disabled={isActivePeerBlocked}
                  onChange={(e) => handleTypingChange(e.target.value)}
                  aria-label={`Message ${activePeer.name}`}
                  placeholder={
                    isActivePeerBlocked
                      ? `Unblock ${activePeer.name} to message…`
                      : `Write a message to ${activePeer.name}…`
                  }
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none disabled:opacity-50"
                />

                <button
                  type="submit"
                  disabled={
                    isActivePeerBlocked ||
                    sending ||
                    (!draft.trim() && !pendingAttachment)
                  }
                  aria-label="Send direct message"
                  title="Send direct message"
                  className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-[#0284C7] dark:bg-[#00D9FF] px-4 text-xs font-semibold text-white dark:text-[#030712] hover:bg-[#0369A1] dark:hover:bg-[#3CE3FF] cursor-pointer disabled:opacity-50"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">Send</span>
                </button>
              </form>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-sm text-slate-500 dark:text-[#94A3B8]">
              Select a peer to start messaging.
            </div>
          )}
        </section>
      </div>

      {/* Delete Confirmation Dialog */}
      {deleteDialog && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="dm-delete-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-[#02050D]/80 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#050C1B] p-5 shadow-2xl">
            <h2 id="dm-delete-title" className="font-display text-base font-bold text-slate-950 dark:text-white">
              {deleteDialog.scope === 'everyone'
                ? 'Delete for everyone?'
                : 'Delete for me?'}
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-[#94A3B8]">
              {deleteDialog.scope === 'everyone'
                ? 'This message and any attached preview will be replaced with “This message was deleted” for all participants.'
                : 'This message will be hidden from your inbox view while remaining visible to the other participant.'}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteDialog(null)}
                className="min-h-[36px] rounded-xl border border-slate-300 dark:border-white/15 px-3.5 text-xs font-medium text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-white/[0.05] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer disabled:opacity-50"
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
