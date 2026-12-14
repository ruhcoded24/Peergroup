import { useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from 'lucide-react';
import type { ReportTargetType } from '../utils/phase3';

export type ModerationActionKind =
  | 'report-user'
  | 'report-post'
  | 'report-session'
  | 'report-project'
  | 'report-group'
  | 'block-user'
  | 'mute-user';

export interface ModerationRequest {
  action: ModerationActionKind;
  targetId: string;
  targetLabel: string;
  targetType: ReportTargetType;
}

interface ModerationDialogProps {
  request: ModerationRequest | null;
  onClose: () => void;
  onConfirm: (payload: {
    request: ModerationRequest;
    reason: string;
    details: string;
  }) => void;
}

const REPORT_REASONS = [
  'Harassment or disrespectful conduct',
  'Spam or off-topic promotion',
  'Misleading session description',
  'Inappropriate content',
  'Safety concern',
] as const;

export function ModerationDialog({
  request,
  onClose,
  onConfirm,
}: ModerationDialogProps) {
  const [reason, setReason] = useState<string>(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [submitted, setSubmitted] = useState(false);

  if (!request) return null;

  const isReport = request.action.startsWith('report-');
  const titleMap: Record<ModerationActionKind, string> = {
    'report-user': `Report peer: ${request.targetLabel}`,
    'report-post': `Report post: ${request.targetLabel}`,
    'report-session': `Report session: ${request.targetLabel}`,
    'report-project': `Report project: ${request.targetLabel}`,
    'report-group': `Report group: ${request.targetLabel}`,
    'block-user': `Block ${request.targetLabel}?`,
    'mute-user': `Mute ${request.targetLabel}?`,
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onConfirm({
      request,
      reason: isReport ? reason : request.action,
      details: details.trim(),
    });
    setSubmitted(true);
  };

  const handleDone = () => {
    setSubmitted(false);
    setDetails('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="moderation-dialog-title"
    >
      <div
        className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm dark:bg-[#02050D]/80"
        onClick={handleDone}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/15 dark:bg-[#071022]">
        <button
          type="button"
          onClick={handleDone}
          aria-label="Close safety dialog"
          className="absolute top-4 right-4 text-slate-500 hover:text-slate-950 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>

        {submitted ? (
          <div className="space-y-4">
            <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2
              id="moderation-dialog-title"
              className="font-display text-lg font-bold text-slate-950 dark:text-white"
            >
              {isReport ? 'Report submitted for review' : 'Safety preference updated'}
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-[#CBD5E1]">
              {isReport
                ? 'Thank you for helping keep PeerGroup welcoming. Your report is queued in the Admin moderation queue with status: Pending review.'
                : request.action === 'block-user'
                ? `${request.targetLabel} has been blocked. Their posts and direct invites are now hidden.`
                : `${request.targetLabel} has been muted in your community feed.`}
            </p>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={handleDone}
                className="min-h-[40px] rounded-xl bg-[#0284C7] px-5 text-xs font-semibold text-white hover:bg-[#0369A1] dark:bg-[#00D9FF] dark:text-[#030712] cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
              {isReport ? (
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Safety & moderation</span>
            </div>

            <h2
              id="moderation-dialog-title"
              className="pr-8 font-display text-lg font-bold text-slate-950 dark:text-white"
            >
              {titleMap[request.action]}
            </h2>

            {isReport ? (
              <>
                <div>
                  <label htmlFor="mod-reason" className="block text-xs text-slate-700 dark:text-[#CBD5E1]">
                    Reason
                  </label>
                  <select
                    id="mod-reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="mt-1.5 block min-h-[42px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs text-slate-950 dark:border-white/15 dark:bg-[#030712] dark:text-white"
                  >
                    {REPORT_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="mod-details" className="block text-xs text-slate-700 dark:text-[#CBD5E1]">
                    Additional context (optional)
                  </label>
                  <textarea
                    id="mod-details"
                    rows={3}
                    value={details}
                    onChange={(e) => setDetails(e.target.value)}
                    placeholder="Share anything that helps moderators review quickly…"
                    className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-950 focus:border-[#0284C7] focus:outline-none dark:border-white/15 dark:bg-white/[0.04] dark:text-white dark:focus:border-[#00D9FF]"
                  />
                </div>
              </>
            ) : (
              <p className="text-xs leading-relaxed text-slate-600 dark:text-[#CBD5E1]">
                {request.action === 'block-user'
                  ? `Blocking ${request.targetLabel} hides their community posts and prevents direct bookings or messages. You can manage blocked peers anytime.`
                  : `Muting ${request.targetLabel} hides their posts from your community feed without notifying them.`}
              </p>
            )}

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleDone}
                className="min-h-[40px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-[#CBD5E1] dark:hover:bg-white/[0.06] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-rose-500 px-5 text-xs font-semibold text-white hover:bg-rose-400 cursor-pointer"
              >
                {isReport
                  ? 'Submit report'
                  : request.action === 'block-user'
                  ? 'Confirm block'
                  : 'Confirm mute'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
