import { useEffect, useState, type ReactNode } from 'react';
import {
  Bell,
  Compass,
  Crown,
  DoorOpen,
  ExternalLink,
  FileText,
  FolderKanban,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessagesSquare,
  Network,
  PlusCircle,
  Settings,
  Shield,
  Sparkles,
  User,
  UsersRound,
  Wallet,
  X,
} from 'lucide-react';
import type { PlanTierId } from '../services/paymentProvider';
import type { PeerUserProfile } from '../utils/phase2';
import { PeerGroupLogoMark } from './Navbar';
import { PeerAvatar } from './PeerAvatar';
import { ThemeToggle } from './ThemeToggle';

export type WorkspaceTab =
  | 'dashboard'
  | 'matching'
  | 'explore'
  | 'masterclasses'
  | 'private-sessions'
  | 'study-rooms'
  | 'host'
  | 'projects'
  | 'groups'
  | 'community'
  | 'messages'
  | 'meeting-notes'
  | 'earnings'
  | 'plans'
  | 'my-profile'
  | 'peer-profile'
  | 'admin';

export type NavigableWorkspaceTab = Exclude<WorkspaceTab, 'peer-profile'>;

interface AppWorkspaceProps {
  user: PeerUserProfile;
  userRole: 'peer' | 'admin';
  emailVerified: boolean;
  planTier: PlanTierId;
  activeTab: WorkspaceTab;
  unreadNotificationsCount: number;
  unreadMessagesCount: number;
  incomingConnectRequestsCount?: number;
  onSelectTab: (tab: NavigableWorkspaceTab) => void;
  onOpenNotifications: () => void;
  onOpenAccountSettings: () => void;
  onViewLanding: () => void;
  onLogout: () => void;
  children: ReactNode;
}

interface NavGroup {
  label: string;
  adminOnly?: boolean;
  items: Array<{
    id: NavigableWorkspaceTab;
    label: string;
    icon: typeof LayoutDashboard;
  }>;
}

const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: 'Learn & Host',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'matching', label: 'Matching peers', icon: Sparkles },
      { id: 'explore', label: 'Explore sessions', icon: Compass },
      { id: 'masterclasses', label: 'Masterclasses', icon: GraduationCap },
      { id: 'private-sessions', label: '1-on-1 sessions', icon: UsersRound },
      { id: 'study-rooms', label: 'Study rooms', icon: DoorOpen },
      { id: 'host', label: 'Host a session', icon: PlusCircle },
    ],
  },
  {
    label: 'Build & Community',
    items: [
      { id: 'projects', label: 'Projects', icon: FolderKanban },
      { id: 'groups', label: 'Groups', icon: Network },
      { id: 'messages', label: 'Messages', icon: Mail },
      { id: 'meeting-notes', label: 'Meeting notes', icon: FileText },
      { id: 'community', label: 'Community', icon: MessagesSquare },
      { id: 'earnings', label: 'Earnings', icon: Wallet },
      { id: 'plans', label: 'Premium plans', icon: Crown },
      { id: 'my-profile', label: 'Peer profile', icon: User },
    ],
  },
  {
    label: 'Trust & Safety',
    adminOnly: true,
    items: [{ id: 'admin', label: 'Admin', icon: Shield }],
  },
];

export function AppWorkspace({
  user,
  userRole,
  emailVerified,
  planTier,
  activeTab,
  unreadNotificationsCount,
  unreadMessagesCount,
  incomingConnectRequestsCount = 0,
  onSelectTab,
  onOpenNotifications,
  onOpenAccountSettings,
  onViewLanding,
  onLogout,
  children,
}: AppWorkspaceProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const visibleGroups = NAV_GROUPS.filter(
    (g) => !g.adminOnly || userRole === 'admin'
  );

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-[var(--pg-bg)] text-[var(--pg-text)] lg:flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-r border-slate-200 bg-white dark:border-white/10 dark:bg-[#050C1B] sticky top-0 h-screen">
        {/* Top Brand + Notifications */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-white/8 px-4 py-4">
          <button
            type="button"
            onClick={() => onSelectTab('dashboard')}
            className="flex items-center gap-2.5 px-1 text-left cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] dark:focus-visible:ring-[#00D9FF]"
          >
            <PeerGroupLogoMark className="h-7 w-7 shrink-0" />
            <span className="font-display text-lg font-bold tracking-tight text-slate-950 dark:text-white">
              PeerGroup
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label={`Open notifications (${unreadNotificationsCount} unread)`}
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition-colors hover:border-[#0284C7]/50 hover:text-slate-950 dark:border-white/10 dark:bg-white/[0.04] dark:text-[#CBD5E1] dark:hover:border-[#00D9FF]/40 dark:hover:text-white cursor-pointer"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {unreadNotificationsCount > 0 && (
              <span className="font-mono-num absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0284C7] text-white dark:bg-[#00D9FF] dark:text-[#030712] px-1 text-[10px] font-bold">
                {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
              </span>
            )}
          </button>
        </div>

        {/* Scrollable Primary Workspace Nav */}
        <nav
          aria-label="Workspace navigation"
          className="flex-1 overflow-y-auto px-3 py-3 space-y-3.5"
        >
          {visibleGroups.map((group) => (
            <div key={group.label}>
              <p className="px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-[#64748B]">
                {group.label}
              </p>
              <div className="mt-1 space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive =
                    activeTab === item.id ||
                    (activeTab === 'peer-profile' && item.id === 'explore');
                  const showDmBadge =
                    item.id === 'messages' && unreadMessagesCount > 0;
                  const showMatchReqBadge =
                    item.id === 'matching' && incomingConnectRequestsCount > 0;
                  const badgeCount = showDmBadge
                    ? unreadMessagesCount
                    : showMatchReqBadge
                    ? incomingConnectRequestsCount
                    : 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTab(item.id)}
                      aria-current={activeTab === item.id ? 'page' : undefined}
                      className={`flex min-h-[34px] w-full items-center justify-between gap-2 rounded-xl px-3 text-[13px] font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-sky-50 text-[#0369A1] border border-[#0284C7]/35 font-semibold dark:bg-[#00D9FF]/14 dark:text-white dark:border-[#00D9FF]/35'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950 border border-transparent dark:text-[#94A3B8] dark:hover:bg-white/[0.04] dark:hover:text-white'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            isActive
                              ? 'text-[#0284C7] dark:text-[#00D9FF]'
                              : 'text-slate-500 dark:text-[#64748B]'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {badgeCount > 0 && (
                        <span className="font-mono-num flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0284C7] text-white dark:bg-[#00D9FF] dark:text-[#030712] px-1 text-[10px] font-bold">
                          {badgeCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Footer Peer Summary + Theme + Actions */}
        <div className="space-y-2.5 border-t border-slate-200 dark:border-white/10 px-3 py-3.5">
          <ThemeToggle variant="segmented" />

          {!emailVerified && (
            <button
              type="button"
              onClick={onOpenAccountSettings}
              className="w-full rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-left text-[11px] font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/15 cursor-pointer"
            >
              Verify email address →
            </button>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSelectTab('my-profile')}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-slate-100 dark:hover:bg-white/[0.04] cursor-pointer"
            >
              <PeerAvatar src={user.photoUrl} name={user.name} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-slate-950 dark:text-white">
                  {user.name}
                </p>
                <p className="truncate text-[11px] text-[#0369A1] dark:text-[#7DD3FC]">
                  Peer · {planTier}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={onOpenAccountSettings}
              aria-label="Account and privacy settings"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:border-[#0284C7]/50 hover:text-slate-950 dark:border-white/10 dark:bg-white/[0.03] dark:text-[#94A3B8] dark:hover:border-[#00D9FF]/40 dark:hover:text-white cursor-pointer"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onViewLanding}
              className="flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-950 dark:border-white/8 dark:text-[#94A3B8] dark:hover:bg-white/[0.04] dark:hover:text-white cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Landing</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-rose-200 px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-500/15 dark:text-rose-300/90 dark:hover:bg-rose-500/10 dark:hover:text-rose-200 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Log out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white dark:border-white/10 dark:bg-[#050C1B] lg:hidden">
        <div className="flex h-16 items-center justify-between px-4">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onSelectTab('dashboard');
            }}
            className="flex items-center gap-2 cursor-pointer"
          >
            <PeerGroupLogoMark className="h-6 w-6 shrink-0" />
            <span className="font-display text-base font-bold text-slate-950 dark:text-white">
              PeerGroup
            </span>
          </button>

          <div className="flex items-center gap-2">
            <ThemeToggle variant="dropdown" compactLabel />
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenNotifications();
              }}
              aria-label={`Open notifications (${unreadNotificationsCount} unread)`}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-[#CBD5E1] cursor-pointer"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {unreadNotificationsCount > 0 && (
                <span className="font-mono-num absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0284C7] text-white dark:bg-[#00D9FF] dark:text-[#030712] px-1 text-[10px] font-bold">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={onOpenAccountSettings}
              aria-label="Account and privacy settings"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-[#CBD5E1] cursor-pointer"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Close workspace menu' : 'Open workspace menu'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-900 dark:border-white/10 dark:bg-white/[0.04] dark:text-white cursor-pointer"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="max-h-[calc(100vh-4rem)] overflow-y-auto border-t border-slate-200 bg-white px-4 py-4 shadow-2xl dark:border-white/10 dark:bg-[#050A14]">
            <nav aria-label="Mobile workspace navigation" className="space-y-4">
              {visibleGroups.map((group) => (
                <div key={group.label}>
                  <p className="px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-[#64748B]">
                    {group.label}
                  </p>
                  <div className="mt-1 space-y-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setMobileMenuOpen(false);
                            onSelectTab(item.id);
                          }}
                          className={`flex min-h-[42px] w-full items-center justify-between gap-3 rounded-xl px-3 text-sm font-medium cursor-pointer ${
                            isActive
                              ? 'bg-sky-50 text-[#0369A1] font-semibold dark:bg-[#00D9FF]/15 dark:text-white'
                              : 'text-slate-700 hover:bg-slate-100 dark:text-[#CBD5E1] dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            <Icon className="h-4 w-4 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
                            <span>{item.label}</span>
                          </span>
                          {item.id === 'messages' && unreadMessagesCount > 0 && (
                            <span className="font-mono-num rounded-full bg-[#0284C7] text-white dark:bg-[#00D9FF] dark:text-[#030712] px-1.5 text-[10px] font-bold">
                              {unreadMessagesCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            <div className="mt-4 space-y-2 border-t border-slate-200 pt-3 dark:border-white/10">
              <div className="px-1 pb-1">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-[#64748B]">
                  Appearance
                </p>
                <ThemeToggle variant="segmented" />
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onViewLanding();
                }}
                className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-sm text-slate-700 hover:bg-slate-100 hover:text-slate-950 dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span>Landing page</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onLogout();
                }}
                className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 text-sm text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/10 cursor-pointer"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>Log out</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 min-w-0 px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
