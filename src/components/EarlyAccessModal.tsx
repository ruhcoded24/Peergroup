import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import {
  PARTICIPATION_OPTIONS,
  getModalContextCopy,
  getParticipationLabel,
  validateEarlyAccessEmail,
  type ModalTrigger,
  type ParticipationFocus,
} from '../utils/peergroup';

interface EarlyAccessModalProps {
  isOpen: boolean;
  trigger: ModalTrigger;
  onClose: () => void;
  onSubmitted: (payload: {
    email: string;
    focus: ParticipationFocus;
    trigger: ModalTrigger;
  }) => void;
}

export function EarlyAccessModal({
  isOpen,
  trigger,
  onClose,
  onSubmitted,
}: EarlyAccessModalProps) {
  const copy = getModalContextCopy(trigger);
  const [email, setEmail] = useState('');
  const [focus, setFocus] = useState<ParticipationFocus>(copy.defaultFocus);
  const [error, setError] = useState<string | null>(null);
  const [submittedEmail, setSubmittedEmail] = useState<string | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

  // Sync default participation focus & reset validation when modal opens with a new trigger
  useEffect(() => {
    if (!isOpen) return;
    setFocus(getModalContextCopy(trigger).defaultFocus);
    setError(null);
    setSubmittedEmail(null);
    const timer = window.setTimeout(() => {
      emailInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [isOpen, trigger]);

  // Escape key dismissal & background scroll lock
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const validation = validateEarlyAccessEmail(email);
    if (!validation.valid) {
      setError(validation.error ?? 'Please enter a valid email address.');
      return;
    }

    setError(null);
    setSubmittedEmail(validation.normalizedEmail);
    onSubmitted({
      email: validation.normalizedEmail,
      focus,
      trigger,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="early-access-modal-title"
      aria-describedby="early-access-modal-description"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/50 dark:bg-[#02050D]/80 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        aria-hidden="true"
        data-testid="modal-backdrop"
      />

      {/* Glassmorphism Modal Surface */}
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#071022]/92 p-6 sm:p-8 backdrop-blur-md shadow-[0_24px_70px_rgba(15,23,42,0.18)] dark:shadow-[0_32px_90px_rgba(0,0,0,0.75),0_0_48px_rgba(0,217,255,0.12)] max-h-[92vh] overflow-y-auto">
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Early Access modal"
          className="absolute top-4 right-4 inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 dark:text-[#94A3B8] transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/10 dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:focus-visible:ring-[#00D9FF] cursor-pointer"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>

        {/* Eyebrow */}
        <p className="font-mono-num text-xs font-medium tracking-wider text-[#0284C7] dark:text-[#00D9FF]">
          {copy.badge}
        </p>

        {submittedEmail ? (
          <div className="mt-5" data-testid="modal-confirmation">
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-sky-200 dark:border-[#00D9FF]/30 bg-sky-50 dark:bg-[#00D9FF]/15 text-[#0284C7] dark:text-[#00D9FF]">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2
              id="early-access-modal-title"
              className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-[#F8FAFC]"
            >
              Your Peer profile is reserved.
            </h2>
            <p
              id="early-access-modal-description"
              className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-[#CBD5E1]"
            >
              We saved <span className="font-semibold text-slate-950 dark:text-white">{submittedEmail}</span>{' '}
              with starting focus{' '}
              <span className="font-semibold text-[#0284C7] dark:text-[#7DD3FC]">
                {getParticipationLabel(focus)}
              </span>
              . You’ll be able to join sessions, share skills, and host rooms anytime from one unified Peer workspace.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-6 flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#0284C7] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0369A1] dark:bg-[#00D9FF] dark:text-[#030712] dark:hover:bg-[#3CE3FF] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:focus-visible:ring-white cursor-pointer"
            >
              Back to PeerGroup
            </button>
          </div>
        ) : (
          <>
            <h2
              id="early-access-modal-title"
              className="mt-3 pr-8 font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-[#F8FAFC]"
            >
              {copy.title}
            </h2>
            <p
              id="early-access-modal-description"
              className="mt-2.5 text-sm leading-relaxed text-slate-600 dark:text-[#94A3B8]"
            >
              {copy.subtitle}
            </p>

            <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
              {/* Email Input */}
              <div>
                <label
                  htmlFor="early-access-email"
                  className="block text-xs font-medium text-slate-700 dark:text-[#CBD5E1]"
                >
                  Email address
                </label>
                <input
                  ref={emailInputRef}
                  id="early-access-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="you@example.com"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'early-access-email-error' : undefined}
                  className="mt-2 block min-h-[44px] w-full rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-4 py-2.5 text-sm text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 dark:focus:ring-[#00D9FF]/30"
                />
                {error && (
                  <p
                    id="early-access-email-error"
                    role="alert"
                    className="mt-2 text-xs font-medium text-rose-600 dark:text-[#FDA4AF]"
                  >
                    {error}
                  </p>
                )}
              </div>

              {/* Flexible Peer Participation Selector */}
              <fieldset>
                <legend className="block text-xs font-medium text-slate-700 dark:text-[#CBD5E1]">
                  How do you want to participate?
                </legend>
                <div className="mt-2.5 flex flex-col gap-2">
                  {PARTICIPATION_OPTIONS.map((item) => {
                    const selected = focus === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setFocus(item.value)}
                        aria-pressed={selected}
                        className={`flex min-h-[54px] w-full items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:focus-visible:ring-[#00D9FF] cursor-pointer ${
                          selected
                            ? 'border-[#0284C7] bg-sky-50 text-slate-950 dark:border-[#00D9FF] dark:bg-[#00D9FF]/15 dark:text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:text-slate-950 dark:border-white/10 dark:bg-white/[0.03] dark:text-[#CBD5E1] dark:hover:border-white/25 dark:hover:text-white'
                        }`}
                      >
                        <div>
                          <span className="block text-sm font-semibold">{item.label}</span>
                          <span className="mt-0.5 block text-xs text-slate-500 dark:text-[#94A3B8]">
                            {item.description}
                          </span>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`h-4 w-4 shrink-0 rounded-full border transition-colors ${
                            selected
                              ? 'border-[#0284C7] bg-[#0284C7] dark:border-[#00D9FF] dark:bg-[#00D9FF] shadow-[0_0_10px_rgba(0,217,255,0.6)]'
                              : 'border-slate-300 dark:border-white/25 bg-transparent'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* Submit Button */}
              <button
                type="submit"
                className="flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#0284C7] px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#0369A1] dark:bg-[#00D9FF] dark:text-[#030712] dark:shadow-[0_0_24px_rgba(0,217,255,0.28)] dark:hover:bg-[#3CE3FF] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:focus-visible:ring-white cursor-pointer"
              >
                {copy.ctaLabel}
              </button>

              <p className="text-center text-xs leading-relaxed text-slate-500 dark:text-[#64748B]">
                Every account is a flexible Peer profile — switch between learning, sharing, and hosting anytime.
              </p>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
