/**
 * Configurable College Credit Suggestion Rubric for PeerGroup Certificate Evaluator.
 * Institutions can adjust credit bands, hour thresholds, and criterion labels here
 * without changing evaluation or UI code.
 */

export type CertificateEvaluationStatus =
  | 'Suggested'
  | 'Needs more evidence'
  | 'Possible duplicate';

export type CertificateConfidence = 'high' | 'medium' | 'low';

export type CertificateVerificationStatus =
  | 'verified_url_present'
  | 'id_only_unverified'
  | 'unverifiable';

export type CriterionKey =
  | 'hoursAndEffort'
  | 'assessment'
  | 'relevance'
  | 'issuerCredibility'
  | 'verification';

export interface CreditBandConfig {
  id: string;
  label: string;
  minHours: number;
  maxHours: number | null;
  requiresAssessment: boolean;
  credits: number[];
  description: string;
}

export const CERTIFICATE_CREDIT_BANDS: readonly CreditBandConfig[] = [
  {
    id: 'band-1',
    label: '1 credit',
    minHours: 1,
    maxHours: 3,
    requiresAssessment: false,
    credits: [1],
    description: 'Short webinar or participation certificate (1–3 hours)',
  },
  {
    id: 'band-2',
    label: '2 credits',
    minHours: 4,
    maxHours: 10,
    requiresAssessment: true,
    credits: [2],
    description: 'Skill course (4–10 hours) with an assessment',
  },
  {
    id: 'band-3',
    label: '3 credits',
    minHours: 11,
    maxHours: 25,
    requiresAssessment: true,
    credits: [3],
    description: 'Course or project (11–25 hours) with an assessment',
  },
  {
    id: 'band-4-5',
    label: '4–5 credits',
    minHours: 25.01,
    maxHours: null,
    requiresAssessment: true,
    credits: [4, 5],
    description:
      'Advanced course or substantial project (over 25 hours); 5 only when substantial advanced work is evidenced',
  },
] as const;

export const CERTIFICATE_CRITERIA: ReadonlyArray<{
  key: CriterionKey;
  label: string;
}> = [
  { key: 'hoursAndEffort', label: 'Hours & effort' },
  { key: 'assessment', label: 'Quiz, exam, or project assessment' },
  { key: 'relevance', label: 'Relevance to course or department' },
  { key: 'issuerCredibility', label: 'Issuing organization credibility' },
  { key: 'verification', label: 'Independent certificate / ID verification' },
] as const;

export const CERTIFICATE_AI_DISCLAIMER =
  'AI-suggested credits are advisory only and are not official college credits. AI can make mistakes, and visual appearance alone does not verify authenticity.';

export interface CertificateExtractedDetails {
  learnerName: string;
  courseOrEvent: string;
  issuer: string;
  issueDate: string;
  durationHours: number | null;
  durationLabel: string;
  certificateId: string;
  verificationUrl: string;
  assessmentType: string;
  departmentOrCourse: string;
}

export interface CertificateCriterionAssessment {
  criterion: CriterionKey;
  label: string;
  status: 'met' | 'partial' | 'missing';
  reasoning: string;
}

export interface CertificateEvaluation {
  status: CertificateEvaluationStatus;
  suggestedCredits: number | null;
  confidence: CertificateConfidence;
  verificationStatus: CertificateVerificationStatus;
  criteriaBreakdown: CertificateCriterionAssessment[];
  missingEvidence: string[];
  duplicateOfCertificateId?: string;
  duplicateReason?: string;
  aiNotice: string;
  evaluatedAt: string;
  model: string;
  contentFingerprint?: string;
}

export function isNotProvided(value: string | null | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  return (
    !normalized ||
    normalized === 'not provided' ||
    normalized === 'n/a' ||
    normalized === 'unknown' ||
    normalized === 'none'
  );
}

export function normalizeExtractedField(value: unknown, maxLen = 180): string {
  const str = String(value ?? '').trim();
  if (isNotProvided(str)) return 'not provided';
  return str.slice(0, maxLen);
}

export function parseDurationHours(rawHours: unknown, rawLabel?: unknown): number | null {
  if (typeof rawHours === 'number' && Number.isFinite(rawHours) && rawHours > 0) {
    return Math.round(rawHours * 10) / 10;
  }
  const text = `${String(rawHours ?? '')} ${String(rawLabel ?? '')}`.trim();
  const match = text.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/i);
  if (match) {
    const val = Number(match[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 10) / 10;
  }
  return null;
}

/**
 * Computes whole suggested credits from the configured rubric bands.
 * Returns null if duration is missing or < 1 hour.
 */
export function computeRubricCredits(params: {
  durationHours: number | null;
  hasAssessment: boolean;
  substantialAdvancedWork: boolean;
}): number | null {
  const hours = params.durationHours;
  if (hours === null || !Number.isFinite(hours) || hours < 1) {
    return null;
  }

  if (hours <= 3) {
    return 1;
  }
  if (hours <= 10) {
    return params.hasAssessment ? 2 : 1;
  }
  if (hours <= 25) {
    return params.hasAssessment ? 3 : 2;
  }
  // Over 25 hours -> 4-5 band (5 only for substantial advanced work + assessment)
  if (!params.hasAssessment) {
    return 3;
  }
  return params.substantialAdvancedWork ? 5 : 4;
}

export function applyCertificateRubricRules(params: {
  extracted: CertificateExtractedDetails;
  hasAssessment: boolean;
  substantialAdvancedWork: boolean;
  issuerAssessable: boolean;
  durationConsistent: boolean;
  verificationUrlReachable: boolean;
  rawConfidence: CertificateConfidence;
  criteriaBreakdown: CertificateCriterionAssessment[];
  aiMissingEvidence: string[];
  duplicateMatch?: { existingId: string; reason: string } | null;
  model: string;
  contentFingerprint?: string;
}): CertificateEvaluation {
  const missing = new Set<string>(
    params.aiMissingEvidence.map((m) => m.trim()).filter(Boolean)
  );

  const hasDuration =
    params.extracted.durationHours !== null &&
    params.extracted.durationHours >= 1 &&
    params.durationConsistent;
  if (!hasDuration) {
    missing.add(
      !params.durationConsistent
        ? 'Duration information on the certificate is inconsistent or unclear.'
        : 'Course/event duration in hours is not provided.'
    );
  }

  const hasIssuer = !isNotProvided(params.extracted.issuer) && params.issuerAssessable;
  if (!hasIssuer) {
    missing.add('Issuing organization is missing or cannot be reliably assessed.');
  }

  const hasCertId = !isNotProvided(params.extracted.certificateId);
  const hasVerificationUrl = !isNotProvided(params.extracted.verificationUrl);
  const canVerify = hasVerificationUrl || hasCertId;
  if (!canVerify) {
    missing.add(
      'No certificate ID or independent verification URL was provided.'
    );
  }

  const verificationStatus: CertificateVerificationStatus = hasVerificationUrl
    ? params.verificationUrlReachable
      ? 'verified_url_present'
      : 'id_only_unverified'
    : hasCertId
      ? 'id_only_unverified'
      : 'unverifiable';

  if (params.duplicateMatch) {
    return {
      status: 'Possible duplicate',
      suggestedCredits: null,
      confidence: 'high',
      verificationStatus,
      criteriaBreakdown: params.criteriaBreakdown,
      missingEvidence: Array.from(missing),
      duplicateOfCertificateId: params.duplicateMatch.existingId,
      duplicateReason: params.duplicateMatch.reason,
      aiNotice: CERTIFICATE_AI_DISCLAIMER,
      evaluatedAt: new Date().toISOString(),
      model: params.model,
      contentFingerprint: params.contentFingerprint,
    };
  }

  // Missing/inconsistent duration, unassessable issuer, or unverifiable certificate -> Needs more evidence
  if (!hasDuration || !hasIssuer || !canVerify) {
    return {
      status: 'Needs more evidence',
      suggestedCredits: null,
      confidence: params.rawConfidence === 'high' ? 'medium' : params.rawConfidence,
      verificationStatus,
      criteriaBreakdown: params.criteriaBreakdown,
      missingEvidence: Array.from(missing),
      aiNotice: CERTIFICATE_AI_DISCLAIMER,
      evaluatedAt: new Date().toISOString(),
      model: params.model,
      contentFingerprint: params.contentFingerprint,
    };
  }

  const suggestedCredits = computeRubricCredits({
    durationHours: params.extracted.durationHours,
    hasAssessment: params.hasAssessment,
    substantialAdvancedWork: params.substantialAdvancedWork,
  });

  if (suggestedCredits === null) {
    missing.add('Insufficient duration (minimum 1 hour required).');
    return {
      status: 'Needs more evidence',
      suggestedCredits: null,
      confidence: 'low',
      verificationStatus,
      criteriaBreakdown: params.criteriaBreakdown,
      missingEvidence: Array.from(missing),
      aiNotice: CERTIFICATE_AI_DISCLAIMER,
      evaluatedAt: new Date().toISOString(),
      model: params.model,
      contentFingerprint: params.contentFingerprint,
    };
  }

  return {
    status: 'Suggested',
    suggestedCredits,
    confidence: params.rawConfidence,
    verificationStatus,
    criteriaBreakdown: params.criteriaBreakdown,
    missingEvidence: Array.from(missing),
    aiNotice: CERTIFICATE_AI_DISCLAIMER,
    evaluatedAt: new Date().toISOString(),
    model: params.model,
    contentFingerprint: params.contentFingerprint,
  };
}
