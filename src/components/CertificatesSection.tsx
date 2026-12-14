import { useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  evaluateCertificateWithProgress,
  reEvaluateCertificateDetails,
} from '../services/apiClient';
import {
  CERTIFICATE_AI_DISCLAIMER,
  CERTIFICATE_CREDIT_BANDS,
  isNotProvided,
  type CertificateEvaluation,
} from '../utils/certificateRubric';
import type { PeerCertificate } from '../utils/phase2';

interface CertificatesSectionProps {
  certificates: readonly PeerCertificate[];
  editable: boolean;
  ownerName: string;
  studentDepartment?: string;
  onUpdate?: (next: PeerCertificate[]) => Promise<void> | void;
  embedded?: boolean;
}

const ACCEPTED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function normalizeOptionalCredentialUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || isNotProvided(trimmed)) return '';
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function titleFromFilename(name: string): string {
  return name
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function StatusBadge({ evaluation }: { evaluation: CertificateEvaluation }) {
  const cls =
    evaluation.status === 'Suggested'
      ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
      : evaluation.status === 'Possible duplicate'
        ? 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300'
        : 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300';

  const Icon =
    evaluation.status === 'Suggested'
      ? CheckCircle2
      : evaluation.status === 'Possible duplicate'
        ? Copy
        : AlertTriangle;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{evaluation.status}</span>
    </span>
  );
}

function verificationLabel(ev: CertificateEvaluation): string {
  if (ev.verificationStatus === 'verified_url_present') {
    return 'Verification URL checked';
  }
  if (ev.verificationStatus === 'id_only_unverified') {
    return 'ID present (not independently verified)';
  }
  return 'Unverifiable (missing ID & URL)';
}

export function CertificatesSection({
  certificates,
  editable,
  ownerName,
  studentDepartment = '',
  onUpdate,
  embedded = false,
}: CertificatesSectionProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [rubricOpen, setRubricOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [department, setDepartment] = useState(studentDepartment);
  const [title, setTitle] = useState('');
  const [issuer, setIssuer] = useState('');
  const [issuedDate, setIssuedDate] = useState('');
  const [durationHours, setDurationHours] = useState('');
  const [certificateId, setCertificateId] = useState('');
  const [credentialUrl, setCredentialUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [evalPhase, setEvalPhase] = useState<'idle' | 'uploading' | 'evaluating'>('idle');
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewCert, setPreviewCert] = useState<PeerCertificate | null>(null);

  // Per-certificate expanded breakdown & correction form
  const [expandedEvalIds, setExpandedEvalIds] = useState<Record<string, boolean>>({});
  const [editingCertId, setEditingCertId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    learnerName: string;
    title: string;
    issuer: string;
    issuedDate: string;
    durationHours: string;
    certificateId: string;
    credentialUrl: string;
    assessmentType: string;
    department: string;
  }>({
    learnerName: '',
    title: '',
    issuer: '',
    issuedDate: '',
    durationHours: '',
    certificateId: '',
    credentialUrl: '',
    assessmentType: '',
    department: '',
  });
  const [reEvaluatingId, setReEvaluatingId] = useState<string | null>(null);

  const resetForm = () => {
    setSelectedFile(null);
    setTitle('');
    setIssuer('');
    setIssuedDate('');
    setDurationHours('');
    setCertificateId('');
    setCredentialUrl('');
    setUploadProgress(0);
    setEvalPhase('idle');
    setError(null);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!ACCEPTED_MIME_TYPES.has(file.type)) {
      setError('Unsupported file type. Upload a PDF, PNG, JPEG, WebP, or GIF certificate.');
      event.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Certificate file exceeds the 5 MB limit.');
      event.target.value = '';
      return;
    }
    setError(null);
    setSelectedFile(file);
    event.target.value = '';
  };

  const handleUploadAndEvaluate = async () => {
    if (!onUpdate) return;
    if (!selectedFile) {
      setError('Please select a certificate file (PDF or image).');
      return;
    }
    const cleanCredUrl = normalizeOptionalCredentialUrl(credentialUrl);
    if (cleanCredUrl === null) {
      setError('Enter a valid verification link starting with https:// or leave it blank.');
      return;
    }
    const parsedDur = durationHours.trim() ? Number(durationHours.trim()) : null;
    if (durationHours.trim() && (!Number.isFinite(parsedDur) || (parsedDur ?? 0) <= 0)) {
      setError('Duration must be a positive number of hours.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setUploadProgress(0);
    setEvalPhase('uploading');

    try {
      const evalRes = await evaluateCertificateWithProgress({
        file: selectedFile,
        departmentOrCourse: department.trim() || studentDepartment || undefined,
        title: title.trim() || undefined,
        issuer: issuer.trim() || undefined,
        issuedDate: issuedDate.trim() || undefined,
        durationHours: parsedDur,
        certificateId: certificateId.trim() || undefined,
        credentialUrl: cleanCredUrl || undefined,
        onProgress: (pct) => {
          setUploadProgress(pct);
          if (pct >= 100) setEvalPhase('evaluating');
        },
      });
      setEvalPhase('evaluating');

      const uploadedFile = evalRes.file;
      if (!uploadedFile?.url) {
        throw new Error('Certificate upload did not return a file URL.');
      }

      const ext = evalRes.extracted;
      const newCertId = `cert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const resolvedTitle = !isNotProvided(ext.courseOrEvent)
        ? ext.courseOrEvent
        : title.trim() || titleFromFilename(selectedFile.name) || 'Certificate';

      const nextCert: PeerCertificate = {
        id: newCertId,
        title: resolvedTitle,
        issuer: !isNotProvided(ext.issuer) ? ext.issuer : issuer.trim(),
        issuedDate: !isNotProvided(ext.issueDate) ? ext.issueDate : issuedDate.trim(),
        credentialUrl: !isNotProvided(ext.verificationUrl) ? ext.verificationUrl : cleanCredUrl || undefined,
        fileUrl: uploadedFile.url,
        fileName: uploadedFile.name,
        mimeType: uploadedFile.mimeType,
        learnerName: ext.learnerName,
        durationHours: ext.durationHours,
        certificateId: ext.certificateId,
        assessmentType: ext.assessmentType,
        department: ext.departmentOrCourse,
        contentFingerprint: evalRes.contentFingerprint,
        evaluation: evalRes.evaluation,
      };

      await onUpdate([nextCert, ...certificates]);
      setExpandedEvalIds((prev) => ({ ...prev, [newCertId]: true }));
      resetForm();
      setFormOpen(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not evaluate certificate. Please try again.'
      );
    } finally {
      setSubmitting(false);
      setEvalPhase('idle');
    }
  };

  const openEditCorrection = (cert: PeerCertificate) => {
    setEditingCertId(cert.id);
    setEditDraft({
      learnerName: cert.learnerName && !isNotProvided(cert.learnerName) ? cert.learnerName : '',
      title: cert.title || '',
      issuer: cert.issuer && !isNotProvided(cert.issuer) ? cert.issuer : '',
      issuedDate: cert.issuedDate && !isNotProvided(cert.issuedDate) ? cert.issuedDate : '',
      durationHours:
        cert.durationHours !== undefined && cert.durationHours !== null
          ? String(cert.durationHours)
          : '',
      certificateId:
        cert.certificateId && !isNotProvided(cert.certificateId) ? cert.certificateId : '',
      credentialUrl:
        cert.credentialUrl && !isNotProvided(cert.credentialUrl) ? cert.credentialUrl : '',
      assessmentType:
        cert.assessmentType && !isNotProvided(cert.assessmentType) ? cert.assessmentType : '',
      department: cert.department || studentDepartment || '',
    });
  };

  const handleSaveCorrectionAndReEvaluate = async (cert: PeerCertificate) => {
    if (!onUpdate || reEvaluatingId) return;
    const cleanUrl = normalizeOptionalCredentialUrl(editDraft.credentialUrl);
    if (cleanUrl === null) {
      setError('Enter a valid verification link starting with https:// or leave it blank.');
      return;
    }
    const parsedDur = editDraft.durationHours.trim()
      ? Number(editDraft.durationHours.trim())
      : null;
    if (editDraft.durationHours.trim() && (!Number.isFinite(parsedDur) || (parsedDur ?? 0) <= 0)) {
      setError('Duration must be a positive number of hours.');
      return;
    }

    setReEvaluatingId(cert.id);
    setError(null);
    try {
      const res = await reEvaluateCertificateDetails({
        certId: cert.id,
        fileUrl: cert.fileUrl,
        fileName: cert.fileName,
        mimeType: cert.mimeType,
        departmentOrCourse: editDraft.department.trim() || undefined,
        learnerName: editDraft.learnerName.trim() || undefined,
        title: editDraft.title.trim() || cert.title,
        issuer: editDraft.issuer.trim() || undefined,
        issuedDate: editDraft.issuedDate.trim() || undefined,
        durationHours: parsedDur,
        certificateId: editDraft.certificateId.trim() || undefined,
        credentialUrl: cleanUrl || undefined,
        assessmentType: editDraft.assessmentType.trim() || undefined,
      });

      const ext = res.extracted;
      const updatedCert: PeerCertificate = {
        ...cert,
        title: !isNotProvided(ext.courseOrEvent) ? ext.courseOrEvent : editDraft.title.trim() || cert.title,
        issuer: !isNotProvided(ext.issuer) ? ext.issuer : editDraft.issuer.trim(),
        issuedDate: !isNotProvided(ext.issueDate) ? ext.issueDate : editDraft.issuedDate.trim(),
        credentialUrl: !isNotProvided(ext.verificationUrl) ? ext.verificationUrl : cleanUrl || undefined,
        learnerName: ext.learnerName,
        durationHours: ext.durationHours,
        certificateId: ext.certificateId,
        assessmentType: ext.assessmentType,
        department: ext.departmentOrCourse,
        contentFingerprint: res.contentFingerprint ?? cert.contentFingerprint,
        evaluation: res.evaluation,
      };

      await onUpdate(certificates.map((c) => (c.id === cert.id ? updatedCert : c)));
      setEditingCertId(null);
      setExpandedEvalIds((prev) => ({ ...prev, [cert.id]: true }));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to re-evaluate certificate.'
      );
    } finally {
      setReEvaluatingId(null);
    }
  };

  const handleRemove = async (id: string) => {
    if (!onUpdate || removingId) return;
    setRemovingId(id);
    setError(null);
    try {
      await onUpdate(certificates.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove certificate.');
    } finally {
      setRemovingId(null);
    }
  };

  const totalSuggestedCredits = certificates.reduce((sum, cert) => {
    if (
      cert.evaluation?.status === 'Suggested' &&
      typeof cert.evaluation.suggestedCredits === 'number'
    ) {
      return sum + cert.evaluation.suggestedCredits;
    }
    return sum;
  }, 0);

  const containerClass = embedded
    ? 'rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 p-6 shadow-sm dark:shadow-none'
    : 'rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 p-6 shadow-sm dark:shadow-none';

  return (
    <section className={containerClass} aria-label="Certificates and AI credit evaluator">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Award className="h-4 w-4 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
            Certificates & AI credit evaluator
          </h2>
          <span className="rounded-full border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/[0.04] px-2.5 py-0.5 font-mono-num text-[11px] text-[#0284C7] dark:text-[#7DD3FC]">
            {certificates.length} {certificates.length === 1 ? 'certificate' : 'certificates'}
          </span>
          {totalSuggestedCredits > 0 && (
            <span className="rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              {totalSuggestedCredits} suggested {totalSuggestedCredits === 1 ? 'credit' : 'credits'} (advisory)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRubricOpen((v) => !v)}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-3 text-xs font-medium text-slate-700 dark:text-[#CBD5E1] hover:border-[#0284C7]/50 dark:hover:border-[#00D9FF]/50 cursor-pointer"
          >
            <HelpCircle className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" />
            <span>Credit rubric</span>
          </button>

          {editable && onUpdate && (
            <button
              type="button"
              onClick={() => {
                if (formOpen) {
                  setFormOpen(false);
                  resetForm();
                } else {
                  setFormOpen(true);
                }
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#0284C7]/45 dark:border-[#00D9FF]/45 bg-[#0284C7]/10 dark:bg-[#00D9FF]/12 px-3.5 text-xs font-semibold text-[#0284C7] dark:text-[#7DD3FC] hover:border-[#0284C7] dark:hover:border-[#00D9FF] hover:text-[#0369A1] dark:hover:text-white cursor-pointer"
            >
              {formOpen ? (
                <>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload & evaluate</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      <p className="mt-2 text-[11px] text-slate-500 dark:text-[#94A3B8]">
        {CERTIFICATE_AI_DISCLAIMER}
      </p>

      {rubricOpen && (
        <div className="mt-3 rounded-xl border border-[#0284C7]/25 dark:border-[#00D9FF]/25 bg-sky-50/70 dark:bg-[#030712]/75 p-4 text-xs space-y-2">
          <p className="font-semibold text-slate-950 dark:text-white">
            Starting Credit Suggestion Rubric (advisory only)
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CERTIFICATE_CREDIT_BANDS.map((band) => (
              <div
                key={band.id}
                className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.03] px-3 py-2"
              >
                <span className="font-semibold text-[#0284C7] dark:text-[#7DD3FC]">
                  {band.label}:
                </span>{' '}
                <span className="text-slate-600 dark:text-[#CBD5E1]">{band.description}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {editable && formOpen && (
        <div className="mt-4 rounded-xl border border-[#0284C7]/30 dark:border-[#00D9FF]/30 bg-slate-50 dark:bg-[#030712]/80 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-950 dark:text-white">
                <Sparkles className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" />
                <span>Upload certificate for AI evaluation</span>
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-[#94A3B8]">
                Accepted formats: PDF, PNG, JPEG, WebP, GIF (max 5 MB). Leave details blank for AI extraction, or provide overrides below.
              </p>
            </div>
            <label className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/[0.05] px-3.5 text-xs font-semibold text-slate-800 dark:text-white hover:border-[#0284C7]/60 dark:hover:border-[#00D9FF]/60 cursor-pointer">
              <Upload className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
              <span>{selectedFile ? 'Change file' : 'Choose certificate file'}</span>
              <input
                type="file"
                accept=".pdf,image/jpeg,image/png,image/webp,image/gif"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
          </div>

          {selectedFile && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#0284C7]/25 dark:border-[#00D9FF]/25 bg-[#0284C7]/8 dark:bg-[#00D9FF]/8 px-3 py-2 text-xs">
              <div className="flex items-center gap-2 truncate text-slate-800 dark:text-[#E2E8F0]">
                <FileText className="h-4 w-4 shrink-0 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
                <span className="truncate font-medium">{selectedFile.name}</span>
              </div>
              <span className="shrink-0 font-mono-num text-[11px] text-[#0284C7] dark:text-[#7DD3FC]">
                {(selectedFile.size / 1024).toFixed(0)} KB
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="certificate-dept-input"
                className="block text-[11px] font-medium text-slate-700 dark:text-[#CBD5E1]"
              >
                Your course / department
              </label>
              <input
                id="certificate-dept-input"
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Computer Science · Data Science"
                className="mt-1 block min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/[0.04] px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="certificate-url-input"
                className="block text-[11px] font-medium text-slate-700 dark:text-[#CBD5E1]"
              >
                Verification URL (recommended)
              </label>
              <input
                id="certificate-url-input"
                type="url"
                value={credentialUrl}
                onChange={(e) => setCredentialUrl(e.target.value)}
                placeholder="https://verify.example.com/..."
                className="mt-1 block min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/[0.04] px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="certificate-title-input"
                className="block text-[11px] font-medium text-slate-700 dark:text-[#CBD5E1]"
              >
                Course / event title (optional override)
              </label>
              <input
                id="certificate-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Auto-extracted if left blank"
                className="mt-1 block min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/[0.04] px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="certificate-issuer-input"
                className="block text-[11px] font-medium text-slate-700 dark:text-[#CBD5E1]"
              >
                Issuing organization (optional override)
              </label>
              <input
                id="certificate-issuer-input"
                type="text"
                value={issuer}
                onChange={(e) => setIssuer(e.target.value)}
                placeholder="Auto-extracted if left blank"
                className="mt-1 block min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/[0.04] px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="certificate-hours-input"
                className="block text-[11px] font-medium text-slate-700 dark:text-[#CBD5E1]"
              >
                Duration in hours (optional override)
              </label>
              <input
                id="certificate-hours-input"
                type="number"
                min={0.5}
                step={0.5}
                value={durationHours}
                onChange={(e) => setDurationHours(e.target.value)}
                placeholder="e.g. 16"
                className="mt-1 block min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/[0.04] px-3 py-2 font-mono-num text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="certificate-id-input"
                className="block text-[11px] font-medium text-slate-700 dark:text-[#CBD5E1]"
              >
                Certificate ID (optional override)
              </label>
              <input
                id="certificate-id-input"
                type="text"
                value={certificateId}
                onChange={(e) => setCertificateId(e.target.value)}
                placeholder="Auto-extracted if present"
                className="mt-1 block min-h-[40px] w-full rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/[0.04] px-3 py-2 font-mono-num text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none"
              />
            </div>
          </div>

          {submitting && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-[#0284C7] dark:text-[#7DD3FC]">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {evalPhase === 'uploading'
                    ? `Uploading certificate… ${uploadProgress}%`
                    : 'Evaluating certificate against credit rubric…'}
                </span>
                <span className="font-mono-num">{uploadProgress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#0284C7] to-[#00D9FF] transition-all duration-200"
                  style={{ width: `${evalPhase === 'evaluating' ? 100 : uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-300">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleUploadAndEvaluate()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0284C7] dark:bg-[#00D9FF] px-4 text-xs font-semibold text-white dark:text-[#030712] hover:bg-[#0369A1] dark:hover:bg-[#3CE3FF] disabled:opacity-60 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{submitting ? 'Evaluating…' : 'Upload & evaluate certificate'}</span>
            </button>
          </div>
        </div>
      )}

      {!formOpen && error && (
        <p role="alert" className="mt-3 text-xs font-medium text-rose-600 dark:text-rose-300">
          {error}
        </p>
      )}

      {certificates.length === 0 ? (
        <p className="mt-3 text-sm text-slate-600 dark:text-[#94A3B8]">
          {editable
            ? 'No certificates uploaded yet. Upload a PDF or image certificate to extract details and receive an AI-suggested credit evaluation.'
            : `${ownerName} has not uploaded any certificates yet.`}
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {certificates.map((cert) => {
            const isPdf =
              cert.mimeType === 'application/pdf' ||
              cert.fileUrl.toLowerCase().endsWith('.pdf');
            const ev = cert.evaluation;
            const isExpanded = Boolean(expandedEvalIds[cert.id]);
            const isEditing = editingCertId === cert.id;

            return (
              <article
                key={cert.id}
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#030712]/70"
              >
                <button
                  type="button"
                  onClick={() => setPreviewCert(cert)}
                  aria-label={`Preview ${cert.title}`}
                  className="group relative flex aspect-[16/9] w-full items-center justify-center overflow-hidden bg-slate-100 dark:bg-[#020617] text-left cursor-pointer"
                >
                  {isPdf ? (
                    <div className="flex flex-col items-center gap-2 text-[#0284C7] dark:text-[#7DD3FC]">
                      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#0284C7]/30 dark:border-[#00D9FF]/30 bg-[#0284C7]/10 dark:bg-[#00D9FF]/10">
                        <FileText className="h-6 w-6 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
                      </div>
                      <span className="rounded-md border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.04] px-2 py-0.5 font-mono-num text-[10px] uppercase tracking-[0.14em] text-slate-700 dark:text-[#E2E8F0]">
                        PDF Document
                      </span>
                    </div>
                  ) : (
                    <img
                      src={cert.fileUrl}
                      alt={cert.title}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  )}
                  <span className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-lg bg-slate-900/85 dark:bg-[#020612]/85 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                    <Eye className="h-3 w-3 text-[#38BDF8] dark:text-[#00D9FF]" aria-hidden="true" />
                    <span>Preview</span>
                  </span>
                </button>

                <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold text-slate-950 dark:text-white">
                        {cert.title}
                      </h3>
                      {ev && <StatusBadge evaluation={ev} />}
                    </div>

                    {(cert.issuer || cert.issuedDate) && (
                      <p className="mt-1 text-xs text-slate-500 dark:text-[#94A3B8]">
                        {[cert.issuer || 'Issuer not provided', cert.issuedDate]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}

                    {/* Suggested Credits & Confidence Banner */}
                    {ev && (
                      <div className="mt-3 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 p-3 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="text-[11px] text-slate-500 dark:text-[#94A3B8]">
                              Suggested credits (advisory only)
                            </span>
                            <p className="font-mono-num text-base font-bold text-[#0284C7] dark:text-[#00D9FF]">
                              {ev.status === 'Suggested' && ev.suggestedCredits !== null
                                ? `${ev.suggestedCredits} suggested ${
                                    ev.suggestedCredits === 1 ? 'credit' : 'credits'
                                  }`
                                : 'No credits suggested'}
                            </p>
                          </div>
                          <div className="text-right text-[11px]">
                            <span className="block text-slate-500 dark:text-[#94A3B8]">
                              Confidence:{' '}
                              <strong className="uppercase text-slate-800 dark:text-white">
                                {ev.confidence}
                              </strong>
                            </span>
                            <span className="inline-flex items-center gap-1 text-slate-600 dark:text-[#CBD5E1]">
                              <ShieldCheck className="h-3 w-3 text-[#0284C7] dark:text-[#7DD3FC]" />
                              {verificationLabel(ev)}
                            </span>
                          </div>
                        </div>

                        {ev.duplicateReason && (
                          <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-200">
                            {ev.duplicateReason}
                          </p>
                        )}

                        {/* Extracted Metadata Summary */}
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-slate-200 dark:border-white/8 pt-2 text-[11px]">
                          <div>
                            <dt className="text-slate-400 dark:text-[#64748B]">Learner</dt>
                            <dd className="truncate font-medium text-slate-800 dark:text-[#E2E8F0]">
                              {cert.learnerName || 'not provided'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-400 dark:text-[#64748B]">Duration</dt>
                            <dd className="truncate font-mono-num font-medium text-slate-800 dark:text-[#E2E8F0]">
                              {cert.durationHours ? `${cert.durationHours} hours` : 'not provided'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-400 dark:text-[#64748B]">Certificate ID</dt>
                            <dd className="truncate font-mono-num font-medium text-slate-800 dark:text-[#E2E8F0]">
                              {cert.certificateId || 'not provided'}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-400 dark:text-[#64748B]">Assessment</dt>
                            <dd className="truncate font-medium text-slate-800 dark:text-[#E2E8F0]">
                              {cert.assessmentType || 'not provided'}
                            </dd>
                          </div>
                        </dl>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedEvalIds((prev) => ({
                              ...prev,
                              [cert.id]: !prev[cert.id],
                            }))
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0284C7] dark:text-[#7DD3FC] hover:underline cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="h-3.5 w-3.5" />
                              <span>Hide criterion breakdown</span>
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3.5 w-3.5" />
                              <span>Show 5-criterion breakdown & evidence</span>
                            </>
                          )}
                        </button>

                        {isExpanded && (
                          <div className="space-y-2 border-t border-slate-200 dark:border-white/8 pt-2 text-[11px]">
                            {ev.criteriaBreakdown.map((c) => (
                              <div
                                key={c.criterion}
                                className="rounded-lg bg-slate-50 dark:bg-white/[0.03] p-2"
                              >
                                <div className="flex items-center justify-between gap-2 font-semibold">
                                  <span className="text-slate-800 dark:text-white">{c.label}</span>
                                  <span
                                    className={
                                      c.status === 'met'
                                        ? 'text-emerald-700 dark:text-emerald-300'
                                        : c.status === 'partial'
                                          ? 'text-amber-700 dark:text-amber-300'
                                          : 'text-rose-700 dark:text-rose-300'
                                    }
                                  >
                                    {c.status}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-slate-600 dark:text-[#94A3B8]">
                                  {c.reasoning}
                                </p>
                              </div>
                            ))}

                            {ev.missingEvidence.length > 0 && (
                              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-200">
                                <p className="font-semibold">Missing or needed evidence:</p>
                                <ul className="mt-1 list-disc pl-4 space-y-0.5">
                                  {ev.missingEvidence.map((item) => (
                                    <li key={item}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            <p className="text-[10px] text-slate-500 dark:text-[#64748B]">
                              {ev.aiNotice}
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Inline Correction & Re-Evaluate Form */}
                    {editable && isEditing && (
                      <div className="mt-3 rounded-xl border border-[#0284C7]/35 dark:border-[#00D9FF]/35 bg-white dark:bg-[#071022] p-3 text-xs space-y-2.5">
                        <p className="font-semibold text-slate-950 dark:text-white">
                          Correct extracted details or add verification link
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            value={editDraft.title}
                            onChange={(e) =>
                              setEditDraft((d) => ({ ...d, title: e.target.value }))
                            }
                            placeholder="Course or event title"
                            className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-2.5 text-xs text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={editDraft.issuer}
                            onChange={(e) =>
                              setEditDraft((d) => ({ ...d, issuer: e.target.value }))
                            }
                            placeholder="Issuer"
                            className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-2.5 text-xs text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={editDraft.learnerName}
                            onChange={(e) =>
                              setEditDraft((d) => ({ ...d, learnerName: e.target.value }))
                            }
                            placeholder="Learner name"
                            className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-2.5 text-xs text-slate-900 dark:text-white"
                          />
                          <input
                            type="number"
                            min={0.5}
                            step={0.5}
                            value={editDraft.durationHours}
                            onChange={(e) =>
                              setEditDraft((d) => ({ ...d, durationHours: e.target.value }))
                            }
                            placeholder="Duration (hours)"
                            className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-2.5 font-mono-num text-xs text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={editDraft.certificateId}
                            onChange={(e) =>
                              setEditDraft((d) => ({ ...d, certificateId: e.target.value }))
                            }
                            placeholder="Certificate ID"
                            className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-2.5 font-mono-num text-xs text-slate-900 dark:text-white"
                          />
                          <input
                            type="url"
                            value={editDraft.credentialUrl}
                            onChange={(e) =>
                              setEditDraft((d) => ({ ...d, credentialUrl: e.target.value }))
                            }
                            placeholder="Verification URL (https://...)"
                            className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-2.5 text-xs text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={editDraft.assessmentType}
                            onChange={(e) =>
                              setEditDraft((d) => ({ ...d, assessmentType: e.target.value }))
                            }
                            placeholder="Assessment (e.g. Exam, Project)"
                            className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-2.5 text-xs text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={editDraft.department}
                            onChange={(e) =>
                              setEditDraft((d) => ({ ...d, department: e.target.value }))
                            }
                            placeholder="Course / department"
                            className="min-h-[34px] rounded-lg border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-2.5 text-xs text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingCertId(null)}
                            className="min-h-[32px] rounded-lg border border-slate-300 dark:border-white/15 px-3 text-[11px] font-semibold text-slate-600 dark:text-[#CBD5E1] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={reEvaluatingId === cert.id}
                            onClick={() => void handleSaveCorrectionAndReEvaluate(cert)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#0284C7] dark:bg-[#00D9FF] px-3 text-[11px] font-semibold text-white dark:text-[#030712] disabled:opacity-60 cursor-pointer"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${reEvaluatingId === cert.id ? 'animate-spin' : ''}`}
                            />
                            <span>
                              {reEvaluatingId === cert.id ? 'Re-evaluating…' : 'Save & re-evaluate'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-white/8 pt-2.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-3 font-medium text-[#0284C7] dark:text-[#7DD3FC]">
                      <a
                        href={cert.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 hover:text-slate-950 dark:hover:text-white"
                      >
                        <span>Open file</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                      {cert.credentialUrl && !isNotProvided(cert.credentialUrl) && (
                        <a
                          href={cert.credentialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#0284C7] dark:text-[#00D9FF] hover:text-slate-950 dark:hover:text-white"
                        >
                          <span>Verify</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>

                    {editable && onUpdate && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            isEditing ? setEditingCertId(null) : openEditCorrection(cert)
                          }
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#0284C7] dark:text-[#7DD3FC] hover:bg-sky-100 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <Edit3 className="h-3 w-3" aria-hidden="true" />
                          <span>{isEditing ? 'Close edit' : 'Correct / Verify'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={removingId === cert.id}
                          onClick={() => handleRemove(cert.id)}
                          aria-label={`Remove ${cert.title}`}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 dark:text-rose-300 hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-200 disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          <span>{removingId === cert.id ? 'Removing…' : 'Remove'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {previewCert && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cert-preview-title"
        >
          <div
            className="fixed inset-0 bg-slate-900/60 dark:bg-[#02050D]/85 backdrop-blur-sm"
            onClick={() => setPreviewCert(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#071022] shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 px-5 py-3.5">
              <div className="min-w-0">
                <h3
                  id="cert-preview-title"
                  className="truncate font-display text-sm font-semibold text-slate-950 dark:text-white"
                >
                  {previewCert.title}
                </h3>
                {(previewCert.issuer || previewCert.issuedDate) && (
                  <p className="truncate text-[11px] text-slate-500 dark:text-[#94A3B8]">
                    {[previewCert.issuer, previewCert.issuedDate].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewCert.fileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-3 text-xs font-medium text-[#0284C7] dark:text-[#7DD3FC] hover:text-slate-950 dark:hover:text-white"
                >
                  <span>Open tab</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewCert(null)}
                  aria-label="Close certificate preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-white/10 hover:text-slate-950 dark:hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 dark:bg-[#030712] p-4 flex items-center justify-center">
              {previewCert.mimeType === 'application/pdf' ||
              previewCert.fileUrl.toLowerCase().endsWith('.pdf') ? (
                <iframe
                  src={previewCert.fileUrl}
                  title={previewCert.title}
                  className="h-[70vh] w-full rounded-xl border border-slate-200 dark:border-white/10 bg-white"
                />
              ) : (
                <img
                  src={previewCert.fileUrl}
                  alt={previewCert.title}
                  className="max-h-[72vh] w-auto rounded-xl object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
