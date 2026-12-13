import { ArrowUpRight, Bell, CheckCheck, Settings, X } from 'lucide-react';
import type { RichNotification } from '../utils/phase3';

interface NotificationsDrawerProps {
  isOpen: boolean;
  notifications: readonly RichNotification[];
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onOpenNotification?: (notification: RichNotification) => void;
  onOpenPreferences?: () => void;
}

const CATEGORY_LABEL: Record<RichNotification['category'], string> = {
  'session-booking': 'Session booking',
  'masterclass-booking': 'Masterclass booking',
  'payment-confirmation': 'Payment confirmation',
  'session-reminder': 'Session reminder',
  'new-message': 'New message',
  'join-request': 'Join request',
  'host-approval': 'Host approval',
  'new-follower': 'New follower',
  'discussion-reply': 'Discussion reply',
  'session-cancellation': 'Session cancellation',
  'refund-update': 'Refund update',
  'new-match': 'New peer match',
  'project-comment': 'Project feedback',
  'group-activity': 'Group activity',
};

export function NotificationsDrawer({
  isOpen,
  notifications,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onOpenNotification,
  onOpenPreferences,
}: NotificationsDrawerProps) {
  if (!isOpen) return null;
  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notifications-drawer-title"
    >
      <div
        className="fixed inset-0 bg-[#02050D]/75"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-white/12 bg-[#050C1B] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Bell className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
            <h2
              id="notifications-drawer-title"
              className="font-display text-base font-bold text-white"
            >
              Notifications
            </h2>
            {unreadCount > 0 && (
              <span className="font-mono-num text-xs font-semibold text-[#00D9FF]">
                ({unreadCount} unread)
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {onOpenPreferences && (
              <button
                type="button"
                onClick={onOpenPreferences}
                aria-label="Notification preferences"
                title="Notification preferences"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 text-[#94A3B8] hover:border-[#00D9FF]/40 hover:text-white cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllRead}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#7DD3FC] hover:text-white cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mark all read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {notifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Bell className="h-8 w-8 text-[#00D9FF]/40" aria-hidden="true" />
              <p className="mt-3 text-sm font-medium text-white">You’re all caught up</p>
              <p className="mt-1 max-w-xs text-xs text-[#94A3B8]">
                New direct messages, replies, mentions, session invitations, and connection requests will appear here.
              </p>
            </div>
          ) : (
            notifications.map((n) => {
              const hasTarget = Boolean(
                onOpenNotification &&
                  (n.conversationId ||
                    n.category === 'new-message' ||
                    n.category === 'discussion-reply' ||
                    n.category === 'join-request' ||
                    n.category === 'session-booking')
              );
              return (
                <div
                  key={n.id}
                  className={`rounded-xl border p-3.5 text-xs transition-colors ${
                    n.read
                      ? 'border-white/8 bg-[#030712]/50 text-[#94A3B8]'
                      : 'border-[#00D9FF]/35 bg-[#071630] text-[#E2E8F0]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#7DD3FC]">
                      {!n.read && (
                        <span
                          aria-label="Unread notification"
                          className="h-2 w-2 rounded-full bg-[#00D9FF]"
                        />
                      )}
                      {CATEGORY_LABEL[n.category]}
                    </span>
                    <span className="font-mono-num text-[11px] text-[#64748B]">
                      {n.timestamp}
                    </span>
                  </div>
                  <p className="mt-1 font-semibold text-white">{n.title}</p>
                  <p className="mt-0.5 leading-relaxed">{n.preview || n.text}</p>
                  <div className="mt-2.5 flex items-center gap-3">
                    {hasTarget && (
                      <button
                        type="button"
                        onClick={() => onOpenNotification!(n)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#00D9FF] hover:underline cursor-pointer"
                      >
                        <span>
                          {n.conversationId || n.category === 'new-message'
                            ? 'Open conversation'
                            : 'View'}
                        </span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                    {!n.read && (
                      <button
                        type="button"
                        onClick={() => onMarkRead(n.id)}
                        className="text-[11px] font-medium text-[#94A3B8] hover:text-white cursor-pointer"
                      >
                        Mark as read
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
