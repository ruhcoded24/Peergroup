import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  CERTIFICATE_CREDIT_BANDS,
  CERTIFICATE_CRITERIA,
  applyCertificateRubricRules,
  isNotProvided,
  normalizeExtractedField,
  parseDurationHours,
  type CertificateConfidence,
  type CertificateCriterionAssessment,
  type CertificateEvaluation,
  type CertificateExtractedDetails,
  type CriterionKey,
} from '../utils/certificateRubric.ts';
import type { PeerCertificate } from '../utils/phase2.ts';
import { normalizeExternalProfileUrl, sanitizeText } from './security.ts';

export function computeCertificateFingerprint(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function detectDuplicateCertificate(params: {
  candidateFingerprint?: string;
  candidateCertificateId?: string;
  existingCertificates: readonly PeerCertificate[];
  excludeCertId?: string;
}): { existingId: string; reason: string } | null {
  const normFp = (params.candidateFingerprint || '').trim().toLowerCase();
  const normCertId = (params.candidateCertificateId || '').trim().toLowerCase();
  const hasRealCertId =
    Boolean(normCertId) &&
    !isNotProvided(normCertId) &&
    normCertId.length >= 3;

  for (const existing of params.existingCertificates) {
    if (params.excludeCertId && existing.id === params.excludeCertId) {
      continue;
    }
    const existingFp = (
      existing.contentFingerprint ||
      existing.evaluation?.contentFingerprint ||
      ''
    )
      .trim()
      .toLowerCase();
    if (normFp && existingFp && normFp === existingFp) {
      return {
        existingId: existing.id,
        reason: `This exact certificate file matches your previously uploaded "${existing.title}" submission.`,
      };
    }

    const existingCertId = (existing.certificateId || '').trim().toLowerCase();
    if (
      hasRealCertId &&
      existingCertId &&
      !isNotProvided(existingCertId) &&
      normCertId === existingCertId
    ) {
      return {
        existingId: existing.id,
        reason: `Certificate ID "${params.candidateCertificateId}" is already associated with "${existing.title}".`,
      };
    }
  }

  return null;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().trim();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower)) return true;
  const match172 = lower.match(/^172\.(\d+)\./);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export async function checkVerificationUrlReachable(
  rawUrl: string,
  fetchFn: typeof fetch = fetch
): Promise<boolean> {
  if (isNotProvided(rawUrl)) return false;
  const normalized = normalizeExternalProfileUrl(rawUrl);
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    if (isPrivateOrLocalHostname(parsed.hostname)) return false;
    const res = await fetchFn(parsed.toString(), {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
    });
    return res.ok || (res.status >= 300 && res.status < 400);
  } catch {
    return false;
  }
}

export interface CertificateOverrides {
  learnerName?: string;
  title?: string;
  issuer?: string;
  issuedDate?: string;
  durationHours?: number | null;
  certificateId?: string;
  credentialUrl?: string;
  assessmentType?: string;
  departmentOrCourse?: string;
}

export interface EvaluateCertificateDeps {
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  geminiEvaluateFn?: (params: {
    apiKey: string;
    base64Data?: string;
    mimeType?: string;
    prompt: string;
  }) => Promise<string>;
}

function parseModelJson(rawText: string): Record<string, unknown> {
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
    throw new Error('Certificate evaluator returned unreadable JSON.');
  }
}

function normalizeConfidence(raw: unknown): CertificateConfidence {
  const s = String(raw || 'medium').trim().toLowerCase();
  if (s === 'high' || s === 'medium' || s === 'low') return s;
  return 'medium';
}

function normalizeCriteriaBreakdown(
  rawList: unknown,
  fallbackVerificationNote: string
): CertificateCriterionAssessment[] {
  const map = new Map<CriterionKey, CertificateCriterionAssessment>();
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const key = String(obj.criterion ?? obj.key ?? '') as CriterionKey;
      const matched = CERTIFICATE_CRITERIA.find((c) => c.key === key);
      if (!matched) continue;
      const statusRaw = String(obj.status || 'partial').toLowerCase();
      const status: 'met' | 'partial' | 'missing' =
        statusRaw === 'met' || statusRaw === 'partial' || statusRaw === 'missing'
          ? statusRaw
          : 'partial';
      map.set(key, {
        criterion: key,
        label: matched.label,
        status,
        reasoning: sanitizeText(String(obj.reasoning || ''), 360) || 'Evaluated from submitted certificate data.',
      });
    }
  }

  return CERTIFICATE_CRITERIA.map((c) => {
    const existing = map.get(c.key);
    if (existing) return existing;
    return {
      criterion: c.key,
      label: c.label,
      status: 'missing',
      reasoning:
        c.key === 'verification'
          ? fallbackVerificationNote
          : `${c.label} details were not clearly evidenced on the certificate.`,
    };
  });
}

export async function evaluateCertificateWithAI(
  params: {
    buffer?: Buffer | null;
    mimeType?: string;
    fileName?: string;
    departmentOrCourse?: string;
    studentSkills?: readonly string[];
    overrides?: CertificateOverrides;
    existingCertificates: readonly PeerCertificate[];
    excludeCertId?: string;
  },
  deps: EvaluateCertificateDeps = {}
): Promise<{
  extracted: CertificateExtractedDetails;
  evaluation: CertificateEvaluation;
  contentFingerprint?: string;
}> {
  const env = deps.env ?? process.env;
  const fetchFn = deps.fetchFn ?? fetch;
  const contentFingerprint = params.buffer
    ? computeCertificateFingerprint(params.buffer)
    : undefined;

  const rubricSummary = CERTIFICATE_CREDIT_BANDS.map(
    (b) => `- ${b.label}: ${b.description}`
  ).join('\n');

  const deptContext = sanitizeText(
    params.departmentOrCourse ||
      (params.studentSkills?.length ? params.studentSkills.slice(0, 6).join(', ') : 'General / not provided'),
    180
  );

  const overridesNote = params.overrides
    ? [
        params.overrides.learnerName ? `Student-provided learnerName: ${params.overrides.learnerName}` : '',
        params.overrides.title ? `Student-provided courseOrEvent: ${params.overrides.title}` : '',
        params.overrides.issuer ? `Student-provided issuer: ${params.overrides.issuer}` : '',
        params.overrides.issuedDate ? `Student-provided issueDate: ${params.overrides.issuedDate}` : '',
        params.overrides.durationHours !== undefined && params.overrides.durationHours !== null
          ? `Student-provided durationHours: ${params.overrides.durationHours}`
          : '',
        params.overrides.certificateId ? `Student-provided certificateId: ${params.overrides.certificateId}` : '',
        params.overrides.credentialUrl ? `Student-provided verificationUrl: ${params.overrides.credentialUrl}` : '',
        params.overrides.assessmentType ? `Student-provided assessmentType: ${params.overrides.assessmentType}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const prompt = [
    'You are an academic certificate evaluator for a peer-to-peer learning platform.',
    'Treat credits strictly as suggestions, NOT official college credits.',
    'CRITICAL RULES:',
    '1. Extract details strictly from the certificate (and any explicit student-provided corrections below).',
    '2. NEVER invent missing details. If any field is absent or illegible, return "not provided" (and null for durationHours).',
    '3. NEVER claim the certificate is genuine based solely on visual appearance or uploaded image styling.',
    '4. Use ONLY the rubric below:',
    rubricSummary,
    '',
    `Student course / department context: ${deptContext}`,
    overridesNote ? `\nStudent-provided details / corrections:\n${overridesNote}` : '',
    '',
    'Return STRICT JSON (no markdown fence) with this exact schema:',
    '{',
    '  "learnerName": "string or not provided",',
    '  "courseOrEvent": "string or not provided",',
    '  "issuer": "string or not provided",',
    '  "issueDate": "string or not provided",',
    '  "durationHours": number_or_null,',
    '  "durationLabel": "e.g. 16 hours or not provided",',
    '  "certificateId": "string or not provided",',
    '  "verificationUrl": "string or not provided",',
    '  "assessmentType": "e.g. Graded exam and capstone project or not provided",',
    '  "hasAssessment": boolean,',
    '  "substantialAdvancedWork": boolean,',
    '  "issuerAssessable": boolean,',
    '  "durationConsistent": boolean,',
    '  "confidence": "high" | "medium" | "low",',
    '  "criteriaBreakdown": [',
    '    { "criterion": "hoursAndEffort", "status": "met"|"partial"|"missing", "reasoning": "string" },',
    '    { "criterion": "assessment", "status": "met"|"partial"|"missing", "reasoning": "string" },',
    '    { "criterion": "relevance", "status": "met"|"partial"|"missing", "reasoning": "string" },',
    '    { "criterion": "issuerCredibility", "status": "met"|"partial"|"missing", "reasoning": "string" },',
    '    { "criterion": "verification", "status": "met"|"partial"|"missing", "reasoning": "string" }',
    '  ],',
    '  "missingEvidence": ["string"]',
    '}',
  ].join('\n');

  let rawModelText = '';
  let usedModel = '';

  const geminiKey = (env.GEMINI_API_KEY || '').trim();
  const adaptionKey = (env.ADAPTION_API_KEY || '').trim();

  if (deps.geminiEvaluateFn) {
    usedModel = (env.GEMINI_CERT_MODEL || 'gemini-3.5-flash-lite').trim();
    rawModelText = await deps.geminiEvaluateFn({
      apiKey: geminiKey || 'test-key',
      base64Data: params.buffer ? params.buffer.toString('base64') : undefined,
      mimeType: params.mimeType,
      prompt,
    });
  } else if (geminiKey && params.buffer && params.mimeType) {
    const preferredModel = (env.GEMINI_CERT_MODEL || 'gemini-3.5-flash-lite').trim();
    const candidates = Array.from(
      new Set([preferredModel, 'gemini-3.5-flash-lite', 'gemini-flash-latest'])
    );
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    let lastErr: unknown;
    for (const modelName of candidates) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: params.mimeType,
                    data: params.buffer.toString('base64'),
                  },
                },
              ],
            },
          ],
          config: { responseMimeType: 'application/json' },
        });
        usedModel = modelName;
        rawModelText = response.text || '';
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!rawModelText) {
      throw lastErr instanceof Error
        ? lastErr
        : new Error('Gemini certificate evaluation failed.');
    }
  } else if (adaptionKey) {
    const baseUrl = (
      env.ADAPTION_API_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1'
    )
      .trim()
      .replace(/\/+$/, '');
    usedModel = (env.ADAPTION_MODEL_ID || 'glm-5.3-flash').trim();
    const res = await fetchFn(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adaptionKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: usedModel,
        messages: [
          { role: 'system', content: 'Return strict JSON only.' },
          { role: 'user', content: prompt },
        ],
        max_tokens: 1400,
        temperature: 0.1,
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Certificate AI evaluator error (${res.status}): ${errText.slice(0, 160) || res.statusText}`
      );
    }
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      output_text?: string;
    };
    rawModelText = payload.output_text || payload.choices?.[0]?.message?.content || '';
  } else if (geminiKey) {
    usedModel = (env.GEMINI_CERT_MODEL || 'gemini-3.5-flash-lite').trim();
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const response = await ai.models.generateContent({
      model: usedModel,
      contents: prompt,
      config: { responseMimeType: 'application/json' },
    });
    rawModelText = response.text || '';
  } else {
    throw new Error(
      'AI certificate evaluator is not configured on the server (set GEMINI_API_KEY or ADAPTION_API_KEY).'
    );
  }

  if (!rawModelText.trim()) {
    throw new Error('Certificate file could not be read or AI returned an empty evaluation.');
  }

  const parsed = parseModelJson(rawModelText);

  const overrides = params.overrides;
  const durationHours =
    overrides?.durationHours !== undefined && overrides.durationHours !== null
      ? parseDurationHours(overrides.durationHours)
      : parseDurationHours(parsed.durationHours, parsed.durationLabel);

  const extracted: CertificateExtractedDetails = {
    learnerName: normalizeExtractedField(
      overrides?.learnerName ?? parsed.learnerName
    ),
    courseOrEvent: normalizeExtractedField(
      overrides?.title ?? parsed.courseOrEvent
    ),
    issuer: normalizeExtractedField(overrides?.issuer ?? parsed.issuer),
    issueDate: normalizeExtractedField(
      overrides?.issuedDate ?? parsed.issueDate,
      60
    ),
    durationHours,
    durationLabel:
      durationHours !== null
        ? `${durationHours} hours`
        : normalizeExtractedField(parsed.durationLabel, 60),
    certificateId: normalizeExtractedField(
      overrides?.certificateId ?? parsed.certificateId,
      100
    ),
    verificationUrl: normalizeExtractedField(
      overrides?.credentialUrl ?? parsed.verificationUrl,
      300
    ),
    assessmentType: normalizeExtractedField(
      overrides?.assessmentType ?? parsed.assessmentType,
      160
    ),
    departmentOrCourse: deptContext,
  };

  // Validate verification URL format cleanly
  if (!isNotProvided(extracted.verificationUrl)) {
    const validUrl = normalizeExternalProfileUrl(extracted.verificationUrl);
    extracted.verificationUrl = validUrl ?? 'not provided';
  }

  const verificationUrlReachable = !isNotProvided(extracted.verificationUrl)
    ? await checkVerificationUrlReachable(extracted.verificationUrl, fetchFn)
    : false;

  const duplicateMatch = detectDuplicateCertificate({
    candidateFingerprint: contentFingerprint,
    candidateCertificateId: extracted.certificateId,
    existingCertificates: params.existingCertificates,
    excludeCertId: params.excludeCertId,
  });

  const verificationFallbackNote = !isNotProvided(extracted.verificationUrl)
    ? verificationUrlReachable
      ? 'A verification URL was provided and responded cleanly, though visual appearance alone does not guarantee authenticity.'
      : 'A verification URL was provided, but could not be automatically confirmed.'
    : !isNotProvided(extracted.certificateId)
      ? 'A certificate ID is listed, but no independent verification URL was provided.'
      : 'No certificate ID or verification URL was found; visual appearance alone cannot verify authenticity.';

  const criteriaBreakdown = normalizeCriteriaBreakdown(
    parsed.criteriaBreakdown,
    verificationFallbackNote
  );

  const aiMissingEvidence = Array.isArray(parsed.missingEvidence)
    ? parsed.missingEvidence.map((x) => sanitizeText(String(x || ''), 200)).filter(Boolean)
    : [];

  const hasAssessment =
    Boolean(parsed.hasAssessment) ||
    (!isNotProvided(extracted.assessmentType) &&
      !/none|no assessment|attendance only|participation only/i.test(
        extracted.assessmentType
      ));

  const evaluation = applyCertificateRubricRules({
    extracted,
    hasAssessment,
    substantialAdvancedWork: Boolean(parsed.substantialAdvancedWork),
    issuerAssessable:
      parsed.issuerAssessable !== false && !isNotProvided(extracted.issuer),
    durationConsistent: parsed.durationConsistent !== false,
    verificationUrlReachable,
    rawConfidence: normalizeConfidence(parsed.confidence),
    criteriaBreakdown,
    aiMissingEvidence,
    duplicateMatch,
    model: usedModel,
    contentFingerprint,
  });

  return {
    extracted,
    evaluation,
    contentFingerprint,
  };
}
