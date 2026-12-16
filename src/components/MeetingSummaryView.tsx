import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileText,
  HelpCircle,
  ListChecks,
  Loader2,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Tag,
} from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { copyTextToClipboard } from '../utils/shareMeeting';
import type {
  LectureNotesPayload,
  MeetingSummaryRecord,
  TranscriptProcessingState,
} from '../server/transcription';

interface MeetingSummaryViewProps {
  initialRoomId?: string | null;
  liveProcessingState?: {
    roomId: string;
    title: string;
    status: TranscriptProcessingState;
    error?: string;
  } | null;
  onClearInitialRoom?: () => void;
  onBackToDashboard?: () => void;
}

function buildMarkdownDownload(summary: MeetingSummaryRecord): string {
  const notes = summary.lectureNotes;
  const lines: string[] = [
    `# ${notes?.meetingTitle || summary.title}`,
    '',
    `- **Host:** ${summary.hostName}`,
    summary.topic ? `- **Topic:** ${summary.topic}` : '',
    summary.endedAt ? `- **Date:** ${new Date(summary.endedAt).toLocaleString()}` : '',
    '',
  ].filter(Boolean);

  if (notes) {
    lines.push('## Short Summary', notes.shortSummary, '');
    if (notes.mainTopics.length > 0) {
      lines.push('## Main Topics', ...notes.mainTopics.map((t) => `- ${t}`), '');
    }
    if (notes.keyPoints.length > 0) {
      lines.push('## Key Points', ...notes.keyPoints.map((p) => `- ${p}`), '');
    }
    if (notes.importantTerms.length > 0) {
      lines.push(
        '## Important Terms',
        ...notes.importantTerms.map((item) =>
          item.definition ? `- **${item.term}:** ${item.definition}` : `- **${item.term}**`
        ),
        ''
      );
    }
    if (notes.questionsDiscussed.length > 0) {
      lines.push('## Questions Discussed', ...notes.questionsDiscussed.map((q) => `- ${q}`), '');
    }
    if (notes.actionItems.length > 0) {
      lines.push('## Action Items', ...notes.actionItems.map((a) => `- [ ] ${a}`), '');
    }
    if (notes.followUpTopics.length > 0) {
      lines.push('## Follow-Up Topics', ...notes.followUpTopics.map((f) => `- ${f}`), '');
    }
  }

  lines.push(
    '## Full Transcript',
    '',
    summary.fullTranscript ||
      summary.transcriptSegments
        .map((s) => `[${s.timestampLabel}] ${s.speakerName}: ${s.text}`)
        .join('\n') ||
      '_No spoken dialogue captured._'
  );

  return lines.join('\n');
}

function StatusPill({ status }: { status: TranscriptProcessingState }) {
  const config: Record<
    TranscriptProcessingState,
    { label: string; cls: string; spin?: boolean }
  > = {
    idle: {
      label: 'Idle',
      cls: 'border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-[#94A3B8]',
    },
    active: {
      label: 'Transcription active',
      cls: 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    },
    disabled: {
      label: 'Disabled',
      cls: 'border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-[#94A3B8]',
    },
    finalizing: {
      label: 'Finalizing transcript',
      cls: 'border-[#0284C7]/40 dark:border-[#00D9FF]/40 bg-sky-50 dark:bg-[#00D9FF]/12 text-[#0284C7] dark:text-[#7DD3FC]',
      spin: true,
    },
    generating_notes: {
      label: 'Generating notes',
      cls: 'border-[#0284C7]/40 dark:border-[#00D9FF]/40 bg-sky-50 dark:bg-[#00D9FF]/12 text-[#0284C7] dark:text-[#7DD3FC]',
      spin: true,
    },
    ready: {
      label: 'Notes ready',
      cls: 'border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    },
    failed: {
      label: 'Processing failed',
      cls: 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300',
    },
  };
  const info = config[status] || config.ready;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${info.cls}`}
    >
      {info.spin && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
      {status === 'ready' && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
      {status === 'failed' && <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
      <span>{info.label}</span>
    </span>
  );
}

export function MeetingSummaryView({
  initialRoomId,
  liveProcessingState,
  onClearInitialRoom,
  onBackToDashboard,
}: MeetingSummaryViewProps) {
  const [summaries, setSummaries] = useState<MeetingSummaryRecord[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(
    initialRoomId ?? liveProcessingState?.roomId ?? null
  );
  const [activeSummary, setActiveSummary] = useState<MeetingSummaryRecord | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareBanner, setShareBanner] = useState<string | null>(null);
  const [transcriptFilter, setTranscriptFilter] = useState('');

  useEffect(() => {
    if (initialRoomId) {
      setSelectedRoomId(initialRoomId);
    } else if (liveProcessingState?.roomId) {
      setSelectedRoomId(liveProcessingState.roomId);
    }
  }, [initialRoomId, liveProcessingState?.roomId]);

  const loadSummaries = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await apiRequest<{ summaries: MeetingSummaryRecord[] }>(
        '/api/meetings/summaries'
      );
      setSummaries(res.summaries);
      setSelectedRoomId((prev) => prev || res.summaries[0]?.roomId || null);
    } catch (err) {
      setAccessError((prev) =>
        prev ?? (err instanceof Error ? err.message : 'Unable to load meeting summaries.')
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadSummaryDetail = useCallback(async (roomId: string) => {
    setLoadingDetail(true);
    setAccessError(null);
    try {
      const res = await apiRequest<{ summary: MeetingSummaryRecord }>(
        `/api/meetings/${encodeURIComponent(roomId)}/summary`
      );
      setActiveSummary(res.summary);
      setSummaries((prev) => {
        const exists = prev.some((s) => s.roomId === res.summary.roomId);
        return exists
          ? prev.map((s) => (s.roomId === res.summary.roomId ? res.summary : s))
          : [res.summary, ...prev];
      });
    } catch (err) {
      setActiveSummary(null);
      setAccessError(
        err instanceof Error ? err.message : 'Unable to load this meeting summary.'
      );
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadSummaries();
  }, [loadSummaries]);

  useEffect(() => {
    if (!selectedRoomId) return;
    if (
      liveProcessingState &&
      liveProcessingState.roomId === selectedRoomId &&
      (liveProcessingState.status === 'finalizing' ||
        liveProcessingState.status === 'generating_notes')
    ) {
      return;
    }
    void loadSummaryDetail(selectedRoomId);
  }, [
    selectedRoomId,
    liveProcessingState?.status,
    liveProcessingState?.roomId,
    loadSummaryDetail,
  ]);

  const handleCopyTranscript = async () => {
    if (!activeSummary) return;
    const text =
      activeSummary.fullTranscript ||
      activeSummary.transcriptSegments
        .map((s) => `[${s.timestampLabel}] ${s.speakerName}: ${s.text}`)
        .join('\n');
    if (!text) return;
    await copyTextToClipboard(text);
    setCopiedTranscript(true);
    window.setTimeout(() => setCopiedTranscript(false), 2200);
  };

  const handleDownloadNotes = () => {
    if (!activeSummary) return;
    const markdown = buildMarkdownDownload(activeSummary);
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeSlug = activeSummary.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'meeting-notes';
    link.href = url;
    link.download = `${safeSlug}-lecture-notes.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleRetryNotes = async () => {
    if (!selectedRoomId || retrying) return;
    setRetrying(true);
    setShareBanner(null);
    try {
      const res = await apiRequest<{ ok: boolean; summary: MeetingSummaryRecord }>(
        `/api/meetings/${encodeURIComponent(selectedRoomId)}/summary/retry`,
        { method: 'POST' }
      );
      setActiveSummary(res.summary);
      setAccessError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Retry failed.';
      if (activeSummary) {
        setActiveSummary({ ...activeSummary, status: 'failed', errorMessage: msg });
      }
      setAccessError(msg);
    } finally {
      setRetrying(false);
    }
  };

  const handleShareNotes = async () => {
    if (!selectedRoomId || sharing) return;
    setSharing(true);
    setShareBanner(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        sharedCount: number;
        summary: MeetingSummaryRecord;
      }>(`/api/meetings/${encodeURIComponent(selectedRoomId)}/summary/share`, {
        method: 'POST',
      });
      setActiveSummary(res.summary);
      setShareBanner(
        res.sharedCount > 0
          ? `Shared lecture notes & transcript with ${res.sharedCount} meeting ${
              res.sharedCount === 1 ? 'participant' : 'participants'
            }.`
          : 'Notes saved and ready for participants in this meeting.'
      );
    } catch (err) {
      setShareBanner(
        err instanceof Error ? err.message : 'Could not share notes right now.'
      );
    } finally {
      setSharing(false);
    }
  };

  const effectiveStatus: TranscriptProcessingState =
    liveProcessingState && liveProcessingState.roomId === selectedRoomId
      ? liveProcessingState.status
      : activeSummary?.status ?? 'idle';

  const notes: LectureNotesPayload | null = activeSummary?.lectureNotes ?? null;

  const filteredSegments = useMemo(() => {
    if (!activeSummary) return [];
    const q = transcriptFilter.trim().toLowerCase();
    if (!q) return activeSummary.transcriptSegments;
    return activeSummary.transcriptSegments.filter(
      (s) =>
        s.speakerName.toLowerCase().includes(q) ||
        s.text.toLowerCase().includes(q)
    );
  }, [activeSummary, transcriptFilter]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          {onBackToDashboard && (
            <button
              type="button"
              onClick={() => {
                onClearInitialRoom?.();
                onBackToDashboard();
              }}
              className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#0284C7] dark:text-[#7DD3FC] hover:underline cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to workspace</span>
            </button>
          )}
          <p className="font-mono-num text-[11px] uppercase tracking-[0.18em] text-[#0284C7] dark:text-[#7DD3FC]">
            AI Lecture Notes & Transcripts
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-950 dark:text-white sm:text-3xl">
            Meeting summary
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-[#94A3B8]">
            Structured study notes and verbatim transcripts generated from live meeting captions — zero meeting audio stored.
          </p>
        </div>

        {selectedRoomId && effectiveStatus !== 'idle' && (
          <StatusPill status={effectiveStatus} />
        )}
      </div>

      {/* Live Finalization / AI Generation Progress Card */}
      {liveProcessingState &&
        liveProcessingState.roomId === selectedRoomId &&
        (liveProcessingState.status === 'finalizing' ||
          liveProcessingState.status === 'generating_notes') && (
          <div className="rounded-2xl border border-[#0284C7]/35 dark:border-[#00D9FF]/35 bg-sky-50/90 dark:bg-[#071022]/90 p-6 shadow-sm">
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 animate-spin text-[#0284C7] dark:text-[#00D9FF]" />
              <div>
                <h2 className="font-display text-base font-semibold text-slate-950 dark:text-white">
                  {liveProcessingState.status === 'finalizing'
                    ? 'Finalizing transcript…'
                    : 'Generating structured lecture notes…'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-[#94A3B8]">
                  Audio streaming has stopped for “{liveProcessingState.title}”. Extracting topics, key points, terms, questions, and action items.
                </p>
              </div>
            </div>
          </div>
        )}

      {/* Meeting Selector Strip */}
      {summaries.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {summaries.map((item) => {
            const selected = item.roomId === selectedRoomId;
            return (
              <button
                key={item.roomId}
                type="button"
                onClick={() => setSelectedRoomId(item.roomId)}
                className={`inline-flex min-h-[36px] items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                  selected
                    ? 'border-[#0284C7] dark:border-[#00D9FF] bg-[#0284C7] dark:bg-[#00D9FF] text-white dark:text-[#030712]'
                    : 'border-slate-200 dark:border-white/12 bg-white dark:bg-[#071022]/85 text-slate-700 dark:text-[#CBD5E1] hover:border-[#0284C7]/50 dark:hover:border-[#00D9FF]/50'
                }`}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="max-w-[200px] truncate">{item.title}</span>
              </button>
            );
          })}
        </div>
      )}

      {shareBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/12 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-100"
        >
          <span>{shareBanner}</span>
          <button
            type="button"
            onClick={() => setShareBanner(null)}
            className="font-semibold hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {(accessError || effectiveStatus === 'failed') && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                {effectiveStatus === 'failed'
                  ? 'Processing failed'
                  : 'Unable to load meeting summary'}
              </p>
              <p className="mt-0.5">
                {activeSummary?.errorMessage ||
                  liveProcessingState?.error ||
                  accessError}
              </p>
            </div>
          </div>
          {selectedRoomId && !accessError?.includes('Only meeting participants') && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetryNotes()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 dark:bg-rose-500 px-4 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
              <span>{retrying ? 'Retrying…' : 'Retry AI notes'}</span>
            </button>
          )}
        </div>
      )}

      {(loadingList || loadingDetail) &&
        !activeSummary &&
        !(
          liveProcessingState &&
          liveProcessingState.roomId === selectedRoomId &&
          (liveProcessingState.status === 'finalizing' ||
            liveProcessingState.status === 'generating_notes')
        ) && (
          <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 p-8 text-center shadow-sm dark:shadow-none">
            <Loader2 className="mx-auto h-6 w-6 animate-spin text-[#0284C7] dark:text-[#00D9FF]" />
            <p className="mt-3 text-xs font-medium text-slate-600 dark:text-[#94A3B8]">
              Loading saved meeting transcripts and lecture notes…
            </p>
          </div>
        )}

      {!loadingList &&
        !loadingDetail &&
        !activeSummary &&
        !accessError &&
        !(
          liveProcessingState &&
          liveProcessingState.roomId === selectedRoomId &&
          (liveProcessingState.status === 'finalizing' ||
            liveProcessingState.status === 'generating_notes')
        ) && (
        <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 p-8 text-center shadow-sm dark:shadow-none">
          <Sparkles className="mx-auto h-7 w-7 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
          <h2 className="mt-3 font-display text-base font-semibold text-slate-950 dark:text-white">
            No meeting summaries yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-600 dark:text-[#94A3B8]">
            Join a live room and click “Start transcription”. When the host ends the session, your full transcript and AI lecture notes will appear here.
          </p>
        </div>
      )}

      {activeSummary && (
        <>
          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 p-4 shadow-sm dark:shadow-none">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-950 dark:text-white">
                {notes?.meetingTitle || activeSummary.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                Hosted by {activeSummary.hostName}
                {activeSummary.topic ? ` · ${activeSummary.topic}` : ''}
                {activeSummary.endedAt
                  ? ` · ${new Date(activeSummary.endedAt).toLocaleString()}`
                  : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyTranscript()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-3.5 text-xs font-semibold text-slate-800 dark:text-white hover:border-[#0284C7] dark:hover:border-[#00D9FF]/60 cursor-pointer"
              >
                {copiedTranscript ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300" />
                ) : (
                  <ClipboardCopy className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" />
                )}
                <span>{copiedTranscript ? 'Copied!' : 'Copy transcript'}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadNotes}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] px-3.5 text-xs font-semibold text-slate-800 dark:text-white hover:border-[#0284C7] dark:hover:border-[#00D9FF]/60 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" />
                <span>Download notes</span>
              </button>

              <button
                type="button"
                disabled={sharing}
                onClick={() => void handleShareNotes()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0284C7] dark:bg-[#00D9FF] px-4 text-xs font-semibold text-white dark:text-[#030712] hover:bg-[#0369A1] dark:hover:bg-[#3CE3FF] disabled:opacity-60 cursor-pointer"
              >
                <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{sharing ? 'Sharing…' : 'Share notes with participants'}</span>
              </button>
            </div>
          </div>

          {/* 2-Column Layout: AI Structured Lecture Notes + Full Transcript */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* AI Lecture Notes */}
            <section className="space-y-4 lg:col-span-7">
              <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 p-6 shadow-sm dark:shadow-none space-y-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-950 dark:text-white">
                    <Sparkles className="h-4 w-4 text-[#0284C7] dark:text-[#00D9FF]" />
                    <span>AI-generated lecture notes</span>
                  </h3>
                  {activeSummary.aiModel && (
                    <span className="font-mono-num text-[11px] text-slate-500 dark:text-[#64748B]">
                      {activeSummary.aiModel}
                    </span>
                  )}
                </div>

                {!notes ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-white/15 p-5 text-xs text-slate-600 dark:text-[#94A3B8]">
                    {effectiveStatus === 'failed'
                      ? 'Lecture notes generation failed. Click “Retry AI notes” above to regenerate from the saved transcript.'
                      : 'Lecture notes are not ready yet.'}
                  </div>
                ) : (
                  <div className="space-y-5 text-xs">
                    <div>
                      <p className="font-mono-num text-[10px] uppercase tracking-[0.16em] text-[#0284C7] dark:text-[#7DD3FC]">
                        Short summary
                      </p>
                      <p className="mt-1.5 text-sm leading-relaxed text-slate-700 dark:text-[#E2E8F0]">
                        {notes.shortSummary}
                      </p>
                    </div>

                    {notes.mainTopics.length > 0 && (
                      <div>
                        <p className="flex items-center gap-1.5 font-semibold text-slate-950 dark:text-white">
                          <Tag className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" />
                          <span>Main topics</span>
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {notes.mainTopics.map((topic) => (
                            <span
                              key={topic}
                              className="rounded-lg border border-[#0284C7]/25 dark:border-[#00D9FF]/30 bg-sky-50 dark:bg-[#00D9FF]/10 px-2.5 py-1 font-medium text-[#0369A1] dark:text-[#7DD3FC]"
                            >
                              {topic}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {notes.keyPoints.length > 0 && (
                      <div>
                        <p className="flex items-center gap-1.5 font-semibold text-slate-950 dark:text-white">
                          <BookOpen className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" />
                          <span>Key points</span>
                        </p>
                        <ul className="mt-2 space-y-1.5 text-slate-700 dark:text-[#CBD5E1] list-disc pl-4">
                          {notes.keyPoints.map((pt) => (
                            <li key={pt}>{pt}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {notes.importantTerms.length > 0 && (
                      <div>
                        <p className="font-semibold text-slate-950 dark:text-white">
                          Important terms
                        </p>
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {notes.importantTerms.map((item) => (
                            <div
                              key={item.term}
                              className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#030712]/65 p-3"
                            >
                              <p className="font-semibold text-[#0284C7] dark:text-[#7DD3FC]">
                                {item.term}
                              </p>
                              {item.definition && (
                                <p className="mt-1 text-slate-600 dark:text-[#94A3B8]">
                                  {item.definition}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {notes.questionsDiscussed.length > 0 && (
                      <div>
                        <p className="flex items-center gap-1.5 font-semibold text-slate-950 dark:text-white">
                          <HelpCircle className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" />
                          <span>Questions discussed</span>
                        </p>
                        <ul className="mt-2 space-y-1.5 text-slate-700 dark:text-[#CBD5E1] list-disc pl-4">
                          {notes.questionsDiscussed.map((q) => (
                            <li key={q}>{q}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {notes.actionItems.length > 0 && (
                      <div>
                        <p className="flex items-center gap-1.5 font-semibold text-slate-950 dark:text-white">
                          <ListChecks className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300" />
                          <span>Action items</span>
                        </p>
                        <ul className="mt-2 space-y-1.5 text-slate-700 dark:text-[#CBD5E1]">
                          {notes.actionItems.map((act) => (
                            <li key={act} className="flex items-start gap-2">
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
                              <span>{act}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {notes.followUpTopics.length > 0 && (
                      <div>
                        <p className="font-semibold text-slate-950 dark:text-white">
                          Follow-up topics
                        </p>
                        <ul className="mt-2 space-y-1 text-slate-600 dark:text-[#94A3B8] list-disc pl-4">
                          {notes.followUpTopics.map((f) => (
                            <li key={f}>{f}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Full Verbatim Transcript */}
            <section className="lg:col-span-5">
              <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#071022]/85 p-6 shadow-sm dark:shadow-none flex flex-col max-h-[760px]">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-bold text-slate-950 dark:text-white">
                    Full transcript ({activeSummary.transcriptSegments.length})
                  </h3>
                </div>

                <div className="relative mt-3">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-[#64748B]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={transcriptFilter}
                    onChange={(e) => setTranscriptFilter(e.target.value)}
                    placeholder="Filter by speaker or keyword…"
                    aria-label="Filter transcript"
                    className="min-h-[38px] w-full rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50 dark:bg-white/[0.04] pl-9 pr-3 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:border-[#0284C7] dark:focus:border-[#00D9FF] focus:outline-none"
                  />
                </div>

                <div className="mt-4 flex-1 space-y-2.5 overflow-y-auto pr-1">
                  {filteredSegments.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                      {activeSummary.transcriptSegments.length === 0
                        ? 'No spoken lines were recorded in this transcript.'
                        : 'No transcript lines match your search filter.'}
                    </p>
                  ) : (
                    filteredSegments.map((seg) => (
                      <div
                        key={seg.id}
                        className="rounded-xl border border-slate-200 dark:border-white/8 bg-slate-50 dark:bg-[#030712]/65 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0284C7] dark:text-[#7DD3FC]">
                            {seg.speakerName}
                          </span>
                          <span className="font-mono-num text-[11px] text-slate-400 dark:text-[#64748B]">
                            {seg.timestampLabel}
                          </span>
                        </div>
                        <p className="mt-1 leading-relaxed text-slate-800 dark:text-[#E2E8F0]">
                          {seg.text}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
