import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  ExternalLink,
  Flag,
  Globe,
  Loader2,
  Lock,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Send,
  Shield,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import type { PeerSession, PeerUserProfile } from '../utils/phase2';
import {
  filterGroups,
  GROUP_CATEGORIES,
  validateGroupForm,
  type CommunityGroup,
  type GroupCategory,
  type GroupFormInput,
} from '../utils/matching';
import { PeerAvatar } from './PeerAvatar';

interface GroupsViewProps {
  currentUser: PeerUserProfile;
  userRole: 'peer' | 'admin';
  groups: readonly CommunityGroup[];
  sessions: readonly PeerSession[];
  initialCreateOpen?: boolean;
  onCreateGroup: (payload: {
    name: string;
    category: GroupCategory;
    description: string;
    accessType: 'Public' | 'Private';
    locationOrCollege: string;
  }) => Promise<void>;
  onJoinGroup: (groupId: string) => Promise<void>;
  onLeaveGroup: (groupId: string) => Promise<void>;
  onModerateRequest: (
    groupId: string,
    userId: string,
    decision: 'approve' | 'decline'
  ) => Promise<void>;
  onRemoveMember: (groupId: string, userId: string) => Promise<void>;
  onCreateGroupPost: (groupId: string, body: string, pinned?: boolean) => Promise<void>;
  onAddPinnedResource: (groupId: string, title: string, url: string) => Promise<void>;
  onSendGroupChat: (groupId: string, body: string) => Promise<void>;
  onJoinSession: (session: PeerSession) => void;
  onSelectPeer: (peerId: string) => void;
  onReportGroup: (group: CommunityGroup) => void;
}

export function GroupsView({
  currentUser,
  userRole,
  groups,
  sessions,
  initialCreateOpen = false,
  onCreateGroup,
  onJoinGroup,
  onLeaveGroup,
  onModerateRequest,
  onRemoveMember,
  onCreateGroupPost,
  onAddPinnedResource,
  onSendGroupChat,
  onJoinSession,
  onSelectPeer,
  onReportGroup,
}: GroupsViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | GroupCategory>('all');
  const [accessFilter, setAccessFilter] = useState<'all' | 'Public' | 'Private'>('all');
  const [query, setQuery] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [groupSubTab, setGroupSubTab] = useState<
    'feed' | 'chat' | 'resources' | 'sessions' | 'members'
  >('feed');
  const [createOpen, setCreateOpen] = useState(initialCreateOpen);

  // Create group form
  const [form, setForm] = useState<GroupFormInput>({
    name: '',
    category: 'Skills',
    description: '',
    accessType: 'Public',
    locationOrCollege: '',
  });
  const [formErrors, setFormErrors] = useState<
    Partial<Record<keyof GroupFormInput, string>>
  >({});
  const [creating, setCreating] = useState(false);

  // Group detail interactive states
  const [postDraft, setPostDraft] = useState('');
  const [pinPost, setPinPost] = useState(false);
  const [chatDraft, setChatDraft] = useState('');
  const [resTitle, setResTitle] = useState('');
  const [resUrl, setResUrl] = useState('');
  const [resError, setResError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const visibleGroups = useMemo(
    () => filterGroups(groups, categoryFilter, accessFilter, query),
    [groups, categoryFilter, accessFilter, query]
  );

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? null,
    [groups, selectedGroupId]
  );

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const check = validateGroupForm(form);
    if (!check.valid) {
      setFormErrors(check.errors);
      return;
    }
    setFormErrors({});
    setCreating(true);
    try {
      await onCreateGroup({
        name: form.name.trim(),
        category: form.category,
        description: form.description.trim(),
        accessType: form.accessType,
        locationOrCollege: form.locationOrCollege.trim() || 'Online · Global',
      });
      setForm({
        name: '',
        category: 'Skills',
        description: '',
        accessType: 'Public',
        locationOrCollege: '',
      });
      setCreateOpen(false);
    } finally {
      setCreating(false);
    }
  };

  // DETAIL VIEW FOR SELECTED GROUP
  if (activeGroup) {
    const isMember = activeGroup.members.some((m) => m.userId === currentUser.id);
    const isPending = activeGroup.pendingRequests.some(
      (m) => m.userId === currentUser.id
    );
    const canModerate =
      activeGroup.creatorPeerId === currentUser.id || userRole === 'admin';
    const relatedSessions = sessions.filter((s) => {
      const hay = `${activeGroup.name} ${activeGroup.description} ${activeGroup.category}`.toLowerCase();
      return (
        hay.includes(s.topic.toLowerCase()) ||
        s.hostPeerId === activeGroup.creatorPeerId
      );
    });

    const handlePostSubmit = async (e: FormEvent) => {
      e.preventDefault();
      if (!postDraft.trim()) return;
      setBusyAction(true);
      try {
        await onCreateGroupPost(activeGroup.id, postDraft.trim(), pinPost);
        setPostDraft('');
        setPinPost(false);
      } finally {
        setBusyAction(false);
      }
    };

    const handleChatSubmit = async (e: FormEvent) => {
      e.preventDefault();
      if (!chatDraft.trim()) return;
      setBusyAction(true);
      try {
        await onSendGroupChat(activeGroup.id, chatDraft.trim());
        setChatDraft('');
      } finally {
        setBusyAction(false);
      }
    };

    const handleResourceSubmit = async (e: FormEvent) => {
      e.preventDefault();
      setResError(null);
      if (resTitle.trim().length < 3 || !/^https?:\/\//i.test(resUrl.trim())) {
        setResError('Enter a resource title and valid https:// URL.');
        return;
      }
      setBusyAction(true);
      try {
        await onAddPinnedResource(activeGroup.id, resTitle.trim(), resUrl.trim());
        setResTitle('');
        setResUrl('');
      } catch (err) {
        setResError(err instanceof Error ? err.message : 'Could not pin resource.');
      } finally {
        setBusyAction(false);
      }
    };

    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setSelectedGroupId(null)}
          className="inline-flex min-h-[38px] items-center gap-2 text-xs font-semibold text-[#7DD3FC] hover:text-white cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to all community groups</span>
        </button>

        {/* Group Banner Header */}
        <section className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#08152D] via-[#071022] to-[#050C1B] p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="space-y-2">
              <p className="font-mono-num text-[11px] uppercase tracking-[0.16em] text-[#7DD3FC]">
                {activeGroup.category} · {activeGroup.accessType} group ·{' '}
                {activeGroup.locationOrCollege}
              </p>
              <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
                {activeGroup.name}
              </h1>
              <p className="max-w-2xl text-sm leading-relaxed text-[#CBD5E1]">
                {activeGroup.description}
              </p>
              <p className="font-mono-num text-xs text-[#94A3B8]">
                {activeGroup.members.length} members · hosted by {activeGroup.creatorName}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              {isMember ? (
                activeGroup.creatorPeerId !== currentUser.id && (
                  <button
                    type="button"
                    onClick={() => void onLeaveGroup(activeGroup.id)}
                    className="min-h-[40px] rounded-xl border border-white/15 px-4 text-xs font-semibold text-[#CBD5E1] hover:border-rose-400/50 hover:text-rose-200 cursor-pointer"
                  >
                    Leave group
                  </button>
                )
              ) : isPending ? (
                <span className="inline-flex min-h-[40px] items-center rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 text-xs font-semibold text-amber-200">
                  Join request pending
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void onJoinGroup(activeGroup.id)}
                  className="min-h-[40px] rounded-xl bg-[#00D9FF] px-5 text-xs font-semibold text-[#020617] hover:bg-[#3CE3FF] cursor-pointer"
                >
                  {activeGroup.accessType === 'Private' ? 'Request to join' : 'Join group'}
                </button>
              )}

              <button
                type="button"
                onClick={() => onReportGroup(activeGroup)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/12 px-3 text-xs text-[#94A3B8] hover:border-rose-400/40 hover:text-rose-200 cursor-pointer"
              >
                <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Report</span>
              </button>
            </div>
          </div>
        </section>

        {/* Sub-Navigation */}
        <div
          role="tablist"
          aria-label="Group sections"
          className="flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-[#071022]/85 p-1"
        >
          {(
            [
              { id: 'feed', label: `Group feed (${activeGroup.posts.length})` },
              { id: 'chat', label: `Group chat (${activeGroup.chat.length})` },
              {
                id: 'resources',
                label: `Pinned resources (${activeGroup.pinnedResources.length})`,
              },
              { id: 'sessions', label: `Group sessions (${relatedSessions.length})` },
              {
                id: 'members',
                label: `Members (${activeGroup.members.length})${
                  canModerate && activeGroup.pendingRequests.length > 0
                    ? ` · ${activeGroup.pendingRequests.length} pending`
                    : ''
                }`,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={groupSubTab === t.id}
              onClick={() => setGroupSubTab(t.id)}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                groupSubTab === t.id
                  ? 'bg-[#00D9FF] text-[#020617]'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* SUB-TAB: GROUP FEED */}
        {groupSubTab === 'feed' && (
          <div className="space-y-4">
            {isMember && (
              <form
                onSubmit={handlePostSubmit}
                className="rounded-2xl border border-white/10 bg-[#071022]/85 p-5 space-y-3"
              >
                <label htmlFor="grp-post-body" className="block text-xs font-semibold text-white">
                  Share an update, question, or progress milestone with {activeGroup.name}
                </label>
                <textarea
                  id="grp-post-body"
                  rows={3}
                  value={postDraft}
                  onChange={(e) => setPostDraft(e.target.value)}
                  placeholder="Drop a question, link, or study goal for the group…"
                  className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {canModerate ? (
                    <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pinPost}
                        onChange={(e) => setPinPost(e.target.checked)}
                        className="accent-[#00D9FF]"
                      />
                      <span>Pin announcement to top</span>
                    </label>
                  ) : (
                    <span className="text-[11px] text-[#64748B]">
                      Visible to group members
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={busyAction || postDraft.trim().length < 3}
                    className="min-h-[38px] rounded-xl bg-[#00D9FF] px-4 text-xs font-semibold text-[#020617] hover:bg-[#3CE3FF] cursor-pointer disabled:opacity-50"
                  >
                    Post to feed
                  </button>
                </div>
              </form>
            )}

            {activeGroup.posts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/12 p-8 text-center text-xs text-[#94A3B8]">
                No posts in this group yet. Join and start the first conversation.
              </div>
            ) : (
              <div className="space-y-3">
                {activeGroup.posts.map((post) => (
                  <article
                    key={post.id}
                    className="rounded-2xl border border-white/10 bg-[#071022]/85 p-5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <PeerAvatar
                          src={post.authorPhotoUrl}
                          name={post.authorName}
                          size="sm"
                        />
                        <div>
                          <p className="text-xs font-semibold text-white">
                            {post.authorName}
                          </p>
                          <p className="font-mono-num text-[11px] text-[#64748B]">
                            {post.createdAt}
                            {post.pinned ? ' · Pinned by host' : ''}
                          </p>
                        </div>
                      </div>
                      {post.pinned && (
                        <Pin className="h-3.5 w-3.5 text-[#00D9FF]" aria-label="Pinned post" />
                      )}
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-[#E2E8F0]">
                      {post.body}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SUB-TAB: GROUP CHAT */}
        {groupSubTab === 'chat' && (
          <section className="flex flex-col rounded-2xl border border-white/10 bg-[#071022]/85 overflow-hidden">
            <div className="max-h-[380px] min-h-[260px] space-y-3 overflow-y-auto p-5">
              {activeGroup.chat.length === 0 ? (
                <p className="text-center text-xs text-[#64748B] py-12">
                  Say hello in {activeGroup.name} group chat.
                </p>
              ) : (
                activeGroup.chat.map((msg) => {
                  const isMine = msg.senderPeerId === currentUser.id;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-xs ${
                          isMine
                            ? 'bg-[#00D9FF]/15 border border-[#00D9FF]/35 text-white'
                            : 'bg-white/[0.04] border border-white/10 text-[#E2E8F0]'
                        }`}
                      >
                        <p className="font-semibold text-[#7DD3FC]">
                          {msg.senderName}{' '}
                          <span className="font-mono-num font-normal text-[#64748B]">
                            · {msg.timestamp}
                          </span>
                        </p>
                        <p className="mt-1 leading-relaxed">{msg.body}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={handleChatSubmit}
              className="flex items-center gap-2 border-t border-white/10 p-4"
            >
              <input
                type="text"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                disabled={!isMember}
                placeholder={
                  isMember
                    ? `Message ${activeGroup.name}…`
                    : 'Join this group to participate in group chat'
                }
                aria-label="Group chat message"
                className="min-h-[42px] flex-1 rounded-xl border border-white/15 bg-white/[0.04] px-4 text-xs text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!isMember || busyAction || !chatDraft.trim()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#00D9FF] px-4 text-xs font-semibold text-[#020617] hover:bg-[#3CE3FF] cursor-pointer disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Send</span>
              </button>
            </form>
          </section>
        )}

        {/* SUB-TAB: PINNED RESOURCES */}
        {groupSubTab === 'resources' && (
          <div className="space-y-4">
            {isMember && (
              <form
                onSubmit={handleResourceSubmit}
                className="rounded-2xl border border-white/10 bg-[#071022]/85 p-5 space-y-3"
              >
                <h3 className="text-xs font-semibold text-white">Pin a study resource</h3>
                {resError && (
                  <p role="alert" className="text-xs text-[#FDA4AF]">
                    {resError}
                  </p>
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <input
                    type="text"
                    value={resTitle}
                    onChange={(e) => setResTitle(e.target.value)}
                    placeholder="Resource title (e.g. TypeScript Handbook)"
                    className="min-h-[42px] rounded-xl border border-white/15 bg-white/[0.04] px-3.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none sm:col-span-5"
                  />
                  <input
                    type="url"
                    value={resUrl}
                    onChange={(e) => setResUrl(e.target.value)}
                    placeholder="https://..."
                    className="min-h-[42px] rounded-xl border border-white/15 bg-white/[0.04] px-3.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none sm:col-span-5"
                  />
                  <button
                    type="submit"
                    disabled={busyAction}
                    className="min-h-[42px] rounded-xl bg-[#00D9FF] px-4 text-xs font-semibold text-[#020617] hover:bg-[#3CE3FF] cursor-pointer sm:col-span-2"
                  >
                    Pin link
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-white/8 rounded-2xl border border-white/10 bg-[#071022]/85">
              {activeGroup.pinnedResources.length === 0 ? (
                <p className="p-6 text-xs text-[#64748B]">
                  No resources pinned yet.
                </p>
              ) : (
                activeGroup.pinnedResources.map((res) => (
                  <div
                    key={res.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-4"
                  >
                    <div>
                      <p className="text-sm font-semibold text-white">{res.title}</p>
                      <p className="text-xs text-[#94A3B8]">Pinned by {res.addedBy}</p>
                    </div>
                    <a
                      href={res.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 px-3 text-xs font-semibold text-[#7DD3FC] hover:border-[#00D9FF]/50 hover:text-white"
                    >
                      <span>Open link</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* SUB-TAB: GROUP SESSIONS */}
        {groupSubTab === 'sessions' && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {relatedSessions.length === 0 ? (
              <div className="col-span-full rounded-2xl border border-dashed border-white/12 p-8 text-center text-xs text-[#94A3B8]">
                No upcoming sessions tagged for this group yet.
              </div>
            ) : (
              relatedSessions.map((session) => (
                <article
                  key={session.id}
                  className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#071022]/85 p-5"
                >
                  <div>
                    <p className="font-mono-num text-[11px] text-[#7DD3FC]">
                      {session.dateLabel} · {session.time} · {session.mode}
                    </p>
                    <h3 className="mt-1 font-display text-base font-bold text-white">
                      {session.title}
                    </h3>
                    <p className="mt-1 text-xs text-[#94A3B8]">
                      hosted by {session.hostName} · {session.participantsCount}/
                      {session.maxParticipants} peers
                    </p>
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      onClick={() => onJoinSession(session)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#00D9FF] px-4 text-xs font-semibold text-[#020617] hover:bg-[#3CE3FF] cursor-pointer"
                    >
                      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {session.accessType === 'Approval-based'
                          ? 'Request seat'
                          : 'Join session'}
                      </span>
                    </button>
                  </div>
                </article>
              ))
            )}
          </div>
        )}

        {/* SUB-TAB: MEMBERS & MODERATION */}
        {groupSubTab === 'members' && (
          <div className="space-y-5">
            {canModerate && activeGroup.pendingRequests.length > 0 && (
              <section className="rounded-2xl border border-amber-400/30 bg-amber-500/8 p-5 space-y-3">
                <h3 className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <Shield className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Pending join requests ({activeGroup.pendingRequests.length})
                  </span>
                </h3>
                <div className="divide-y divide-white/8">
                  {activeGroup.pendingRequests.map((reqPeer) => (
                    <div
                      key={reqPeer.userId}
                      className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex items-center gap-2.5">
                        <PeerAvatar
                          src={reqPeer.photoUrl}
                          name={reqPeer.name}
                          size="sm"
                        />
                        <span className="text-xs font-semibold text-white">
                          {reqPeer.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void onModerateRequest(
                              activeGroup.id,
                              reqPeer.userId,
                              'approve'
                            )
                          }
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#00D9FF] px-3 text-xs font-semibold text-[#020617] cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void onModerateRequest(
                              activeGroup.id,
                              reqPeer.userId,
                              'decline'
                            )
                          }
                          className="min-h-[34px] rounded-lg border border-white/15 px-3 text-xs font-semibold text-[#CBD5E1] cursor-pointer"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="divide-y divide-white/8 rounded-2xl border border-white/10 bg-[#071022]/85">
              {activeGroup.members.map((member) => (
                <div
                  key={member.userId}
                  className="flex items-center justify-between gap-3 p-4"
                >
                  <button
                    type="button"
                    onClick={() => onSelectPeer(member.userId)}
                    className="flex items-center gap-3 text-left cursor-pointer"
                  >
                    <PeerAvatar
                      src={member.photoUrl}
                      name={member.name}
                      size="sm"
                    />
                    <div>
                      <p className="text-xs font-semibold text-white hover:text-[#00D9FF]">
                        {member.name}
                      </p>
                      <p className="text-[11px] capitalize text-[#7DD3FC]">
                        {member.role}
                      </p>
                    </div>
                  </button>

                  {canModerate && member.userId !== activeGroup.creatorPeerId && (
                    <button
                      type="button"
                      onClick={() =>
                        void onRemoveMember(activeGroup.id, member.userId)
                      }
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/12 px-2.5 text-xs text-[#94A3B8] hover:border-rose-400/40 hover:text-rose-200 cursor-pointer"
                    >
                      <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              ))}
            </section>
          </div>
        )}
      </div>
    );
  }

  // GROUPS DIRECTORY VIEW
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono-num text-[11px] uppercase tracking-[0.18em] text-[#7DD3FC]">
            Peer circles & cohorts
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Community groups
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#94A3B8]">
            Join ongoing circles organized by skills, college cohorts, location, career goals, exam prep, and collaborative projects.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl bg-[#00D9FF] px-4 text-xs font-semibold text-[#020617] hover:bg-[#3CE3FF] cursor-pointer whitespace-nowrap"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Create a group</span>
        </button>
      </div>

      {/* Category & Access Filters */}
      <section className="space-y-3 rounded-2xl border border-white/10 bg-[#071022]/85 p-4">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#64748B]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search groups by skill, college, topic, or city…"
              aria-label="Search community groups"
              className="min-h-[42px] w-full rounded-xl border border-white/12 bg-white/[0.03] pl-10 pr-4 text-sm text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none"
            />
          </div>

          <select
            value={accessFilter}
            onChange={(e) =>
              setAccessFilter(e.target.value as 'all' | 'Public' | 'Private')
            }
            aria-label="Group access type"
            className="min-h-[42px] rounded-xl border border-white/12 bg-[#030712] px-3.5 text-xs font-medium text-white focus:border-[#00D9FF] focus:outline-none"
          >
            <option value="all">Public & Private</option>
            <option value="Public">Public groups</option>
            <option value="Private">Private (approval)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', ...GROUP_CATEGORIES] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                categoryFilter === cat
                  ? 'bg-[#00D9FF] text-[#020617] font-semibold'
                  : 'bg-white/[0.04] text-[#94A3B8] hover:text-white'
              }`}
            >
              {cat === 'all' ? 'All categories' : cat}
            </button>
          ))}
        </div>
      </section>

      {/* Group Cards Grid */}
      {visibleGroups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 p-10 text-center">
          <p className="font-display text-base font-semibold text-white">
            No groups match your current filter
          </p>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Create a new peer group for this topic or clear your filters.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {visibleGroups.map((group) => {
            const isMember = group.members.some((m) => m.userId === currentUser.id);
            const isPending = group.pendingRequests.some(
              (m) => m.userId === currentUser.id
            );

            return (
              <article
                key={group.id}
                className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#071022]/85 p-5 transition-colors hover:border-[#00D9FF]/35"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#7DD3FC]">
                    <span>
                      {group.category} · {group.locationOrCollege}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#94A3B8]">
                      {group.accessType === 'Private' ? (
                        <Lock className="h-3 w-3 text-amber-300" aria-hidden="true" />
                      ) : (
                        <Globe className="h-3 w-3 text-[#00D9FF]" aria-hidden="true" />
                      )}
                      {group.accessType}
                    </span>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedGroupId(group.id);
                        setGroupSubTab('feed');
                      }}
                      className="text-left font-display text-lg font-bold text-white hover:text-[#00D9FF] cursor-pointer"
                    >
                      {group.name}
                    </button>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
                      {group.description}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-num text-[11px] text-[#CBD5E1]">
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-[#7DD3FC]" aria-hidden="true" />
                      {group.members.length} members
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="h-3.5 w-3.5 text-[#7DD3FC]" aria-hidden="true" />
                      {group.posts.length} posts · {group.chat.length} chat msgs
                    </span>
                    <span>{group.pinnedResources.length} pinned resources</span>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGroupId(group.id);
                      setGroupSubTab('feed');
                    }}
                    className="min-h-[38px] rounded-xl border border-white/15 px-3.5 text-xs font-semibold text-white hover:border-[#00D9FF]/50 cursor-pointer"
                  >
                    Open group
                  </button>

                  {isMember ? (
                    <span className="text-xs font-semibold text-emerald-300">
                      Member
                    </span>
                  ) : isPending ? (
                    <span className="text-xs font-semibold text-amber-300">
                      Request pending
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onJoinGroup(group.id)}
                      className="min-h-[38px] rounded-xl bg-[#00D9FF] px-4 text-xs font-semibold text-[#020617] hover:bg-[#3CE3FF] cursor-pointer"
                    >
                      {group.accessType === 'Private' ? 'Request to join' : 'Join group'}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* CREATE GROUP MODAL */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-group-title"
        >
          <div
            className="fixed inset-0 bg-[#02050D]/80 backdrop-blur-sm"
            onClick={() => !creating && setCreateOpen(false)}
            aria-hidden="true"
          />
          <form
            onSubmit={handleCreateSubmit}
            noValidate
            className="relative z-10 w-full max-w-lg rounded-2xl border border-white/15 bg-[#071022] p-6 shadow-2xl space-y-4"
          >
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              aria-label="Close create group modal"
              className="absolute top-4 right-4 text-[#94A3B8] hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>

            <div>
              <p className="font-mono-num text-[11px] uppercase tracking-[0.16em] text-[#7DD3FC]">
                Start a peer community
              </p>
              <h2
                id="create-group-title"
                className="mt-1 font-display text-xl font-bold text-white"
              >
                Create a community group
              </h2>
            </div>

            <div className="space-y-3.5">
              <div>
                <label htmlFor="grp-name" className="block text-xs font-medium text-[#CBD5E1]">
                  Group name
                </label>
                <input
                  id="grp-name"
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. React & TypeScript Builders Cohort"
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 text-sm text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none"
                />
                {formErrors.name && (
                  <p role="alert" className="mt-1 text-xs text-[#FDA4AF]">
                    {formErrors.name}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="grp-cat" className="block text-xs font-medium text-[#CBD5E1]">
                    Category
                  </label>
                  <select
                    id="grp-cat"
                    value={form.category}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, category: e.target.value as GroupCategory }))
                    }
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/15 bg-[#030712] px-3 text-sm text-white focus:border-[#00D9FF] focus:outline-none"
                  >
                    {GROUP_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="grp-access" className="block text-xs font-medium text-[#CBD5E1]">
                    Access level
                  </label>
                  <select
                    id="grp-access"
                    value={form.accessType}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        accessType: e.target.value as 'Public' | 'Private',
                      }))
                    }
                    className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/15 bg-[#030712] px-3 text-sm text-white focus:border-[#00D9FF] focus:outline-none"
                  >
                    <option value="Public">Public — open to join</option>
                    <option value="Private">Private — join requests</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="grp-loc" className="block text-xs font-medium text-[#CBD5E1]">
                  College, location, or timezone (optional)
                </label>
                <input
                  id="grp-loc"
                  type="text"
                  value={form.locationOrCollege}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, locationOrCollege: e.target.value }))
                  }
                  placeholder="e.g. Online · PST/IST overlap or State University CS"
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 text-sm text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="grp-desc" className="block text-xs font-medium text-[#CBD5E1]">
                  Group description
                </label>
                <textarea
                  id="grp-desc"
                  rows={3}
                  value={form.description}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, description: e.target.value }))
                  }
                  placeholder="What will members build, study, or discuss together?"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder:text-[#64748B] focus:border-[#00D9FF] focus:outline-none"
                />
                {formErrors.description && (
                  <p role="alert" className="mt-1 text-xs text-[#FDA4AF]">
                    {formErrors.description}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => setCreateOpen(false)}
                className="min-h-[40px] rounded-xl border border-white/15 px-4 text-xs font-semibold text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#00D9FF] px-5 text-xs font-semibold text-[#020617] hover:bg-[#3CE3FF] cursor-pointer disabled:opacity-60"
              >
                {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{creating ? 'Creating…' : 'Create group'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
