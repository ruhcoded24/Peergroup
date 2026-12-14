import crypto from 'node:crypto';
import path from 'node:path';

// Initial admin emails (configured exclusively via comma-separated ADMIN_EMAILS)
export function isInitialAdminEmail(
  email: string,
  adminEmailsEnv: string = process.env.ADMIN_EMAILS || ''
): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  const envAdmins = adminEmailsEnv
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set(envAdmins).has(normalized);
}

// ---------------------------------------------------------------------------
// Password Hashing (scrypt + per-user random salt + timingSafeEqual)
// ---------------------------------------------------------------------------
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Signed Session Tokens (HMAC-SHA256, stateless verification, httpOnly cookie + Bearer)
// ---------------------------------------------------------------------------
const SESSION_SECRET = (() => {
  const configured = (process.env.SESSION_SECRET || '').trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[Security] SESSION_SECRET is not set; using ephemeral per-process CSPRNG secret.'
    );
  }
  return crypto.randomBytes(32).toString('hex');
})();

export interface SessionTokenPayload {
  sub: string; // user.id
  email: string;
  role: 'peer' | 'admin';
  exp: number; // unix ms
}

export function signSessionToken(
  payload: Omit<SessionTokenPayload, 'exp'>,
  ttlMs = 7 * 24 * 60 * 60 * 1000
): string {
  const fullPayload: SessionTokenPayload = {
    ...payload,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `pg.${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token || !token.startsWith('pg.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionTokenPayload;
    if (!decoded.sub || !decoded.email || typeof decoded.exp !== 'number') {
      return null;
    }
    if (decoded.exp < Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function generateOpaqueToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function signVerificationReport(
  userId: string,
  overallScore: number,
  verifiedAt: string
): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`ai-report:${userId}:${overallScore}:${verifiedAt}`)
    .digest('base64url');
}

export function verifyVerificationReportSignature(
  userId: string,
  overallScore: number,
  verifiedAt: string,
  signature?: string
): boolean {
  if (!signature || !userId || !verifiedAt) return false;
  const expected = signVerificationReport(userId, overallScore, verifiedAt);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Input Sanitization & Safe URL Validation
// ---------------------------------------------------------------------------
export function sanitizeText(value: string, maxLength = 2000): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/[<>]/g, (ch) => (ch === '<' ? '‹' : '›'))
    .trim()
    .slice(0, maxLength);
}

export function isSafeMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/src/assets/')
  ) {
    return !trimmed.includes('..');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeExternalProfileUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return '';
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString().slice(0, 300);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// File Upload Validation & Path Confinement
// ---------------------------------------------------------------------------
const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ALLOWED_CERTIFICATE_MIME = new Set([
  ...ALLOWED_IMAGE_MIME,
  'application/pdf',
]);

const ALLOWED_RECORDING_MIME = new Set([
  'video/webm',
  'video/mp4',
  'audio/webm',
]);

const ALLOWED_RESOURCE_MIME = new Set([
  ...ALLOWED_IMAGE_MIME,
  'application/pdf',
  'text/plain',
  'text/markdown',
]);

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_RECORDING_BYTES = 50 * 1024 * 1024; // 50 MB

export function validateUploadFile(params: {
  kind:
    | 'avatar'
    | 'cover'
    | 'resource'
    | 'attachment'
    | 'dm-attachment'
    | 'certificate'
    | 'recording';
  mimeType: string;
  sizeBytes: number;
  originalName: string;
}): { valid: boolean; error?: string; safeExt?: string } {
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }
  const limitBytes = params.kind === 'recording' ? MAX_RECORDING_BYTES : MAX_UPLOAD_BYTES;
  if (params.sizeBytes > limitBytes) {
    return {
      valid: false,
      error:
        params.kind === 'recording'
          ? 'Recording exceeds the 50 MB maximum upload limit.'
          : 'File exceeds the 5 MB maximum upload limit.',
    };
  }

  const normalizedMime = params.mimeType.split(';')[0].trim().toLowerCase();

  const allowedSet =
    params.kind === 'avatar' || params.kind === 'cover'
      ? ALLOWED_IMAGE_MIME
      : params.kind === 'certificate'
      ? ALLOWED_CERTIFICATE_MIME
      : params.kind === 'recording'
      ? ALLOWED_RECORDING_MIME
      : ALLOWED_RESOURCE_MIME;

  if (!allowedSet.has(normalizedMime)) {
    return {
      valid: false,
      error:
        params.kind === 'avatar' || params.kind === 'cover'
          ? 'Only JPEG, PNG, WebP, or GIF images are allowed.'
          : params.kind === 'certificate'
          ? 'Certificates must be PDF, JPEG, PNG, WebP, or GIF files.'
          : params.kind === 'recording'
          ? 'Recordings must be WebM or MP4 video/audio.'
          : 'Unsupported file type. Allowed: JPEG, PNG, WebP, GIF, PDF, TXT, or Markdown.',
    };
  }

  const mimeToExt: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'application/pdf': '.pdf',
    'text/plain': '.txt',
    'text/markdown': '.md',
    'video/webm': '.webm',
    'video/mp4': '.mp4',
    'audio/webm': '.webm',
  };

  return {
    valid: true,
    safeExt: mimeToExt[normalizedMime] || '.bin',
  };
}

export function resolveConfinedPath(baseDir: string, filename: string): string | null {
  const safeBase = path.resolve(baseDir);
  const basename = path.basename(filename);
  if (!basename || basename !== filename || basename.includes('..')) {
    return null;
  }
  const resolved = path.resolve(safeBase, basename);
  if (!resolved.startsWith(safeBase + path.sep)) {
    return null;
  }
  return resolved;
}

// ---------------------------------------------------------------------------
// Sliding-Window In-Memory Rate Limiter (Abuse, Auth, Reports, Uploads, Admin)
// ---------------------------------------------------------------------------
export interface RateLimiter {
  check: (key: string) => { allowed: boolean; remaining: number; retryAfterSec: number };
  reset: () => void;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
}): RateLimiter {
  const hits = new Map<string, number[]>();

  return {
    check(key: string) {
      const now = Date.now();
      const cutoff = now - options.windowMs;
      const existing = (hits.get(key) || []).filter((ts) => ts > cutoff);

      if (existing.length >= options.maxRequests) {
        hits.set(key, existing);
        const oldest = existing[0] ?? now;
        const retryAfterSec = Math.max(
          1,
          Math.ceil((oldest + options.windowMs - now) / 1000)
        );
        return { allowed: false, remaining: 0, retryAfterSec };
      }

      existing.push(now);
      hits.set(key, existing);
      return {
        allowed: true,
        remaining: Math.max(0, options.maxRequests - existing.length),
        retryAfterSec: 0,
      };
    },
    reset() {
      hits.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Privacy-Conscious Analytics Filter (Strips any accidental PII keys)
// ---------------------------------------------------------------------------
const BLOCKED_ANALYTICS_KEYS = new Set([
  'email',
  'password',
  'token',
  'ip',
  'phone',
  'address',
  'name',
  'userId',
]);

export function sanitizeAnalyticsMetadata(
  raw: Record<string, unknown> | undefined
): Record<string, string | number> {
  if (!raw || typeof raw !== 'object') return {};
  const clean: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (BLOCKED_ANALYTICS_KEYS.has(k) || k.toLowerCase().includes('email')) {
      continue;
    }
    if (typeof v === 'string') {
      clean[k.slice(0, 40)] = sanitizeText(v, 80);
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      clean[k.slice(0, 40)] = v;
    }
  }
  return clean;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function constantTimeEqualText(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyRealtimeAuthToken(
  cookieHeader: string | undefined,
  providedToken?: unknown
): SessionTokenPayload | null {
  if (typeof providedToken === 'string' && providedToken.trim()) {
    const verified = verifySessionToken(providedToken.trim());
    if (verified) return verified;
  }
  const cookies = parseCookieHeader(cookieHeader);
  const cookieToken = cookies['pg_session'];
  if (cookieToken) {
    return verifySessionToken(cookieToken);
  }
  return null;
}

export function resolveAuthoritativePrivateOffer(
  offerConfig?: {
    enabled?: boolean;
    durationMinutes?: number;
    priceUsd?: number;
  } | null
): {
  allowed: boolean;
  priceUsd: number;
  durationMinutes: number;
  error?: string;
} {
  if (offerConfig && offerConfig.enabled === false) {
    return {
      allowed: false,
      priceUsd: 0,
      durationMinutes: 45,
      error: 'This peer host is not currently accepting 1-on-1 bookings.',
    };
  }
  const rawPrice = Number(offerConfig?.priceUsd ?? 35);
  const rawDuration = Number(offerConfig?.durationMinutes ?? 45);
  const priceUsd = Number.isFinite(rawPrice)
    ? Math.max(5, Math.min(500, Math.round(rawPrice * 100) / 100))
    : 35;
  const durationMinutes = Number.isFinite(rawDuration)
    ? Math.max(15, Math.min(180, Math.round(rawDuration)))
    : 45;
  return { allowed: true, priceUsd, durationMinutes };
}

export function canUpdatePrivateBookingStatus(params: {
  currentStatus: string;
  nextStatus: 'confirmed' | 'cancelled';
  actorUserId: string;
  actorRole: 'peer' | 'admin';
  hostUserId: string;
  guestUserId: string;
}): { allowed: boolean; statusCode?: number; error?: string } {
  const isHostOrAdmin =
    params.actorUserId === params.hostUserId || params.actorRole === 'admin';
  const isGuest = params.actorUserId === params.guestUserId;

  if (!isHostOrAdmin && !isGuest) {
    return {
      allowed: false,
      statusCode: 403,
      error: 'Not authorized to update this booking.',
    };
  }
  if (params.currentStatus === 'cancelled') {
    return {
      allowed: false,
      statusCode: 400,
      error: 'Booking is already cancelled.',
    };
  }
  if (params.nextStatus === 'confirmed' && !isHostOrAdmin) {
    return {
      allowed: false,
      statusCode: 403,
      error: 'Only the host can confirm a 1-on-1 booking.',
    };
  }
  return { allowed: true };
}

export function canAccessGroupAction(params: {
  isCreator: boolean;
  isAdmin: boolean;
  membershipStatus?: string | null;
}): boolean {
  return params.isCreator || params.isAdmin || params.membershipStatus === 'member';
}

export function canViewGroupScopedSession(params: {
  groupId?: string | null;
  accessType?: string | null;
  isMember: boolean;
  isHost: boolean;
  isAdmin: boolean;
}): boolean {
  if (!params.groupId) return true;
  if (params.isAdmin || params.isHost || params.isMember) return true;
  return params.accessType !== 'Private';
}

export function shouldExposeRecordingPublicly(groupId?: string | null): boolean {
  return !groupId;
}

export const EMAIL_VERIFY_TTL_MS = 30 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;

export function shouldExposePreviewAuthCode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== 'production' && env.ALLOW_PREVIEW_AUTH_CODES === 'true';
}

/**
 * Stores an OTP exclusively as a per-token salted scrypt hash with an explicit expiry timestamp.
 * Format: otp1:<expiresAtMs>:<saltHex>:<scryptHex>
 */
export function hashOneTimeCode(
  rawCode: string,
  ttlMs: number,
  nowMs = Date.now()
): string {
  const normalized = rawCode.trim().toUpperCase();
  const expiresAtMs = nowMs + Math.max(1000, ttlMs);
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(normalized, salt, 32).toString('hex');
  return `otp1:${expiresAtMs}:${salt}:${derived}`;
}

export function verifyOneTimeCode(
  submittedCode: string,
  storedRecord: string | null | undefined,
  nowMs = Date.now()
): boolean {
  const normalized = submittedCode.trim().toUpperCase();
  if (!normalized || !storedRecord) return false;
  const parts = storedRecord.split(':');
  if (parts.length !== 4 || parts[0] !== 'otp1') return false;
  const expiresAtMs = Number(parts[1]);
  const salt = parts[2];
  const expectedHex = parts[3];
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) return false;
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(normalized, salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export const DELETE_FOR_EVERYONE_WINDOW_MS = Math.max(
  60_000,
  (Number(process.env.MESSAGE_DELETE_WINDOW_MINUTES) || 15) * 60_000
);

export function canDeleteMessage(params: {
  actorUserId: string;
  actorRole: 'peer' | 'admin';
  senderUserId: string;
  channelType: string;
  scope: 'me' | 'everyone';
  createdAtMs: number;
  nowMs?: number;
  windowMs?: number;
  isGroupModerator?: boolean;
}): { allowed: boolean; statusCode?: number; error?: string } {
  const now = params.nowMs ?? Date.now();
  const windowMs = params.windowMs ?? DELETE_FOR_EVERYONE_WINDOW_MS;
  const isSender = params.actorUserId === params.senderUserId;
  const isGroupChannel =
    params.channelType === 'group' ||
    params.channelType === 'study-room' ||
    params.channelType === 'session';
  const canModerate =
    isGroupChannel && (Boolean(params.isGroupModerator) || params.actorRole === 'admin');

  if (params.scope === 'me') {
    if (!isSender) {
      return {
        allowed: false,
        statusCode: 403,
        error: 'You can only delete your own messages.',
      };
    }
    return { allowed: true };
  }

  // scope === 'everyone'
  if (!isSender && !canModerate) {
    return {
      allowed: false,
      statusCode: 403,
      error: isGroupChannel
        ? 'Only the message sender or authorized community moderators can delete this message for everyone.'
        : 'You cannot delete another peer’s message.',
    };
  }

  if (isSender && !canModerate && now - params.createdAtMs > windowMs) {
    const minutes = Math.max(1, Math.round(windowMs / 60_000));
    return {
      allowed: false,
      statusCode: 400,
      error: `Delete for everyone is only available within ${minutes} minutes of sending.`,
    };
  }

  return { allowed: true };
}

export function detectMessageAttachmentType(
  attachmentUrl?: string | null,
  body?: string | null
): 'image' | 'file' | 'link' | undefined {
  if (attachmentUrl) {
    const clean = attachmentUrl.split('?')[0].toLowerCase();
    if (
      clean.endsWith('.jpg') ||
      clean.endsWith('.jpeg') ||
      clean.endsWith('.png') ||
      clean.endsWith('.webp') ||
      clean.endsWith('.gif')
    ) {
      return 'image';
    }
    return 'file';
  }
  if (body && /https?:\/\/\S+/i.test(body)) {
    return 'link';
  }
  return undefined;
}

export function mapNotificationCategoryToType(
  category: string,
  explicitType?: string | null
): 'message' | 'reply' | 'mention' | 'session' | 'connection' {
  if (
    explicitType === 'message' ||
    explicitType === 'reply' ||
    explicitType === 'mention' ||
    explicitType === 'session' ||
    explicitType === 'connection'
  ) {
    return explicitType;
  }
  if (category === 'discussion-reply') return 'reply';
  if (category === 'new-message') return 'message';
  if (category === 'join-request' || category === 'new-follower' || category === 'new-match') {
    return 'connection';
  }
  return 'session';
}

export function canAccessMeetingTranscript(params: {
  actorUserId: string;
  actorRole: 'peer' | 'admin';
  hostUserId: string;
  participantIds: readonly string[];
  isGroupMember?: boolean;
}): boolean {
  if (!params.actorUserId) return false;
  if (params.actorRole === 'admin') return true;
  if (params.actorUserId === params.hostUserId) return true;
  if (params.participantIds.includes(params.actorUserId)) return true;
  if (params.isGroupMember) return true;
  return false;
}
