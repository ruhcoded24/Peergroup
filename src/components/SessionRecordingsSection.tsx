import { Clock, Download, Film, User } from 'lucide-react';
import type { SessionRecordingRecord } from '../utils/phase2';

interface SessionRecordingsSectionProps {
  recordings: SessionRecordingRecord[];
  title?: string;
  subtitle?: string;
  emptyText?: string;
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return 'WebM';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function SessionRecordingsSection({
  recordings,
  title = 'Session Recordings',
  subtitle = 'Replay past live study sessions hosted on PeerGroup.',
  emptyText,
}: SessionRecordingsSectionProps) {
  if (recordings.length === 0 && !emptyText) {
    return null;
  }

  return (
    <section
      aria-label={title}
      className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#050C1B] p-5 sm:p-6 space-y-4 shadow-sm dark:shadow-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
            <h3 className="font-display text-lg font-bold text-slate-950 dark:text-white">{title}</h3>
            <span className="rounded-full border border-sky-200 dark:border-[#00D9FF]/30 bg-sky-50 dark:bg-[#00D9FF]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0284C7] dark:text-[#7DD3FC]">
              {recordings.length}
            </span>
          </div>
          {subtitle && <p className="mt-1 text-xs text-slate-600 dark:text-[#94A3B8]">{subtitle}</p>}
        </div>
      </div>

      {recordings.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] p-5 text-center text-xs text-slate-600 dark:text-[#94A3B8]">
          {emptyText}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {recordings.map((rec) => (
            <article
              key={rec.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#071022] p-4"
            >
              <div className="space-y-2.5">
                <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-white/10 bg-black">
                  <video
                    controls
                    preload="metadata"
                    playsInline
                    src={rec.fileUrl}
                    className="pg-no-theme-transition aspect-video w-full object-contain"
                  />
                </div>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-block rounded-full border border-sky-200 dark:border-[#00D9FF]/25 bg-sky-50 dark:bg-[#00D9FF]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#0284C7] dark:text-[#7DD3FC]">
                      {rec.topic || 'Live Session'}
                    </span>
                    <h4 className="mt-1.5 truncate font-display text-sm font-bold text-slate-950 dark:text-white">
                      {rec.sessionTitle}
                    </h4>
                  </div>
                  <span className="shrink-0 text-[11px] text-slate-500 dark:text-[#64748B]">
                    {rec.createdAtLabel}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-white/10 pt-3 text-xs text-slate-600 dark:text-[#94A3B8]">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <User className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#7DD3FC]" aria-hidden="true" />
                    {rec.hostName}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono-num">
                    <Clock className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#7DD3FC]" aria-hidden="true" />
                    {formatDuration(rec.durationSeconds)}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-[#64748B]">
                    {formatSize(rec.sizeBytes)}
                  </span>
                </div>

                <a
                  href={rec.fileUrl}
                  download={`${rec.sessionTitle.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'session'}.webm`}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-white/[0.04] px-3 text-xs font-medium text-slate-700 dark:text-[#E2E8F0] transition-colors hover:border-[#0284C7] dark:hover:border-[#00D9FF]/50 hover:text-slate-950 dark:hover:text-white"
                >
                  <Download className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
                  Download
                </a>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
