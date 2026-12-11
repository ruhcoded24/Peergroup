import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createRateLimiter,
  hashPassword,
  isInitialAdminEmail,
  isSafeMediaUrl,
  parseCookieHeader,
  resolveConfinedPath,
  sanitizeAnalyticsMetadata,
  sanitizeText,
  signSessionToken,
  validateUploadFile,
  verifyPassword,
  verifySessionToken,
} from '../server/security.ts';
import { computePaymentSplit } from '../server/payments.ts';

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

  it('recognizes initial admin email case-insensitively and rejects non-admin emails', () => {
    assert.equal(isInitialAdminEmail('YuvrajSinghSolankiQ@gmail.com'), true);
    assert.equal(isInitialAdminEmail('regular.peer@example.com'), false);
  });
});
