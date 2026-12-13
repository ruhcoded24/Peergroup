import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import WebSocket from 'ws';
import {
  createRequireAuth,
  requireAdmin,
  requireCsrfProtection,
  type AuthenticatedUser,
} from '../middleware/auth.ts';
import { attachRealtimeServer } from '../server/realtime.ts';
import {
  canAccessGroupAction,
  canDeleteMessage,
  canUpdatePrivateBookingStatus,
  detectMessageAttachmentType,
  resolveAuthoritativePrivateOffer,
  signSessionToken,
  verifySessionToken,
} from '../server/security.ts';

interface TestBooking {
  id: string;
  hostUserId: string;
  guestUserId: string;
  priceUsd: number;
  durationMinutes: number;
  status: string;
}

describe('HTTP & WebSocket Security Integration Suite (Isolated In-Memory Store)', () => {
  let server: http.Server;
  let baseUrl = '';
  let wsUrl = '';
  let realtimeBus: ReturnType<typeof attachRealtimeServer>;

  const testUsers = new Map<string, AuthenticatedUser>([
    [
      'host-1',
      {
        id: 'host-1',
        email: 'host@peergroup.community',
        role: 'peer',
        emailVerified: true,
        planTier: 'Plus',
        status: 'active',
      },
    ],
    [
      'guest-1',
      {
        id: 'guest-1',
        email: 'guest@peergroup.community',
        role: 'peer',
        emailVerified: true,
        planTier: 'Free',
        status: 'active',
      },
    ],
    [
      'outsider-1',
      {
        id: 'outsider-1',
        email: 'outsider@peergroup.community',
        role: 'peer',
        emailVerified: true,
        planTier: 'Free',
        status: 'active',
      },
    ],
    [
      'admin-1',
      {
        id: 'admin-1',
        email: 'admin@peergroup.community',
        role: 'admin',
        emailVerified: true,
        planTier: 'Pro',
        status: 'active',
      },
    ],
  ]);

  const bookingsStore = new Map<string, TestBooking>();
  const messagesStore = new Map<
    string,
    {
      id: string;
      channelId: string;
      senderId: string;
      recipientId: string;
      body: string;
      attachmentUrl?: string;
      attachmentType?: 'image' | 'file' | 'link';
      replyToMessageId?: string;
      status: 'sent' | 'delivered' | 'read';
      createdAt: string;
      deliveredAt: string | null;
      readAt: string | null;
      deletedAt: string | null;
      deletedForEveryone: boolean;
      deletedForUserIds: string[];
    }
  >();
  const readReceiptsPref = new Map<string, boolean>([
    ['host-1', true],
    ['guest-1', true],
  ]);
  const groupMembersStore = new Map<string, Map<string, string>>([
    [
      'grp-1',
      new Map([
        ['host-1', 'member'],
        ['outsider-1', 'pending'],
      ]),
    ],
  ]);
  const blockedPairs = new Set<string>(['host-1::outsider-1', 'outsider-1::host-1']);
  let masterclassSeats = { reserved: 1, max: 2 };

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', requireCsrfProtection);

    const testRequireAuth = createRequireAuth(async (token) => {
      const payload = verifySessionToken(token);
      if (!payload) return null;
      return testUsers.get(payload.sub) ?? null;
    });

    app.get('/api/admin/check', testRequireAuth, requireAdmin, (req, res) => {
      res.json({ ok: true, adminId: req.authUser!.id });
    });

    app.post('/api/private-bookings', testRequireAuth, (req, res) => {
      const uid = req.authUser!.id;
      const hostPeerId = String(req.body?.hostPeerId || '');
      if (hostPeerId === uid) {
        res.status(400).json({ error: 'Cannot book yourself.' });
        return;
      }
      const offer = resolveAuthoritativePrivateOffer({
        enabled: true,
        priceUsd: 80,
        durationMinutes: 60,
      });
      if (!offer.allowed) {
        res.status(400).json({ error: offer.error });
        return;
      }
      const id = `pb-${bookingsStore.size + 1}`;
      const record: TestBooking = {
        id,
        hostUserId: hostPeerId,
        guestUserId: uid,
        priceUsd: offer.priceUsd,
        durationMinutes: offer.durationMinutes,
        status: 'pending',
      };
      bookingsStore.set(id, record);
      res.status(201).json(record);
    });

    app.patch('/api/private-bookings/:id', testRequireAuth, (req, res) => {
      const booking = bookingsStore.get(req.params.id);
      if (!booking) {
        res.status(404).json({ error: 'Not found.' });
        return;
      }
      const rawStatus = String(req.body?.status || '');
      if (rawStatus !== 'confirmed' && rawStatus !== 'cancelled') {
        res.status(400).json({ error: 'Invalid booking status.' });
        return;
      }
      const check = canUpdatePrivateBookingStatus({
        currentStatus: booking.status,
        nextStatus: rawStatus,
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        hostUserId: booking.hostUserId,
        guestUserId: booking.guestUserId,
      });
      if (!check.allowed) {
        res.status(check.statusCode || 403).json({ error: check.error });
        return;
      }
      booking.status = String(req.body.status);
      res.json({ ok: true, status: booking.status });
    });

    app.post('/api/groups/:id/posts', testRequireAuth, (req, res) => {
      const groupMembers = groupMembersStore.get(req.params.id);
      if (!groupMembers) {
        res.status(404).json({ error: 'Group not found.' });
        return;
      }
      const allowed = canAccessGroupAction({
        isCreator: req.authUser!.id === 'host-1',
        isAdmin: req.authUser!.role === 'admin',
        membershipStatus: groupMembers.get(req.authUser!.id) ?? null,
      });
      if (!allowed) {
        res.status(403).json({ error: 'Active group membership required.' });
        return;
      }
      res.status(201).json({ ok: true });
    });

    app.post('/api/messages/dm', testRequireAuth, (req, res) => {
      const recipientUserId = String(req.body?.recipientUserId || '');
      const key = `${req.authUser!.id}::${recipientUserId}`;
      if (blockedPairs.has(key)) {
        res.status(403).json({ error: 'Direct messaging is unavailable between these peers.' });
        return;
      }
      const channelId = [req.authUser!.id, recipientUserId].sort().join('__');
      const online = realtimeBus.isUserOnline(recipientUserId);
      const nowIso = new Date().toISOString();
      const body = String(req.body?.body || '');
      const attachmentUrl =
        typeof req.body?.attachmentUrl === 'string' ? req.body.attachmentUrl : undefined;
      const replyToMessageId =
        typeof req.body?.replyToMessageId === 'string'
          ? req.body.replyToMessageId
          : undefined;
      const msg = {
        id: `dm-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        conversationId: channelId,
        channelId,
        senderId: req.authUser!.id,
        recipientId: recipientUserId,
        senderName: 'Test Peer',
        senderPhotoUrl: '',
        content: body,
        body,
        attachmentUrl,
        attachmentType: detectMessageAttachmentType(attachmentUrl, body),
        replyToMessageId,
        status: (online ? 'delivered' : 'sent') as 'sent' | 'delivered',
        createdAt: nowIso,
        deliveredAt: online ? nowIso : null,
        readAt: null,
        deletedAt: null,
        deletedForEveryone: false,
        timeLabel: 'Just now',
      };
      messagesStore.set(msg.id, { ...msg, deletedForUserIds: [] });
      realtimeBus.pushDirectMessage(recipientUserId, req.authUser!.id, msg);
      realtimeBus.pushNotificationToUser(recipientUserId, {
        id: `notif-test-${Date.now()}`,
        recipientId: recipientUserId,
        type: replyToMessageId ? 'reply' : 'message',
        category: replyToMessageId ? 'discussion-reply' : 'new-message',
        conversationId: channelId,
        messageId: msg.id,
        title: replyToMessageId ? 'New Reply' : 'New DM',
        preview: msg.body,
        text: msg.body,
        timestamp: 'Just now',
        read: false,
        isRead: false,
      });
      res.status(201).json({ ok: true, message: msg });
    });

    app.post('/api/messages/read', testRequireAuth, (req, res) => {
      const uid = req.authUser!.id;
      const peerId = String(req.body?.peerId || '');
      const channelId = [uid, peerId].sort().join('__');
      const nowIso = new Date().toISOString();
      for (const m of messagesStore.values()) {
        if (m.senderId === peerId && m.recipientId === uid && !m.readAt) {
          m.status = 'read';
          m.deliveredAt = m.deliveredAt ?? nowIso;
          m.readAt = nowIso;
        }
      }
      realtimeBus.pushNotificationsSync(uid, { conversationId: channelId });
      const expose =
        readReceiptsPref.get(uid) !== false && readReceiptsPref.get(peerId) !== false;
      if (expose) {
        realtimeBus.pushMessagesRead(peerId, uid, channelId);
      }
      res.json({ ok: true, receiptSent: expose });
    });

    app.delete('/api/messages/:id', testRequireAuth, (req, res) => {
      const msg = messagesStore.get(req.params.id);
      if (!msg) {
        res.status(404).json({ error: 'Not found.' });
        return;
      }
      const scope = (req.body?.scope ?? req.query?.scope ?? 'everyone') === 'me' ? 'me' : 'everyone';
      const perm = canDeleteMessage({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        senderUserId: msg.senderId,
        channelType: 'dm',
        scope,
        createdAtMs: new Date(msg.createdAt).getTime(),
      });
      if (!perm.allowed) {
        res.status(perm.statusCode || 403).json({ error: perm.error });
        return;
      }
      if (scope === 'me') {
        msg.deletedForUserIds.push(req.authUser!.id);
        realtimeBus.pushMessagesDeleted([req.authUser!.id], {
          messageId: msg.id,
          conversationId: msg.channelId,
          channelType: 'dm',
          scope: 'me',
        });
        res.json({ ok: true, scope: 'me' });
        return;
      }
      const deletedAt = new Date().toISOString();
      msg.deletedForEveryone = true;
      msg.deletedAt = deletedAt;
      msg.body = 'This message was deleted';
      msg.attachmentUrl = undefined;
      realtimeBus.pushMessagesDeleted([msg.senderId, msg.recipientId], {
        messageId: msg.id,
        conversationId: msg.channelId,
        channelType: 'dm',
        scope: 'everyone',
        deletedAt,
      });
      res.json({ ok: true, scope: 'everyone', deletedAt });
    });

    app.post('/api/masterclasses/mc-1/book', testRequireAuth, (_req, res) => {
      if (masterclassSeats.reserved >= masterclassSeats.max) {
        res.status(400).json({ error: 'Sold out.' });
        return;
      }
      masterclassSeats.reserved += 1;
      res.status(201).json({ reserved: masterclassSeats.reserved });
    });

    server = http.createServer(app);
    realtimeBus = attachRealtimeServer(server, {
      isRoomHost: async (roomId, userId) => roomId === 'room-1' && userId === 'host-1',
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('enforces CSRF header, Bearer/cookie auth, and admin RBAC over HTTP', async () => {
    const guestToken = signSessionToken({
      sub: 'guest-1',
      email: 'guest@peergroup.community',
      role: 'peer',
    });
    const adminToken = signSessionToken({
      sub: 'admin-1',
      email: 'admin@peergroup.community',
      role: 'admin',
    });

    const noCsrf = await fetch(`${baseUrl}/api/private-bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostPeerId: 'host-1' }),
    });
    assert.equal(noCsrf.status, 403);

    const noAuth = await fetch(`${baseUrl}/api/admin/check`);
    assert.equal(noAuth.status, 401);

    const nonAdmin = await fetch(`${baseUrl}/api/admin/check`, {
      headers: { Cookie: `pg_session=${encodeURIComponent(guestToken)}` },
    });
    assert.equal(nonAdmin.status, 403);

    const adminOk = await fetch(`${baseUrl}/api/admin/check`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminOk.status, 200);
  });

  it('enforces authoritative pricing, host-only booking confirmation, group access, DM blocks, and capacity caps over HTTP', async () => {
    const hostToken = signSessionToken({
      sub: 'host-1',
      email: 'host@peergroup.community',
      role: 'peer',
    });
    const guestToken = signSessionToken({
      sub: 'guest-1',
      email: 'guest@peergroup.community',
      role: 'peer',
    });
    const outsiderToken = signSessionToken({
      sub: 'outsider-1',
      email: 'outsider@peergroup.community',
      role: 'peer',
    });

    // Guest tries to tamper price to $0 -> server enforces $80
    const bookRes = await fetch(`${baseUrl}/api/private-bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${guestToken}`,
      },
      body: JSON.stringify({ hostPeerId: 'host-1', priceUsd: 0, durationMinutes: 5 }),
    });
    assert.equal(bookRes.status, 201);
    const created = (await bookRes.json()) as TestBooking;
    assert.equal(created.priceUsd, 80);
    assert.equal(created.durationMinutes, 60);

    // Guest cannot confirm their own booking
    const guestConfirm = await fetch(`${baseUrl}/api/private-bookings/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${guestToken}`,
      },
      body: JSON.stringify({ status: 'confirmed' }),
    });
    assert.equal(guestConfirm.status, 403);

    // Host can confirm, then cancel once; second cancel fails
    const hostConfirm = await fetch(`${baseUrl}/api/private-bookings/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${hostToken}`,
      },
      body: JSON.stringify({ status: 'confirmed' }),
    });
    assert.equal(hostConfirm.status, 200);

    const firstCancel = await fetch(`${baseUrl}/api/private-bookings/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${guestToken}`,
      },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    assert.equal(firstCancel.status, 200);

    const secondCancel = await fetch(`${baseUrl}/api/private-bookings/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${guestToken}`,
      },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    assert.equal(secondCancel.status, 400);

    // Group posts reject pending/non-members
    const groupBlocked = await fetch(`${baseUrl}/api/groups/grp-1/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${outsiderToken}`,
      },
      body: JSON.stringify({ body: 'hello' }),
    });
    assert.equal(groupBlocked.status, 403);

    // DM blocked peer check
    const dmBlocked = await fetch(`${baseUrl}/api/messages/dm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${outsiderToken}`,
      },
      body: JSON.stringify({ recipientUserId: 'host-1', body: 'hi' }),
    });
    assert.equal(dmBlocked.status, 403);

    // Concurrent masterclass seat limit enforcement
    const [b1, b2] = await Promise.all([
      fetch(`${baseUrl}/api/masterclasses/mc-1/book`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PeerGroup-Client': 'web',
          Authorization: `Bearer ${guestToken}`,
        },
      }),
      fetch(`${baseUrl}/api/masterclasses/mc-1/book`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PeerGroup-Client': 'web',
          Authorization: `Bearer ${outsiderToken}`,
        },
      }),
    ]);
    const statuses = [b1.status, b2.status].sort();
    assert.deepEqual(statuses, [201, 400]);
  });

  it('prevents WebSocket identity spoofing and unauthorized host room:control broadcasts', async () => {
    const hostToken = signSessionToken({
      sub: 'host-1',
      email: 'host@peergroup.community',
      role: 'peer',
    });
    const guestToken = signSessionToken({
      sub: 'guest-1',
      email: 'guest@peergroup.community',
      role: 'peer',
    });

    const openWs = (cookieHeader?: string) =>
      new Promise<WebSocket>((resolve, reject) => {
        const client = new WebSocket(
          wsUrl,
          cookieHeader ? { headers: { Cookie: cookieHeader } } : undefined
        );
        client.once('open', () => resolve(client));
        client.once('error', reject);
      });

    const nextMessage = (client: WebSocket, timeoutMs = 1500) =>
      new Promise<Record<string, unknown> | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        client.once('message', (data) => {
          clearTimeout(timer);
          resolve(JSON.parse(data.toString()));
        });
      });

    // 1. Unauthenticated client tries to spoof host-1 in auth:identify and room:join
    const anonWs = await openWs();
    anonWs.send(JSON.stringify({ type: 'auth:identify', userId: 'host-1' }));
    const errMsg1 = await nextMessage(anonWs);
    assert.equal(errMsg1?.type, 'auth:error');

    anonWs.send(JSON.stringify({ type: 'room:join', roomId: 'room-1', userId: 'host-1' }));
    const errMsg2 = await nextMessage(anonWs);
    assert.equal(errMsg2?.type, 'auth:error');
    anonWs.close();

    // 2. Host connects with cookie, Guest connects and passes signed token, non-host mute-all is dropped
    const hostWs = await openWs(`pg_session=${encodeURIComponent(hostToken)}`);
    const guestWs = await openWs();
    const hostEvents: Array<Record<string, unknown>> = [];
    const guestEvents: Array<Record<string, unknown>> = [];
    hostWs.on('message', (d) => hostEvents.push(JSON.parse(d.toString())));
    guestWs.on('message', (d) => guestEvents.push(JSON.parse(d.toString())));

    hostWs.send(JSON.stringify({ type: 'room:join', roomId: 'room-1', userName: 'Host' }));
    guestWs.send(
      JSON.stringify({
        type: 'room:join',
        roomId: 'room-1',
        token: guestToken,
        userId: 'host-1', // attempt to spoof host-1 even while authenticating as guest-1
        userName: 'Guest',
      })
    );

    await new Promise((r) => setTimeout(r, 150));

    // Guest sends mute-all -> must be blocked by isRoomHost because ws.userId was pinned to guest-1
    guestWs.send(
      JSON.stringify({ type: 'room:control', roomId: 'room-1', action: 'mute-all' })
    );
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(
      hostEvents.some((ev) => ev.type === 'room:control' && ev.action === 'mute-all'),
      false
    );

    // Host sends mute-all -> must be broadcast to Guest with verified fromPeerId === 'host-1'
    hostWs.send(
      JSON.stringify({ type: 'room:control', roomId: 'room-1', action: 'mute-all' })
    );
    await new Promise((r) => setTimeout(r, 150));
    const receivedMute = guestEvents.find(
      (ev) => ev.type === 'room:control' && ev.action === 'mute-all'
    );
    assert.ok(receivedMute);
    assert.equal(receivedMute?.fromPeerId, 'host-1');

    const closeSocket = (sock: WebSocket) =>
      new Promise<void>((resolve) => {
        if (sock.readyState === WebSocket.CLOSED) return resolve();
        sock.once('close', () => resolve());
        sock.close();
      });

    await Promise.all([closeSocket(hostWs), closeSocket(guestWs)]);
    await new Promise((r) => setTimeout(r, 50));
  });

  it('delivers real-time DM messages, notifications, read receipts, and presence over WebSocket', async () => {
    const hostToken = signSessionToken({
      sub: 'host-1',
      email: 'host@peergroup.community',
      role: 'peer',
    });
    const guestToken = signSessionToken({
      sub: 'guest-1',
      email: 'guest@peergroup.community',
      role: 'peer',
    });

    const hostWs = new WebSocket(wsUrl);
    const guestWs = new WebSocket(wsUrl);
    await Promise.all([
      new Promise<void>((r) => hostWs.once('open', () => r())),
      new Promise<void>((r) => guestWs.once('open', () => r())),
    ]);

    const hostEvents: Array<Record<string, unknown>> = [];
    const guestEvents: Array<Record<string, unknown>> = [];
    hostWs.on('message', (d) => hostEvents.push(JSON.parse(d.toString())));
    guestWs.on('message', (d) => guestEvents.push(JSON.parse(d.toString())));

    hostWs.send(JSON.stringify({ type: 'auth:identify', token: hostToken, userName: 'Host' }));
    guestWs.send(JSON.stringify({ type: 'auth:identify', token: guestToken, userName: 'Guest' }));
    await new Promise((r) => setTimeout(r, 150));

    const presenceEvent = guestEvents.find((e) => e.type === 'presence:online');
    assert.ok(presenceEvent);
    assert.ok(Array.isArray(presenceEvent?.userIds));
    assert.ok((presenceEvent?.userIds as string[]).includes('host-1'));

    const dmRes = await fetch(`${baseUrl}/api/messages/dm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${guestToken}`,
      },
      body: JSON.stringify({ recipientUserId: 'host-1', body: 'Hello live DM!' }),
    });
    assert.equal(dmRes.status, 201);

    await new Promise((r) => setTimeout(r, 150));
    const liveDm = hostEvents.find((e) => e.type === 'dm:message');
    assert.ok(liveDm && typeof liveDm.message === 'object');
    assert.equal((liveDm?.message as Record<string, unknown>).body, 'Hello live DM!');

    const liveNotif = hostEvents.find((e) => e.type === 'notification:new');
    assert.ok(liveNotif && typeof liveNotif.notification === 'object');
    assert.equal((liveNotif?.notification as Record<string, unknown>).text, 'Hello live DM!');

    realtimeBus.pushMessagesRead('guest-1', 'host-1');
    await new Promise((r) => setTimeout(r, 100));
    const readEv = guestEvents.find((e) => e.type === 'dm:read');
    assert.equal(readEv?.readerId, 'host-1');

    const closeSocket = (sock: WebSocket) =>
      new Promise<void>((resolve) => {
        if (sock.readyState === WebSocket.CLOSED) return resolve();
        sock.once('close', () => resolve());
        sock.close();
      });

    await Promise.all([closeSocket(hostWs), closeSocket(guestWs)]);
    await new Promise((r) => setTimeout(r, 50));
  });

  it('supports two-account delivery/blue-tick receipts, replies, deletes, privacy receipt opt-out, and notification sync', async () => {
    const accountAToken = signSessionToken({
      sub: 'host-1',
      email: 'host@peergroup.community',
      role: 'peer',
    });
    const accountBToken = signSessionToken({
      sub: 'guest-1',
      email: 'guest@peergroup.community',
      role: 'peer',
    });

    // 1. Account A sends while Account B is offline -> status === 'sent'
    const offlineSend = await fetch(`${baseUrl}/api/messages/dm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${accountAToken}`,
      },
      body: JSON.stringify({ recipientUserId: 'guest-1', body: 'Msg while B offline' }),
    });
    assert.equal(offlineSend.status, 201);
    const offlineJson = (await offlineSend.json()) as {
      message: { id: string; status: string };
    };
    assert.equal(offlineJson.message.status, 'sent');

    // 2. Both accounts connect online via WebSocket -> A sends to online B -> status === 'delivered' & B receives live
    const wsA = new WebSocket(wsUrl);
    const wsB = new WebSocket(wsUrl);
    await Promise.all([
      new Promise<void>((r) => wsA.once('open', () => r())),
      new Promise<void>((r) => wsB.once('open', () => r())),
    ]);
    const eventsA: Array<Record<string, unknown>> = [];
    const eventsB: Array<Record<string, unknown>> = [];
    wsA.on('message', (d) => eventsA.push(JSON.parse(d.toString())));
    wsB.on('message', (d) => eventsB.push(JSON.parse(d.toString())));

    wsA.send(JSON.stringify({ type: 'auth:identify', token: accountAToken, userName: 'Account A' }));
    wsB.send(JSON.stringify({ type: 'auth:identify', token: accountBToken, userName: 'Account B' }));
    await new Promise((r) => setTimeout(r, 150));

    const liveSend = await fetch(`${baseUrl}/api/messages/dm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${accountAToken}`,
      },
      body: JSON.stringify({ recipientUserId: 'guest-1', body: 'Second msg live' }),
    });
    assert.equal(liveSend.status, 201);
    const liveJson = (await liveSend.json()) as {
      message: { id: string; status: string };
    };
    assert.equal(liveJson.message.status, 'delivered');

    await new Promise((r) => setTimeout(r, 150));
    assert.ok(
      eventsB.some(
        (ev) =>
          ev.type === 'dm:message' &&
          (ev.message as Record<string, unknown>)?.id === liveJson.message.id
      )
    );

    // 3. Account B opens conversation -> A gets dm:read (blue ticks) & B gets notifications:sync
    const readRes = await fetch(`${baseUrl}/api/messages/read`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${accountBToken}`,
      },
      body: JSON.stringify({ peerId: 'host-1' }),
    });
    assert.equal(readRes.status, 200);
    await new Promise((r) => setTimeout(r, 120));
    assert.ok(eventsA.some((ev) => ev.type === 'dm:read' && ev.readerId === 'guest-1'));
    assert.ok(eventsB.some((ev) => ev.type === 'notifications:sync'));

    // 4. Account B replies to A's message -> replyToMessageId stored and 'reply' notification sent
    const replyRes = await fetch(`${baseUrl}/api/messages/dm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${accountBToken}`,
      },
      body: JSON.stringify({
        recipientUserId: 'host-1',
        body: 'Reply back!',
        replyToMessageId: liveJson.message.id,
      }),
    });
    assert.equal(replyRes.status, 201);
    const replyJson = (await replyRes.json()) as {
      message: { id: string; replyToMessageId?: string };
    };
    assert.equal(replyJson.message.replyToMessageId, liveJson.message.id);
    await new Promise((r) => setTimeout(r, 120));
    assert.ok(
      eventsA.some(
        (ev) =>
          ev.type === 'notification:new' &&
          (ev.notification as Record<string, unknown>)?.type === 'reply'
      )
    );

    // 5. Privacy opt-out: when Account A disables readReceipts, opening thread does NOT emit dm:read
    readReceiptsPref.set('host-1', false);
    const hiddenReadRes = await fetch(`${baseUrl}/api/messages/read`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${accountAToken}`,
      },
      body: JSON.stringify({ peerId: 'guest-1' }),
    });
    assert.equal(hiddenReadRes.status, 200);
    const hiddenReadJson = (await hiddenReadRes.json()) as { receiptSent: boolean };
    assert.equal(hiddenReadJson.receiptSent, false);
    assert.equal(eventsB.some((ev) => ev.type === 'dm:read'), false);

    // 6. Account B cannot delete Account A's message (403)
    const forbiddenDel = await fetch(`${baseUrl}/api/messages/${liveJson.message.id}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${accountBToken}`,
      },
      body: JSON.stringify({ scope: 'everyone' }),
    });
    assert.equal(forbiddenDel.status, 403);

    // 7. Account A deletes own message for me -> only Account A gets dm:deleted scope 'me'
    const delMe = await fetch(`${baseUrl}/api/messages/${offlineJson.message.id}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${accountAToken}`,
      },
      body: JSON.stringify({ scope: 'me' }),
    });
    assert.equal(delMe.status, 200);
    await new Promise((r) => setTimeout(r, 120));
    assert.ok(
      eventsA.some(
        (ev) =>
          ev.type === 'dm:deleted' &&
          ev.messageId === offlineJson.message.id &&
          ev.scope === 'me'
      )
    );
    assert.equal(
      eventsB.some(
        (ev) => ev.type === 'dm:deleted' && ev.messageId === offlineJson.message.id
      ),
      false
    );

    // 8. Account A deletes own message for everyone -> both A and B get dm:deleted scope 'everyone'
    const delAll = await fetch(`${baseUrl}/api/messages/${liveJson.message.id}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-PeerGroup-Client': 'web',
        Authorization: `Bearer ${accountAToken}`,
      },
      body: JSON.stringify({ scope: 'everyone' }),
    });
    assert.equal(delAll.status, 200);
    await new Promise((r) => setTimeout(r, 120));
    assert.ok(
      eventsA.some(
        (ev) =>
          ev.type === 'dm:deleted' &&
          ev.messageId === liveJson.message.id &&
          ev.scope === 'everyone'
      )
    );
    assert.ok(
      eventsB.some(
        (ev) =>
          ev.type === 'dm:deleted' &&
          ev.messageId === liveJson.message.id &&
          ev.scope === 'everyone'
      )
    );

    wsA.close();
    wsB.close();
  });
});
