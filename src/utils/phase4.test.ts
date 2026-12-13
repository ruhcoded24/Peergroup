import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canAccessGroupAction,
  canDeleteMessage,
  canUpdatePrivateBookingStatus,
  constantTimeEqualText,
  createRateLimiter,
  detectMessageAttachmentType,
  hashOneTimeCode,
  hashPassword,
  isInitialAdminEmail,
  isSafeMediaUrl,
  mapNotificationCategoryToType,
  parseCookieHeader,
  resolveAuthoritativePrivateOffer,
  resolveConfinedPath,
  sanitizeAnalyticsMetadata,
  sanitizeText,
  shouldExposePreviewAuthCode,
  signSessionToken,
  validateUploadFile,
  verifyOneTimeCode,
  verifyPassword,
  verifyRealtimeAuthToken,
  verifySessionToken,
} from '../server/security.ts';
import { resolvePgSslConfig } from '../db/index.ts';
import { computePaymentSplit } from '../server/payments.ts';
import { createDecipheriv } from 'node:crypto';
import { generateZegoToken04 } from '../server/zegoToken.ts';

describe('Phase 4 Security, Auth, Payments & Upload Logic', () => {
  it('hashes and verifies passwords with scrypt and unique salts', () => {
    const hash1 = hashPassword('PeerGroup2026!');
    const hash2 = hashPassword('PeerGroup2026!');
    assert.notEqual(hash1, hash2, 'Salted hashes must be unique');
    assert.equal(verifyPassword('PeerGroup2026!', hash1), true);
    assert.equal(verifyPassword('WrongPassword!', hash1), false);
    assert.equal(verifyPassword('PeerGroup2026!', 'malformed-hash'), false);
  });

  it('signs, verifies, rejects tampered, and expires HMAC session tokens', () => {
    const token = signSessionToken({
      sub: 'user-123',
      email: 'peer@example.com',
      role: 'peer',
    });
    const decoded = verifySessionToken(token);
    assert.ok(decoded);
    assert.equal(decoded.sub, 'user-123');
    assert.equal(decoded.role, 'peer');

    // Tampered token must fail
    const parts = token.split('.');
    const tampered = `${parts[0]}.${parts[1]}.deadbeef`;
    assert.equal(verifySessionToken(tampered), null);

    // Expired token must fail
    const expired = signSessionToken(
      { sub: 'user-123', email: 'peer@example.com', role: 'peer' },
      -1000
    );
    assert.equal(verifySessionToken(expired), null);
  });

  it('sanitizes script payloads and validates safe media URLs', () => {
    const clean = sanitizeText('Hello <script>alert(1)</script><b>world</b>');
    assert.ok(!clean.includes('<script>'));
    assert.ok(!clean.includes('alert(1)'));

    assert.equal(isSafeMediaUrl('/uploads/avatar-123.png'), true);
    assert.equal(isSafeMediaUrl('https://images.example.com/photo.jpg'), true);
    assert.equal(isSafeMediaUrl('javascript:alert(1)'), false);
    assert.equal(isSafeMediaUrl('/uploads/../../etc/passwd'), false);
  });

  it('validates upload MIME types, size limits, and confines paths against traversal', () => {
    const okAvatar = validateUploadFile({
      kind: 'avatar',
      mimeType: 'image/png',
      sizeBytes: 120_000,
      originalName: 'profile.png',
    });
    assert.equal(okAvatar.valid, true);
    assert.equal(okAvatar.safeExt, '.png');

    const badAvatarPdf = validateUploadFile({
      kind: 'avatar',
      mimeType: 'application/pdf',
      sizeBytes: 50_000,
      originalName: 'resume.pdf',
    });
    assert.equal(badAvatarPdf.valid, false);

    const okCertPdf = validateUploadFile({
      kind: 'certificate',
      mimeType: 'application/pdf',
      sizeBytes: 250_000,
      originalName: 'aws-cert.pdf',
    });
    assert.equal(okCertPdf.valid, true);
    assert.equal(okCertPdf.safeExt, '.pdf');

    const okCertImg = validateUploadFile({
      kind: 'certificate',
      mimeType: 'image/png',
      sizeBytes: 250_000,
      originalName: 'coursera.png',
    });
    assert.equal(okCertImg.valid, true);

    const badCertScript = validateUploadFile({
      kind: 'certificate',
      mimeType: 'text/plain',
      sizeBytes: 1_000,
      originalName: 'notes.txt',
    });
    assert.equal(badCertScript.valid, false);

    const okResourcePdf = validateUploadFile({
      kind: 'resource',
      mimeType: 'application/pdf',
      sizeBytes: 1_000_000,
      originalName: 'slides.pdf',
    });
    assert.equal(okResourcePdf.valid, true);

    const oversized = validateUploadFile({
      kind: 'attachment',
      mimeType: 'image/jpeg',
      sizeBytes: 8 * 1024 * 1024,
      originalName: 'huge.jpg',
    });
    assert.equal(oversized.valid, false);

    const okRecording = validateUploadFile({
      kind: 'recording',
      mimeType: 'video/webm;codecs=vp9,opus',
      sizeBytes: 12 * 1024 * 1024,
      originalName: 'study-session.webm',
    });
    assert.equal(okRecording.valid, true);
    assert.equal(okRecording.safeExt, '.webm');

    const oversizedRecording = validateUploadFile({
      kind: 'recording',
      mimeType: 'video/webm',
      sizeBytes: 55 * 1024 * 1024,
      originalName: 'too-big.webm',
    });
    assert.equal(oversizedRecording.valid, false);

    const badRecordingMime = validateUploadFile({
      kind: 'recording',
      mimeType: 'image/png',
      sizeBytes: 120_000,
      originalName: 'not-video.png',
    });
    assert.equal(badRecordingMime.valid, false);

    assert.ok(resolveConfinedPath('/tmp/uploads', 'avatar-123.png'));
    assert.equal(resolveConfinedPath('/tmp/uploads', '../secret.env'), null);
    assert.equal(resolveConfinedPath('/tmp/uploads', 'nested/file.png'), null);
  });

  it('enforces sliding-window rate limits cleanly', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, maxRequests: 2 });
    assert.equal(limiter.check('ip-1').allowed, true);
    assert.equal(limiter.check('ip-1').allowed, true);
    const blocked = limiter.check('ip-1');
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);
    assert.equal(limiter.check('ip-2').allowed, true);
  });

  it('computes payment commission splits accurately per plan tier', () => {
    const freeSplit = computePaymentSplit(100, 'Free', 'Masterclass');
    assert.equal(freeSplit.commissionUsd, 12);
    assert.equal(freeSplit.netUsd, 88);

    const plusSplit = computePaymentSplit(100, 'Plus', 'Private 1-on-1');
    assert.equal(plusSplit.commissionUsd, 8);
    assert.equal(plusSplit.netUsd, 92);

    const proSplit = computePaymentSplit(100, 'Pro', 'Masterclass');
    assert.equal(proSplit.commissionUsd, 4);
    assert.equal(proSplit.netUsd, 96);

    const subSplit = computePaymentSplit(32, 'Pro', 'Subscription');
    assert.equal(subSplit.commissionUsd, 0);
    assert.equal(subSplit.netUsd, 32);
  });

  it('strips PII from privacy-conscious analytics metadata and parses cookies', () => {
    const safeMeta = sanitizeAnalyticsMetadata({
      topic: 'React',
      email: 'secret@example.com',
      userId: 'user-99',
      amountUsd: 45,
      ip: '127.0.0.1',
    });
    assert.deepEqual(safeMeta, { topic: 'React', amountUsd: 45 });

    const cookies = parseCookieHeader('pg_session=abc.123; theme=dark');
    assert.equal(cookies.pg_session, 'abc.123');
    assert.equal(cookies.theme, 'dark');
  });

  it('recognizes configured ADMIN_EMAILS case-insensitively without hardcoded defaults', () => {
    assert.equal(
      isInitialAdminEmail('Admin@PeerGroup.community', 'admin@peergroup.community, ops@peergroup.community'),
      true
    );
    assert.equal(
      isInitialAdminEmail('regular.peer@example.com', 'admin@peergroup.community'),
      false
    );
    assert.equal(isInitialAdminEmail('yuvrajsinghsolankiq@gmail.com', ''), false);
  });

  it('resolves PostgreSQL SSL config strictly when CA cert or strict flag is configured', () => {
    assert.equal(resolvePgSslConfig({ SQL_HOST: '127.0.0.1' } as NodeJS.ProcessEnv), false);
    assert.equal(
      resolvePgSslConfig({ SQL_HOST: 'db.example.com', SQL_SSL: 'false' } as NodeJS.ProcessEnv),
      false
    );

    const inlineCa = resolvePgSslConfig({
      SQL_HOST: 'aws-0-ap-south-1.pooler.supabase.com',
      SQL_SSL: 'true',
      SQL_CA_CERT: '-----BEGIN CERTIFICATE-----\\nTESTCERT\\n-----END CERTIFICATE-----',
    } as NodeJS.ProcessEnv);
    assert.deepEqual(inlineCa, {
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nTESTCERT\n-----END CERTIFICATE-----',
    });

    const strictEnv = resolvePgSslConfig({
      SQL_HOST: 'aws-0-ap-south-1.pooler.supabase.com',
      SQL_SSL: 'true',
      SQL_SSL_REJECT_UNAUTHORIZED: 'true',
    } as NodeJS.ProcessEnv);
    assert.deepEqual(strictEnv, { rejectUnauthorized: true });
  });

  it('generates valid ZEGOCLOUD Token04 payloads encrypted with AES-256-CBC', () => {
    const appId = 999999999;
    const secret = '0123456789abcdef0123456789abcdef';
    const token = generateZegoToken04(appId, 'peer_user_1', secret, 3600, '');
    assert.ok(token.startsWith('04'));

    const raw = Buffer.from(token.slice(2), 'base64');
    const expire = Number(raw.readBigInt64BE(0));
    const ivLen = raw.readUInt16BE(8);
    assert.equal(ivLen, 16);
    const iv = raw.subarray(10, 10 + ivLen).toString('utf8');
    const cipherLen = raw.readUInt16BE(10 + ivLen);
    const cipherBuf = raw.subarray(12 + ivLen, 12 + ivLen + cipherLen);

    const decipher = createDecipheriv('aes-256-cbc', secret, iv);
    const decrypted = Buffer.concat([decipher.update(cipherBuf), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as {
      app_id: number;
      user_id: string;
      expire: number;
      payload: string;
    };
    assert.equal(parsed.app_id, appId);
    assert.equal(parsed.user_id, 'peer_user_1');
    assert.equal(parsed.expire, expire);
    assert.equal(parsed.payload, '');
  });

  it('rejects unauthenticated or forged WebSocket tokens and accepts verified cookie/token auth', () => {
    const validToken = signSessionToken({
      sub: 'peer-host-1',
      email: 'host@peergroup.community',
      role: 'peer',
    });

    assert.equal(verifyRealtimeAuthToken(undefined, undefined), null);
    assert.equal(verifyRealtimeAuthToken('pg_session=forged.token.sig', undefined), null);

    const fromCookie = verifyRealtimeAuthToken(`pg_session=${encodeURIComponent(validToken)}`);
    assert.equal(fromCookie?.sub, 'peer-host-1');

    const fromToken = verifyRealtimeAuthToken(undefined, validToken);
    assert.equal(fromToken?.sub, 'peer-host-1');
  });

  it('enforces server-authoritative 1-on-1 pricing, status transitions, and group membership', () => {
    const disabledOffer = resolveAuthoritativePrivateOffer({
      enabled: false,
      priceUsd: 50,
      durationMinutes: 60,
    });
    assert.equal(disabledOffer.allowed, false);

    const activeOffer = resolveAuthoritativePrivateOffer({
      enabled: true,
      priceUsd: 75,
      durationMinutes: 60,
    });
    assert.equal(activeOffer.allowed, true);
    assert.equal(activeOffer.priceUsd, 75);
    assert.equal(activeOffer.durationMinutes, 60);

    // Guest cannot confirm their own booking
    const guestConfirm = canUpdatePrivateBookingStatus({
      currentStatus: 'pending',
      nextStatus: 'confirmed',
      actorUserId: 'guest-1',
      actorRole: 'peer',
      hostUserId: 'host-1',
      guestUserId: 'guest-1',
    });
    assert.equal(guestConfirm.allowed, false);
    assert.equal(guestConfirm.statusCode, 403);

    // Host can confirm pending booking, and double-cancellation is blocked
    assert.equal(
      canUpdatePrivateBookingStatus({
        currentStatus: 'pending',
        nextStatus: 'confirmed',
        actorUserId: 'host-1',
        actorRole: 'peer',
        hostUserId: 'host-1',
        guestUserId: 'guest-1',
      }).allowed,
      true
    );
    assert.equal(
      canUpdatePrivateBookingStatus({
        currentStatus: 'cancelled',
        nextStatus: 'cancelled',
        actorUserId: 'guest-1',
        actorRole: 'peer',
        hostUserId: 'host-1',
        guestUserId: 'guest-1',
      }).allowed,
      false
    );

    // Group access rejects non-members & pending applicants
    assert.equal(
      canAccessGroupAction({ isCreator: false, isAdmin: false, membershipStatus: null }),
      false
    );
    assert.equal(
      canAccessGroupAction({ isCreator: false, isAdmin: false, membershipStatus: 'pending' }),
      false
    );
    assert.equal(
      canAccessGroupAction({ isCreator: false, isAdmin: false, membershipStatus: 'member' }),
      true
    );

    // Constant-time reset/verification token equality
    assert.equal(constantTimeEqualText('ABCD1234', 'ABCD1234'), true);
    assert.equal(constantTimeEqualText('ABCD1234', 'ABCD1235'), false);
    assert.equal(constantTimeEqualText('', 'ABCD1234'), false);
  });

  it('stores OTPs only as salted scrypt hashes with explicit TTL and strips preview codes in production', () => {
    const now = 1_700_000_000_000;
    const rec1 = hashOneTimeCode('AbCd1234', 15 * 60 * 1000, now);
    const rec2 = hashOneTimeCode('AbCd1234', 15 * 60 * 1000, now);

    assert.ok(rec1.startsWith('otp1:'));
    assert.notEqual(rec1, rec2, 'Per-OTP salts must be unique');
    assert.equal(rec1.includes('ABCD1234'), false, 'Raw code must not appear in stored record');

    assert.equal(verifyOneTimeCode('abcd1234', rec1, now + 60_000), true);
    assert.equal(verifyOneTimeCode('WRONG999', rec1, now + 60_000), false);
    assert.equal(verifyOneTimeCode('abcd1234', rec1, now + 15 * 60 * 1000 + 1), false);
    assert.equal(verifyOneTimeCode('abcd1234', 'ABCD1234', now + 1000), false);

    assert.equal(
      shouldExposePreviewAuthCode({
        NODE_ENV: 'production',
        ALLOW_PREVIEW_AUTH_CODES: 'true',
      } as NodeJS.ProcessEnv),
      false
    );
    assert.equal(
      shouldExposePreviewAuthCode({
        NODE_ENV: 'development',
        ALLOW_PREVIEW_AUTH_CODES: 'true',
      } as NodeJS.ProcessEnv),
      true
    );
    assert.equal(
      shouldExposePreviewAuthCode({
        NODE_ENV: 'development',
      } as NodeJS.ProcessEnv),
      false
    );
  });

  it('enforces DM deletion windows, moderator group deletion rules, attachment types, and notification categories', () => {
    const baseTime = 1_700_000_000_000;
    // Sender can always delete own DM for me
    assert.equal(
      canDeleteMessage({
        actorUserId: 'peer-a',
        actorRole: 'peer',
        senderUserId: 'peer-a',
        channelType: 'dm',
        scope: 'me',
        createdAtMs: baseTime,
        nowMs: baseTime + 60 * 60_000,
      }).allowed,
      true
    );
    // Sender can delete own DM for everyone within 15 minutes, blocked after 15 minutes
    assert.equal(
      canDeleteMessage({
        actorUserId: 'peer-a',
        actorRole: 'peer',
        senderUserId: 'peer-a',
        channelType: 'dm',
        scope: 'everyone',
        createdAtMs: baseTime,
        nowMs: baseTime + 5 * 60_000,
        windowMs: 15 * 60_000,
      }).allowed,
      true
    );
    assert.equal(
      canDeleteMessage({
        actorUserId: 'peer-a',
        actorRole: 'peer',
        senderUserId: 'peer-a',
        channelType: 'dm',
        scope: 'everyone',
        createdAtMs: baseTime,
        nowMs: baseTime + 16 * 60_000,
        windowMs: 15 * 60_000,
      }).allowed,
      false
    );
    // Cannot delete another peer's DM
    assert.equal(
      canDeleteMessage({
        actorUserId: 'peer-b',
        actorRole: 'peer',
        senderUserId: 'peer-a',
        channelType: 'dm',
        scope: 'everyone',
        createdAtMs: baseTime,
        nowMs: baseTime + 1000,
      }).allowed,
      false
    );
    assert.equal(
      canDeleteMessage({
        actorUserId: 'peer-b',
        actorRole: 'peer',
        senderUserId: 'peer-a',
        channelType: 'dm',
        scope: 'me',
        createdAtMs: baseTime,
        nowMs: baseTime + 1000,
      }).allowed,
      false
    );
    // Group moderator can delete another user's group message for everyone
    assert.equal(
      canDeleteMessage({
        actorUserId: 'mod-1',
        actorRole: 'peer',
        senderUserId: 'peer-a',
        channelType: 'group',
        scope: 'everyone',
        createdAtMs: baseTime,
        nowMs: baseTime + 60 * 60_000,
        isGroupModerator: true,
      }).allowed,
      true
    );

    assert.equal(detectMessageAttachmentType('/uploads/dm-attachment-1.png', 'hi'), 'image');
    assert.equal(detectMessageAttachmentType('/uploads/dm-attachment-2.pdf', 'hi'), 'file');
    assert.equal(detectMessageAttachmentType(undefined, 'check https://example.com'), 'link');
    assert.equal(detectMessageAttachmentType(undefined, 'plain text'), undefined);

    assert.equal(mapNotificationCategoryToType('new-message'), 'message');
    assert.equal(mapNotificationCategoryToType('discussion-reply'), 'reply');
    assert.equal(mapNotificationCategoryToType('new-message', 'mention'), 'mention');
    assert.equal(mapNotificationCategoryToType('join-request'), 'connection');
    assert.equal(mapNotificationCategoryToType('session-booking'), 'session');
  });
});
