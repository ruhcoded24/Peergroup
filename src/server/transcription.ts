import { GoogleGenAI } from '@google/genai';
import { sanitizeText } from './security.ts';

export type TranscriptProcessingState =
  | 'idle'
  | 'active'
  | 'disabled'
  | 'finalizing'
  | 'generating_notes'
  | 'ready'
  | 'failed';

export interface TranscriptSegmentItem {
  id: string;
  speakerId: string;
  speakerName: string;
  text: string;
  timestampMs: number;
  timestampLabel: string;
  createdAt: string;
}

export interface LectureNotesTerm {
  term: string;
  definition: string;
}

export interface LectureNotesPayload {
  meetingTitle: string;
  shortSummary: string;
  mainTopics: string[];
  keyPoints: string[];
  importantTerms: LectureNotesTerm[];
  questionsDiscussed: string[];
  actionItems: string[];
  followUpTopics: string[];
}

export interface MeetingSummaryRecord {
  roomId: string;
  title: string;
  topic: string;
  hostUserId: string;
  hostName: string;
  groupId?: string | null;
  participantIds: string[];
  status: TranscriptProcessingState;
  transcriptSegments: TranscriptSegmentItem[];
  fullTranscript: string;
  lectureNotes: LectureNotesPayload | null;
  aiModel: string;
  errorMessage: string;
  sharedWithParticipantsAt: string | null;
  endedAt: string | null;
  updatedAt: string;
  createdAt: string;
}

export type SttProviderName = 'deepgram' | 'openai' | 'groq' | 'gemini' | 'custom';

export class SttConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SttConfigurationError';
  }
}

export class SttRateLimitError extends Error {
  readonly retryAfterMs: number;
  constructor(message: string, retryAfterMs = 10_000) {
    super(message);
    this.name = 'SttRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

export function extractGeminiRateLimitInfo(err: unknown): {
  isRateLimit: boolean;
  retryAfterMs: number;
  friendlyMessage: string;
} {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  const isRateLimit =
    raw.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('rate-limit');

  if (!isRateLimit) {
    return { isRateLimit: false, retryAfterMs: 0, friendlyMessage: raw };
  }

  let retryAfterMs = 10_000;
  const retryMatch = raw.match(/"retryDelay"\s*:\s*"([0-9.]+)s"/i);
  if (retryMatch) {
    const secs = Number(retryMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      retryAfterMs = Math.min(30_000, Math.max(4_000, Math.ceil(secs * 1000)));
    }
  }
  const waitSecs = Math.max(1, Math.ceil(retryAfterMs / 1000));
  return {
    isRateLimit: true,
    retryAfterMs,
    friendlyMessage: `Gemini API rate limit reached — pausing transcription for ${waitSecs}s before resuming.`,
  };
}

export function getSttProviderStatus(
  env: NodeJS.ProcessEnv = process.env
): { configured: boolean; provider: SttProviderName | null } {
  if ((env.DEEPGRAM_API_KEY || '').trim()) {
    return { configured: true, provider: 'deepgram' };
  }
  if ((env.OPENAI_API_KEY || '').trim()) {
    return { configured: true, provider: 'openai' };
  }
  if ((env.GROQ_API_KEY || '').trim()) {
    return { configured: true, provider: 'groq' };
  }
  if ((env.GEMINI_API_KEY || '').trim()) {
    return { configured: true, provider: 'gemini' };
  }
  if ((env.STT_API_URL || '').trim() && (env.STT_API_KEY || '').trim()) {
    return { configured: true, provider: 'custom' };
  }
  return { configured: false, provider: null };
}

export function getNotesAiStatus(env: NodeJS.ProcessEnv = process.env): {
  configured: boolean;
} {
  return {
    configured: Boolean(
      (env.ADAPTION_API_KEY || '').trim() ||
        (env.OPENAI_API_KEY || '').trim() ||
        (env.GEMINI_API_KEY || '').trim()
    ),
  };
}

export function formatTranscriptTimestamp(timestampMs: number): string {
  const safeSeconds = Math.max(0, Math.floor(timestampMs / 1000));
  const hrs = Math.floor(safeSeconds / 3600);
  const mins = Math.floor((safeSeconds % 3600) / 60);
  const secs = safeSeconds % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function cleanTranscribedText(raw: string): string {
  const trimmed = raw
    .replace(/\[(?:BLANK_AUDIO|SILENCE|MUSIC|APPLAUSE|INAUDIBLE)\]/gi, ' ')
    .replace(/\((?:silence|inaudible|music)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return sanitizeText(trimmed, 1500);
}

export interface TranscribeChunkDeps {
  fetchFn?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  geminiTranscribeFn?: (params: {
    apiKey: string;
    base64Audio: string;
    mimeType: string;
  }) => Promise<string>;
}

/**
 * Processes a single audio chunk purely in memory and immediately zeroes the
 * input Buffer in `finally` so no raw audio bytes remain anywhere on disk or RAM.
 */
export async function transcribeAudioChunkInMemory(
  params: {
    buffer: Buffer;
    mimeType: string;
    speakerName?: string;
    language?: string;
  },
  deps: TranscribeChunkDeps = {}
): Promise<{ text: string; provider: SttProviderName }> {
  const { buffer } = params;
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchFn ?? fetch;
  const status = getSttProviderStatus(env);

  try {
    if (!buffer || buffer.length === 0) {
      return { text: '', provider: status.provider ?? 'deepgram' };
    }
    if (!status.configured || !status.provider) {
      throw new SttConfigurationError(
        'Speech-to-text API key is not configured on the backend. Add DEEPGRAM_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, or GEMINI_API_KEY in .env.'
      );
    }

    const cleanMime = (params.mimeType || 'audio/wav').split(';')[0].trim() || 'audio/wav';
    const lang = (params.language || 'en').trim() || 'en';

    if (status.provider === 'deepgram') {
      const apiKey = env.DEEPGRAM_API_KEY!.trim();
      const model = (env.DEEPGRAM_MODEL || 'nova-2').trim();
      const endpoint = `https://api.deepgram.com/v1/listen?model=${encodeURIComponent(
        model
      )}&smart_format=true&punctuate=true&language=${encodeURIComponent(lang)}`;
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Token ${apiKey}`,
          'Content-Type': cleanMime,
        },
        body: new Uint8Array(buffer),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(
          `Deepgram transcription failed (${res.status}): ${errBody.slice(0, 160) || res.statusText}`
        );
      }
      const data = (await res.json()) as {
        results?: {
          channels?: Array<{
            alternatives?: Array<{ transcript?: string }>;
          }>;
        };
      };
      const transcript =
        data.results?.channels?.[0]?.alternatives?.[0]?.transcript || '';
      return { text: cleanTranscribedText(transcript), provider: 'deepgram' };
    }

    if (
      status.provider === 'openai' ||
      status.provider === 'groq' ||
      status.provider === 'custom'
    ) {
      const apiUrl =
        status.provider === 'openai'
          ? 'https://api.openai.com/v1/audio/transcriptions'
          : status.provider === 'groq'
            ? 'https://api.groq.com/openai/v1/audio/transcriptions'
            : env.STT_API_URL!.trim();
      const apiKey =
        status.provider === 'openai'
          ? env.OPENAI_API_KEY!.trim()
          : status.provider === 'groq'
            ? env.GROQ_API_KEY!.trim()
            : env.STT_API_KEY!.trim();
      const model =
        status.provider === 'openai'
          ? (env.OPENAI_STT_MODEL || 'whisper-1').trim()
          : status.provider === 'groq'
            ? (env.GROQ_STT_MODEL || 'whisper-large-v3-turbo').trim()
            : (env.STT_MODEL || 'whisper-1').trim();

      const ext = cleanMime.includes('webm')
        ? 'webm'
        : cleanMime.includes('ogg')
          ? 'ogg'
          : 'wav';
      const form = new FormData();
      const audioBlob = new Blob([new Uint8Array(buffer)], { type: cleanMime });
      form.append('file', audioBlob, `chunk.${ext}`);
      form.append('model', model);
      form.append('language', lang);
      form.append('response_format', 'json');

      const res = await fetchFn(apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(
          `Speech-to-text API error (${res.status}): ${errBody.slice(0, 160) || res.statusText}`
        );
      }
      const data = (await res.json()) as { text?: string };
      return {
        text: cleanTranscribedText(String(data.text || '')),
        provider: status.provider,
      };
    }

    // Gemini multimodal transcription
    const geminiKey = env.GEMINI_API_KEY!.trim();
    const base64Audio = buffer.toString('base64');
    if (deps.geminiTranscribeFn) {
      const raw = await deps.geminiTranscribeFn({
        apiKey: geminiKey,
        base64Audio,
        mimeType: cleanMime,
      });
      return { text: cleanTranscribedText(raw), provider: 'gemini' };
    }

    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const sttModel = (env.GEMINI_STT_MODEL || 'gemini-3.5-flash-lite').trim();
    try {
      const response = await ai.models.generateContent({
        model: sttModel,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text:
                  'Listen carefully to this short meeting audio clip and transcribe the exact spoken words verbatim. ' +
                  'If the speaker speaks English or mixed Hindi/English (Hinglish), write clearly in standard English/Roman script with proper punctuation; ' +
                  'if purely another language, transcribe accurately in that language. ' +
                  'Do NOT guess or invent words if the audio is silent, muffled, or only background noise — return an empty string instead. ' +
                  'Return ONLY the plain spoken transcript text.',
              },
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: base64Audio,
                },
              },
            ],
          },
        ],
      });
      return {
        text: cleanTranscribedText(response.text || ''),
        provider: 'gemini',
      };
    } catch (geminiErr) {
      const info = extractGeminiRateLimitInfo(geminiErr);
      if (info.isRateLimit) {
        throw new SttRateLimitError(info.friendlyMessage, info.retryAfterMs);
      }
      throw geminiErr;
    }
  } finally {
    // Discard/wipe raw audio buffer immediately from memory
    if (Buffer.isBuffer(buffer)) {
      buffer.fill(0);
    }
  }
}

export interface RoomTranscriptMemoryState {
  roomId: string;
  hostUserId: string;
  enabled: boolean;
  status: TranscriptProcessingState;
  errorMessage: string;
  participantIds: Set<string>;
  segments: TranscriptSegmentItem[];
  startedAt: string;
}

/**
 * Ephemeral in-memory transcript state for active live meetings.
 * Stores ONLY finalized text segments and participant IDs — zero audio bytes.
 */
export class RoomTranscriptMemoryStore {
  private rooms = new Map<string, RoomTranscriptMemoryState>();

  ensureRoom(params: {
    roomId: string;
    hostUserId?: string;
    participantId?: string;
  }): RoomTranscriptMemoryState {
    let room = this.rooms.get(params.roomId);
    if (!room) {
      room = {
        roomId: params.roomId,
        hostUserId: params.hostUserId || '',
        enabled: false,
        status: 'idle',
        errorMessage: '',
        participantIds: new Set<string>(),
        segments: [],
        startedAt: new Date().toISOString(),
      };
      this.rooms.set(params.roomId, room);
    }
    if (params.hostUserId && !room.hostUserId) {
      room.hostUserId = params.hostUserId;
    }
    if (params.hostUserId) {
      room.participantIds.add(params.hostUserId);
    }
    if (params.participantId) {
      room.participantIds.add(params.participantId);
    }
    return room;
  }

  setEnabled(
    roomId: string,
    enabled: boolean,
    hostUserId?: string
  ): RoomTranscriptMemoryState {
    const room = this.ensureRoom({ roomId, hostUserId });
    room.enabled = enabled;
    room.status = enabled ? 'active' : 'disabled';
    if (enabled) {
      room.errorMessage = '';
    }
    return room;
  }

  setStatus(
    roomId: string,
    status: TranscriptProcessingState,
    errorMessage = ''
  ): RoomTranscriptMemoryState {
    const room = this.ensureRoom({ roomId });
    room.status = status;
    room.errorMessage = errorMessage;
    return room;
  }

  addParticipant(roomId: string, userId: string): void {
    if (!roomId || !userId) return;
    const room = this.ensureRoom({ roomId, participantId: userId });
    room.participantIds.add(userId);
  }

  appendSegment(
    roomId: string,
    segment: TranscriptSegmentItem
  ): RoomTranscriptMemoryState {
    const room = this.ensureRoom({ roomId, participantId: segment.speakerId });
    room.segments.push(segment);
    if (room.segments.length > 2500) {
      room.segments.shift();
    }
    return room;
  }

  getRoomState(roomId: string): RoomTranscriptMemoryState | undefined {
    return this.rooms.get(roomId);
  }

  formatTranscriptLines(segments: readonly TranscriptSegmentItem[]): string {
    return segments
      .map(
        (seg) =>
          `[${seg.timestampLabel}] ${seg.speakerName}: ${seg.text}`
      )
      .join('\n');
  }

  clearRoom(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (room) {
      room.segments = [];
      room.participantIds.clear();
      this.rooms.delete(roomId);
    }
  }
}

export const roomTranscriptMemory = new RoomTranscriptMemoryStore();

function parseNotesJson(rawText: string): Record<string, unknown> {
  const withoutThink = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const cleaned = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error('AI lecture notes response did not contain valid JSON.');
  }
}

function toStringList(value: unknown, maxItems = 12): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => sanitizeText(String(item ?? ''), 320))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function normalizeLectureNotes(
  rawJson: Record<string, unknown>,
  fallbackTitle: string
): LectureNotesPayload {
  const meetingTitle =
    sanitizeText(
      String(rawJson.meetingTitle ?? rawJson.meeting_title ?? fallbackTitle),
      180
    ) || fallbackTitle;

  const shortSummary = sanitizeText(
    String(rawJson.shortSummary ?? rawJson.short_summary ?? rawJson.summary ?? ''),
    1200
  );

  const rawTerms =
    rawJson.importantTerms ?? rawJson.important_terms ?? rawJson.terms ?? [];
  const importantTerms: LectureNotesTerm[] = Array.isArray(rawTerms)
    ? rawTerms
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object')
        )
        .slice(0, 16)
        .map((item) => ({
          term: sanitizeText(String(item.term ?? item.name ?? ''), 120),
          definition: sanitizeText(
            String(item.definition ?? item.meaning ?? item.description ?? ''),
            400
          ),
        }))
        .filter((item) => Boolean(item.term))
    : [];

  return {
    meetingTitle,
    shortSummary:
      shortSummary ||
      `Summary notes generated for "${meetingTitle}".`,
    mainTopics: toStringList(rawJson.mainTopics ?? rawJson.main_topics ?? rawJson.topics),
    keyPoints: toStringList(rawJson.keyPoints ?? rawJson.key_points),
    importantTerms,
    questionsDiscussed: toStringList(
      rawJson.questionsDiscussed ?? rawJson.questions_discussed ?? rawJson.questions
    ),
    actionItems: toStringList(
      rawJson.actionItems ?? rawJson.action_items ?? rawJson.actions
    ),
    followUpTopics: toStringList(
      rawJson.followUpTopics ?? rawJson.follow_up_topics ?? rawJson.followUps
    ),
  };
}

export interface GenerateNotesDeps {
  fetchFn?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

export async function generateStructuredLectureNotes(
  params: {
    title: string;
    topic?: string;
    hostName: string;
    fullTranscript: string;
    segments: readonly TranscriptSegmentItem[];
  },
  deps: GenerateNotesDeps = {}
): Promise<{ notes: LectureNotesPayload; model: string }> {
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchFn ?? fetch;
  const transcriptBody =
    params.fullTranscript.trim() ||
    roomTranscriptMemory.formatTranscriptLines(params.segments);

  if (!transcriptBody.trim()) {
    return {
      model: 'local-empty-transcript',
      notes: {
        meetingTitle: sanitizeText(params.title, 180) || 'Live Peer Session',
        shortSummary:
          'Live transcription finished with no spoken dialogue captured during the session.',
        mainTopics: params.topic ? [sanitizeText(params.topic, 120)] : [],
        keyPoints: [],
        importantTerms: [],
        questionsDiscussed: [],
        actionItems: ['Re-run transcription with an active microphone to capture spoken discussion.'],
        followUpTopics: [],
      },
    };
  }

  const systemPrompt = [
    'You are an academic note-taking assistant for PeerGroup, a peer-to-peer live study platform.',
    'Generate accurate, concise structured lecture notes strictly from the provided meeting transcript.',
    'Do not invent facts or quotes that are not supported by the transcript.',
    'Respond with STRICT JSON matching this exact shape (no markdown wrapper):',
    '{',
    '  "meetingTitle": "string",',
    '  "shortSummary": "2-4 sentence summary",',
    '  "mainTopics": ["string"],',
    '  "keyPoints": ["string"],',
    '  "importantTerms": [{"term": "string", "definition": "string"}],',
    '  "questionsDiscussed": ["string"],',
    '  "actionItems": ["string"],',
    '  "followUpTopics": ["string"]',
    '}',
  ].join('\n');

  const userPrompt = [
    `Meeting title: ${params.title}`,
    `Topic: ${params.topic || 'General study session'}`,
    `Host: ${params.hostName}`,
    '',
    'Full meeting transcript:',
    transcriptBody.slice(0, 40_000),
  ].join('\n');

  const adaptionKey = (env.ADAPTION_API_KEY || '').trim();
  const adaptionBase = (
    env.ADAPTION_API_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1'
  )
    .trim()
    .replace(/\/+$/, '');
  const adaptionModel = (env.ADAPTION_MODEL_ID || 'glm-5.3-flash').trim();
  const fallbackBase = (
    env.ADAPTION_FALLBACK_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1'
  )
    .trim()
    .replace(/\/+$/, '');
  const fallbackModel = (env.ADAPTION_FALLBACK_MODEL_ID || 'glm-5.3-flash').trim();

  const callChatEndpoint = async (
    baseUrl: string,
    apiKey: string,
    model: string,
    timeoutMs: number
  ): Promise<{ rawText: string; usedModel: string }> => {
    const res = await fetchFn(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        max_tokens: 4000,
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `AI notes API error (${res.status}): ${errText.slice(0, 180) || res.statusText}`
      );
    }
    const payload = (await res.json()) as {
      choices?: Array<{
        text?: string;
        message?: {
          content?: string | Array<{ text?: string }>;
          reasoning_content?: string;
          reasoning?: string;
        };
      }>;
      output_text?: string;
    };
    const msgContent = payload.choices?.[0]?.message?.content;
    const contentStr = Array.isArray(msgContent)
      ? msgContent.map((part) => part?.text || '').join('')
      : typeof msgContent === 'string'
        ? msgContent
        : '';
    const reasoningFallback =
      payload.choices?.[0]?.message?.reasoning_content ||
      payload.choices?.[0]?.message?.reasoning ||
      '';
    const rawText =
      payload.output_text ||
      contentStr ||
      payload.choices?.[0]?.text ||
      (reasoningFallback.includes('{') ? reasoningFallback : '');
    if (!rawText.trim()) {
      throw new Error('AI notes endpoint returned an empty response.');
    }
    return { rawText, usedModel: model };
  };

  if (adaptionKey) {
    try {
      const primaryTimeout = Math.min(
        Math.max(Number(env.ADAPTION_PRIMARY_TIMEOUT_MS) || 60_000, 10_000),
        180_000
      );
      const { rawText, usedModel } = await callChatEndpoint(
        adaptionBase,
        adaptionKey,
        adaptionModel,
        primaryTimeout
      );
      return {
        notes: normalizeLectureNotes(parseNotesJson(rawText), params.title),
        model: usedModel,
      };
    } catch (primaryErr) {
      if (
        fallbackBase !== adaptionBase ||
        fallbackModel !== adaptionModel
      ) {
        try {
          const { rawText, usedModel } = await callChatEndpoint(
            fallbackBase,
            adaptionKey,
            fallbackModel,
            45_000
          );
          return {
            notes: normalizeLectureNotes(parseNotesJson(rawText), params.title),
            model: usedModel,
          };
        } catch (fallbackErr) {
          if (
            !(env.OPENAI_API_KEY || '').trim() &&
            !(env.GEMINI_API_KEY || '').trim()
          ) {
            throw fallbackErr;
          }
        }
      } else if (
        !(env.OPENAI_API_KEY || '').trim() &&
        !(env.GEMINI_API_KEY || '').trim()
      ) {
        throw primaryErr;
      }
    }
  }

  const openaiKey = (env.OPENAI_API_KEY || '').trim();
  if (openaiKey) {
    try {
      const { rawText, usedModel } = await callChatEndpoint(
        'https://api.openai.com/v1',
        openaiKey,
        (env.OPENAI_NOTES_MODEL || 'gpt-4o-mini').trim(),
        45_000
      );
      return {
        notes: normalizeLectureNotes(parseNotesJson(rawText), params.title),
        model: usedModel,
      };
    } catch (openaiErr) {
      if (!(env.GEMINI_API_KEY || '').trim()) {
        throw openaiErr;
      }
    }
  }

  const geminiKey = (env.GEMINI_API_KEY || '').trim();
  if (geminiKey) {
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const preferredModel = (env.GEMINI_NOTES_MODEL || 'gemini-3.5-flash-lite').trim();
    const candidateModels = Array.from(
      new Set([preferredModel, 'gemini-3.5-flash-lite', 'gemini-flash-latest'])
    );
    let lastErr: unknown = null;

    for (let i = 0; i < candidateModels.length; i++) {
      const model = candidateModels[i];
      try {
        const response = await ai.models.generateContent({
          model,
          contents: `${systemPrompt}\n\n${userPrompt}`,
          config: { responseMimeType: 'application/json' },
        });
        const rawText = response.text || '';
        if (!rawText.trim()) {
          throw new Error('Gemini returned empty lecture notes.');
        }
        return {
          notes: normalizeLectureNotes(parseNotesJson(rawText), params.title),
          model,
        };
      } catch (err) {
        lastErr = err;
        const info = extractGeminiRateLimitInfo(err);
        if (info.isRateLimit && i < candidateModels.length - 1) {
          const waitMs = Math.min(info.retryAfterMs, 5_000);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
      }
    }

    const info = extractGeminiRateLimitInfo(lastErr);
    if (info.isRateLimit) {
      throw new Error(
        'AI lecture notes hit the Gemini rate limit. Wait a few seconds and click "Retry AI notes".'
      );
    }
    throw lastErr instanceof Error
      ? lastErr
      : new Error('Unable to generate AI lecture notes.');
  }

  throw new Error(
    'No backend AI API key is configured to generate lecture notes (set ADAPTION_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY).'
  );
}
