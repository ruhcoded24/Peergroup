import type { Server as HttpServer } from 'node:http';
import { eq } from 'drizzle-orm';
import { WebSocket, WebSocketServer } from 'ws';
import { db } from '../db/index.ts';
import { bookings, masterclasses, sessions, studyRooms } from '../db/schema.ts';
import { sanitizeText, verifyRealtimeAuthToken } from './security.ts';
import {
  SttConfigurationError,
  SttRateLimitError,
  formatTranscriptTimestamp,
  roomTranscriptMemory,
  transcribeAudioChunkInMemory,
  type TranscriptSegmentItem,
} from './transcription.ts';

interface PeerSocket extends WebSocket {
  userId?: string;
  userName?: string;
  userPhotoUrl?: string;
  rooms: Set<string>;
}

interface RealtimeBus {
  pushEventToUser: (userId: string, payload: Record<string, unknown>) => void;
  pushNotificationToUser: (userId: string, payload: Record<string, unknown>) => void;
  pushNotificationsSync: (
    userId: string,
    payload: { notificationId?: string; conversationId?: string; allRead?: boolean }
  ) => void;
  pushDirectMessage: (
    recipientUserId: string,
    senderUserId: string,
    payload: Record<string, unknown>
  ) => void;
  pushMessageStatus: (
    userId: string,
    payload: {
      messageId: string;
      conversationId: string;
      status: 'delivered' | 'read';
      deliveredAt?: string | null;
      readAt?: string | null;
    }
  ) => void;
  pushMessagesDeleted: (
    userIds: string[],
    payload: {
      messageId: string;
      conversationId: string;
      channelType: string;
      scope: 'me' | 'everyone';
      deletedAt?: string;
    }
  ) => void;
  pushMessagesRead: (
    senderUserId: string,
    readerUserId: string,
    conversationId?: string
  ) => void;
  broadcastRoomEvent: (
    roomId: string,
    payload: Record<string, unknown>,
    excludeSocket?: PeerSocket
  ) => void;
  markRoomEnded: (roomId: string) => void;
  isUserOnline: (userId: string) => boolean;
  getOnlineUserIds: () => string[];
}

export interface RealtimeServerOptions {
  isRoomHost?: (roomId: string, userId?: string) => Promise<boolean>;
  onUserOnline?: (userId: string) => void | Promise<void>;
  transcribeAudioChunk?: (params: {
    buffer: Buffer;
    mimeType: string;
    speakerName?: string;
    language?: string;
  }) => Promise<{ text: string; provider: string }>;
}

export function attachRealtimeServer(
  httpServer: HttpServer,
  options: RealtimeServerOptions = {}
): RealtimeBus {
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 2 * 1024 * 1024,
  });
  const userSockets = new Map<string, Set<PeerSocket>>();
  const roomSockets = new Map<string, Set<PeerSocket>>();
  const endedRooms = new Set<string>();
  const sttCooldownUntil = new Map<string, number>();

  function markRoomEnded(roomId: string) {
    if (!roomId) return;
    endedRooms.add(roomId);
  }

  async function isRoomEnded(roomId: string): Promise<boolean> {
    if (!roomId) return false;
    if (endedRooms.has(roomId)) return true;
    if (!roomId.startsWith('session-')) return false;
    try {
      const [row] = await db
        .select({ status: sessions.status })
        .from(sessions)
        .where(eq(sessions.id, roomId))
        .limit(1);
      if (row?.status === 'ended') {
        endedRooms.add(roomId);
        return true;
      }
    } catch {
      // Fall through if DB lookup fails temporarily.
    }
    return false;
  }

  async function isRoomHostUser(roomId: string, userId?: string): Promise<boolean> {
    if (!roomId || !userId) return false;
    if (options.isRoomHost) {
      return options.isRoomHost(roomId, userId);
    }
    try {
      const [sessionRow] = await db
        .select({ hostUserId: sessions.hostUserId })
        .from(sessions)
        .where(eq(sessions.id, roomId))
        .limit(1);
      if (sessionRow) return sessionRow.hostUserId === userId;

      const [studyRoomRow] = await db
        .select({ hostUserId: studyRooms.hostUserId })
        .from(studyRooms)
        .where(eq(studyRooms.id, roomId))
        .limit(1);
      if (studyRoomRow) return studyRoomRow.hostUserId === userId;

      const [masterclassRow] = await db
        .select({ hostUserId: masterclasses.hostUserId })
        .from(masterclasses)
        .where(eq(masterclasses.id, roomId))
        .limit(1);
      if (masterclassRow) return masterclassRow.hostUserId === userId;

      const [bookingRow] = await db
        .select({ hostUserId: bookings.hostUserId })
        .from(bookings)
        .where(eq(bookings.id, roomId))
        .limit(1);
      if (bookingRow) return bookingRow.hostUserId === userId;
    } catch {
      return false;
    }
    return false;
  }

  function safeSend(socket: PeerSocket, payload: Record<string, unknown>) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }

  function broadcastRoomEvent(
    roomId: string,
    payload: Record<string, unknown>,
    excludeSocket?: PeerSocket
  ) {
    const members = roomSockets.get(roomId);
    if (!members) return;
    for (const member of members) {
      if (excludeSocket && member === excludeSocket) continue;
      safeSend(member, payload);
    }
  }

  function emitRoomPresence(roomId: string) {
    const members = roomSockets.get(roomId);
    const participants: Array<{ id: string; name: string; photoUrl: string }> = [];
    const seen = new Set<string>();
    if (members) {
      for (const s of members) {
        if (s.userId && !seen.has(s.userId)) {
          seen.add(s.userId);
          participants.push({
            id: s.userId,
            name: s.userName || 'Peer',
            photoUrl: s.userPhotoUrl || '',
          });
        }
      }
    }
    broadcastRoomEvent(roomId, {
      type: 'room:presence',
      roomId,
      participants,
    });
  }

  function pushEventToUser(
    userId: string,
    payload: Record<string, unknown>
  ) {
    const sockets = userSockets.get(userId);
    if (!sockets) return;
    for (const s of sockets) {
      safeSend(s, payload);
    }
  }

  function broadcastPresence() {
    const userIds = Array.from(userSockets.keys());
    for (const sockets of userSockets.values()) {
      for (const s of sockets) {
        safeSend(s, { type: 'presence:online', userIds });
      }
    }
  }

  function pushNotificationToUser(
    userId: string,
    payload: Record<string, unknown>
  ) {
    pushEventToUser(userId, { type: 'notification:new', notification: payload });
  }

  function pushNotificationsSync(
    userId: string,
    payload: { notificationId?: string; conversationId?: string; allRead?: boolean }
  ) {
    pushEventToUser(userId, { type: 'notifications:sync', ...payload });
  }

  function pushDirectMessage(
    recipientUserId: string,
    senderUserId: string,
    payload: Record<string, unknown>
  ) {
    for (const uid of new Set([recipientUserId, senderUserId])) {
      const sockets = userSockets.get(uid);
      if (!sockets) continue;
      for (const s of sockets) {
        safeSend(s, { type: 'dm:message', message: payload });
      }
    }
  }

  function pushMessageStatus(
    userId: string,
    payload: {
      messageId: string;
      conversationId: string;
      status: 'delivered' | 'read';
      deliveredAt?: string | null;
      readAt?: string | null;
    }
  ) {
    pushEventToUser(userId, { type: 'dm:status', ...payload });
  }

  function pushMessagesDeleted(
    userIds: string[],
    payload: {
      messageId: string;
      conversationId: string;
      channelType: string;
      scope: 'me' | 'everyone';
      deletedAt?: string;
    }
  ) {
    for (const uid of new Set(userIds.filter(Boolean))) {
      pushEventToUser(uid, { type: 'dm:deleted', ...payload });
    }
  }

  function pushMessagesRead(
    senderUserId: string,
    readerUserId: string,
    conversationId?: string
  ) {
    pushEventToUser(senderUserId, {
      type: 'dm:read',
      readerId: readerUserId,
      conversationId: conversationId ?? null,
      readAt: new Date().toISOString(),
    });
  }

  wss.on('connection', (rawWs, req) => {
    const ws = rawWs as PeerSocket;
    ws.rooms = new Set();

    const cookieVerified = verifyRealtimeAuthToken(req.headers.cookie);
    if (cookieVerified) {
      ws.userId = cookieVerified.sub;
      if (!userSockets.has(cookieVerified.sub)) {
        userSockets.set(cookieVerified.sub, new Set());
      }
      userSockets.get(cookieVerified.sub)!.add(ws);
      broadcastPresence();
      void options.onUserOnline?.(cookieVerified.sub);
    }

    ws.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'auth:identify') {
        const verified = verifyRealtimeAuthToken(req.headers.cookie, msg.token);
        if (!verified) {
          safeSend(ws, { type: 'auth:error', error: 'Authentication required.' });
          return;
        }
        const userId = verified.sub;
        const userName = sanitizeText(String(msg.userName || 'Peer'), 80);
        const userPhotoUrl = typeof msg.userPhotoUrl === 'string' ? msg.userPhotoUrl.slice(0, 300) : '';

        if (ws.userId && ws.userId !== userId) {
          userSockets.get(ws.userId)?.delete(ws);
        }
        ws.userId = userId;
        ws.userName = userName;
        ws.userPhotoUrl = userPhotoUrl;
        if (!userSockets.has(userId)) {
          userSockets.set(userId, new Set());
        }
        userSockets.get(userId)!.add(ws);
        safeSend(ws, { type: 'auth:ready', userId });
        broadcastPresence();
        void options.onUserOnline?.(userId);
        return;
      }

      if (type === 'room:join') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        if (!roomId) return;
        if (await isRoomEnded(roomId)) {
          safeSend(ws, {
            type: 'room:control',
            roomId,
            action: 'end-session',
            fromPeerName: 'Session host',
          });
          return;
        }
        if (!ws.userId && msg.token) {
          const verified = verifyRealtimeAuthToken(req.headers.cookie, msg.token);
          if (verified) {
            ws.userId = verified.sub;
            ws.userName = sanitizeText(String(msg.userName || 'Peer'), 80);
            ws.userPhotoUrl =
              typeof msg.userPhotoUrl === 'string' ? msg.userPhotoUrl.slice(0, 300) : '';
            if (!userSockets.has(ws.userId)) {
              userSockets.set(ws.userId, new Set());
            }
            userSockets.get(ws.userId)!.add(ws);
          }
        }
        if (!ws.userId) {
          safeSend(ws, { type: 'auth:error', error: 'Sign in required to join live room.' });
          return;
        }
        ws.rooms.add(roomId);
        if (!roomSockets.has(roomId)) {
          roomSockets.set(roomId, new Set());
        }
        roomSockets.get(roomId)!.add(ws);
        if (ws.userId) {
          roomTranscriptMemory.addParticipant(roomId, ws.userId);
        }

        const existingTranscript = roomTranscriptMemory.getRoomState(roomId);
        if (existingTranscript) {
          safeSend(ws, {
            type: 'transcript:sync',
            roomId,
            enabled: existingTranscript.enabled,
            status: existingTranscript.status,
            errorMessage: existingTranscript.errorMessage,
            segments: existingTranscript.segments,
          });
        }

        broadcastRoomEvent(
          roomId,
          {
            type: 'rtc:peer-joined',
            roomId,
            peerId: ws.userId || 'guest',
            peerName: ws.userName || 'Peer',
            peerPhotoUrl: ws.userPhotoUrl || '',
          },
          ws
        );
        emitRoomPresence(roomId);
        return;
      }

      if (type === 'room:leave') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        if (!roomId) return;
        ws.rooms.delete(roomId);
        roomSockets.get(roomId)?.delete(ws);
        broadcastRoomEvent(roomId, {
          type: 'rtc:peer-left',
          roomId,
          peerId: ws.userId || 'guest',
        });
        emitRoomPresence(roomId);
        return;
      }

      if (type === 'room:chat') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        const body = sanitizeText(String(msg.body || ''), 1000);
        if (!ws.userId || !roomId || !ws.rooms.has(roomId) || !body) return;
        broadcastRoomEvent(roomId, {
          type: 'room:chat',
          roomId,
          id: `ws-chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          senderId: ws.userId || 'guest',
          authorName: ws.userName || 'Peer',
          body,
          timestamp: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        });
        return;
      }

      // Real WebRTC Signaling Relay (Offer / Answer / ICE Candidate)
      if (
        type === 'rtc:offer' ||
        type === 'rtc:answer' ||
        type === 'rtc:ice-candidate'
      ) {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        const targetPeerId =
          typeof msg.targetPeerId === 'string' ? msg.targetPeerId : undefined;
        if (!ws.userId || !roomId || !ws.rooms.has(roomId)) return;
        const members = roomSockets.get(roomId);
        if (!members) return;
        for (const member of members) {
          if (member === ws) continue;
          if (targetPeerId && member.userId !== targetPeerId) continue;
          safeSend(member, {
            type,
            roomId,
            fromPeerId: ws.userId || 'guest',
            fromPeerName: ws.userName || 'Peer',
            payload: msg.payload,
          });
        }
        return;
      }

      // Live room host controls broadcast (mute-all, hand-raise, lock)
      if (type === 'room:control') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        const action = sanitizeText(String(msg.action || ''), 40);
        if (!ws.userId || !roomId || !ws.rooms.has(roomId) || !action) return;
        if (action === 'mute-all' || action === 'end-session') {
          const allowed = await isRoomHostUser(roomId, ws.userId);
          if (!allowed) return;
        }
        broadcastRoomEvent(
          roomId,
          {
            type: 'room:control',
            roomId,
            action,
            fromPeerId: ws.userId || 'guest',
            fromPeerName: ws.userName || 'Peer',
          },
          ws
        );
        return;
      }

      // Live room media state sync (micOn, cameraOn, screenSharing, screenStreamId)
      if (type === 'room:media-state') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        if (!roomId) return;
        broadcastRoomEvent(
          roomId,
          {
            type: 'room:media-state',
            roomId,
            peerId: ws.userId || (typeof msg.peerId === 'string' ? msg.peerId.slice(0, 80) : 'guest'),
            micOn: Boolean(msg.micOn),
            cameraOn: Boolean(msg.cameraOn),
            screenSharing: Boolean(msg.screenSharing),
            screenStreamId:
              typeof msg.screenStreamId === 'string' ? msg.screenStreamId.slice(0, 120) : null,
          },
          ws
        );
        return;
      }

      // Live room real-time transcription toggle (host only)
      if (type === 'transcript:control') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        const action = msg.action === 'start' || msg.action === 'disable' ? msg.action : '';
        if (!ws.userId || !roomId || !ws.rooms.has(roomId) || !action) return;
        const allowed = await isRoomHostUser(roomId, ws.userId);
        if (!allowed) {
          safeSend(ws, {
            type: 'transcript:error',
            roomId,
            status: 'failed',
            error: 'Only the session host can control live transcription.',
            retryable: false,
          });
          return;
        }
        const enabled = action === 'start';
        const state = roomTranscriptMemory.setEnabled(roomId, enabled, ws.userId);
        const members = roomSockets.get(roomId);
        if (members) {
          for (const member of members) {
            if (member.userId) state.participantIds.add(member.userId);
          }
        }
        broadcastRoomEvent(roomId, {
          type: 'transcript:status',
          roomId,
          enabled,
          status: state.status,
          byPeerId: ws.userId,
          byPeerName: ws.userName || 'Host',
        });
        return;
      }

      // Ephemeral audio chunk streaming over WebSocket -> STT -> immediate buffer wipe
      if (type === 'transcript:audio-chunk') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        if (!ws.userId || !roomId || !ws.rooms.has(roomId)) return;
        const state = roomTranscriptMemory.getRoomState(roomId);
        if (!state || !state.enabled) {
          return;
        }
        const rawBase64 = typeof msg.audioBase64 === 'string' ? msg.audioBase64 : '';
        if (!rawBase64 || rawBase64.length > 750_000) {
          return;
        }

        const mimeType =
          typeof msg.mimeType === 'string' ? msg.mimeType.slice(0, 64) : 'audio/wav';
        const speakerId =
          typeof msg.speakerId === 'string' && msg.speakerId.trim()
            ? msg.speakerId.slice(0, 80)
            : ws.userId;
        const speakerName =
          sanitizeText(String(msg.speakerName || ws.userName || 'Peer'), 80) || 'Peer';
        const timestampMs =
          typeof msg.timestampMs === 'number' && Number.isFinite(msg.timestampMs)
            ? Math.max(0, Math.round(msg.timestampMs))
            : 0;
        const seq = typeof msg.seq === 'number' ? msg.seq : 0;

        let audioBuffer: Buffer | null = Buffer.from(rawBase64, 'base64');
        msg.audioBase64 = '';
        if (!audioBuffer.length) {
          audioBuffer = null;
          return;
        }

        const language =
          typeof msg.language === 'string' ? msg.language.slice(0, 16) : 'en';

        try {
          const cooldownUntil = sttCooldownUntil.get(roomId) ?? 0;
          if (cooldownUntil > Date.now()) {
            return;
          }

          const transcribeFn =
            options.transcribeAudioChunk ?? transcribeAudioChunkInMemory;
          const result = await transcribeFn({
            buffer: audioBuffer,
            mimeType,
            speakerName,
            language,
          });
          sttCooldownUntil.delete(roomId);
          // Re-check enabled state in case host disabled transcription mid-flight
          if (!roomTranscriptMemory.getRoomState(roomId)?.enabled) {
            return;
          }
          if (result.text) {
            const segment: TranscriptSegmentItem = {
              id: `tseg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              speakerId,
              speakerName,
              text: result.text,
              timestampMs,
              timestampLabel: formatTranscriptTimestamp(timestampMs),
              createdAt: new Date().toISOString(),
            };
            roomTranscriptMemory.appendSegment(roomId, segment);
            broadcastRoomEvent(roomId, {
              type: 'transcript:segment',
              roomId,
              segment,
            });
          }
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Real-time transcription processing failed.';
          const isConfigErr = err instanceof SttConfigurationError;
          if (err instanceof SttRateLimitError) {
            sttCooldownUntil.set(roomId, Date.now() + err.retryAfterMs);
          }
          if (isConfigErr) {
            roomTranscriptMemory.setEnabled(roomId, false);
            roomTranscriptMemory.setStatus(roomId, 'failed', message);
          }
          broadcastRoomEvent(roomId, {
            type: 'transcript:error',
            roomId,
            status: 'failed',
            error: message,
            seq,
            fatal: isConfigErr,
            retryable: true,
          });
        } finally {
          if (audioBuffer && Buffer.isBuffer(audioBuffer)) {
            audioBuffer.fill(0);
          }
          audioBuffer = null;
        }
        return;
      }

      // Live room emoji reactions broadcast to other room participants
      if (type === 'room:reaction') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.slice(0, 120) : '';
        const emoji = sanitizeText(String(msg.emoji || ''), 16);
        if (!roomId || !emoji) return;
        broadcastRoomEvent(
          roomId,
          {
            type: 'room:reaction',
            roomId,
            id:
              typeof msg.id === 'string'
                ? msg.id.slice(0, 64)
                : `ws-react-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            peerId:
              ws.userId ||
              (typeof msg.peerId === 'string' ? msg.peerId.slice(0, 80) : 'guest'),
            peerName: ws.userName || sanitizeText(String(msg.peerName || 'Peer'), 80),
            emoji,
          },
          ws
        );
        return;
      }

      // 1-on-1 DM typing indicator
      if (type === 'dm:typing') {
        const targetUserId =
          typeof msg.targetUserId === 'string' ? msg.targetUserId : '';
        if (!targetUserId || !ws.userId) return;
        const sockets = userSockets.get(targetUserId);
        if (!sockets) return;
        for (const s of sockets) {
          safeSend(s, {
            type: 'dm:typing',
            fromUserId: ws.userId,
            fromName: ws.userName || 'Peer',
            isTyping: Boolean(msg.isTyping),
          });
        }
      }
    });

    ws.on('close', () => {
      if (ws.userId) {
        const set = userSockets.get(ws.userId);
        set?.delete(ws);
        if (set && set.size === 0) {
          userSockets.delete(ws.userId);
        }
        broadcastPresence();
      }
      for (const roomId of ws.rooms) {
        roomSockets.get(roomId)?.delete(ws);
        broadcastRoomEvent(roomId, {
          type: 'rtc:peer-left',
          roomId,
          peerId: ws.userId || 'guest',
        });
        emitRoomPresence(roomId);
      }
      ws.rooms.clear();
    });
  });

  return {
    pushEventToUser,
    pushNotificationToUser,
    pushNotificationsSync,
    pushDirectMessage,
    pushMessageStatus,
    pushMessagesDeleted,
    pushMessagesRead,
    broadcastRoomEvent,
    markRoomEnded,
    isUserOnline: (userId: string) => Boolean(userSockets.get(userId)?.size),
    getOnlineUserIds: () => Array.from(userSockets.keys()),
  };
}
