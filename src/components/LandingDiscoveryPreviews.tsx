import { useState } from 'react';
import {
  ArrowRight,
  FolderKanban,
  Globe,
  Heart,
  Lock,
  MessageSquare,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  RIYA_SEED_PEER,
  SEED_COMMUNITY_GROUPS,
  SEED_PROJECTS,
} from '../utils/matching';
import { PeerAvatar } from './PeerAvatar';

interface LandingDiscoveryPreviewsProps {
  onTriggerAuth: (mode: 'login' | 'signup', contextLabel: string) => void;
}

interface MatchSpotlight {
  id: string;
  peerName: string;
  photoUrl: string;
  headline: string;
  youLearn: string;
  theyShare: string;
  theyLearn: string;
  youShare: string;
  matchStrength: number;
  sharedInterests: string;
  availability: string;
  locationTimezone: string;
}

const MATCH_SPOTLIGHTS: readonly MatchSpotlight[] = [
  {
    id: 'riya',
    peerName: RIYA_SEED_PEER.name,
    photoUrl: RIYA_SEED_PEER.photoUrl,
    headline: 'You match with Riya',
    youLearn: 'UI/UX Design',
    theyShare: 'UI/UX Design & Figma Systems',
    theyLearn: 'JavaScript',
    youShare: 'JavaScript & React',
    matchStrength: 92,
    sharedInterests: 'Design Systems · Frontend Craft · Accessibility',
    availability: 'Weekdays 18:00–21:00 · Sat 10:00–14:00 PST',
    locationTimezone: 'Bengaluru · PST/IST overlap',
  },
  {
    id: 'arjun',
    peerName: 'Arjun Mehta',
    photoUrl: '/assets/images/peer_arjun_mehta_1796937481174.jpg',
    headline: 'You match with Arjun',
    youLearn: 'System Design',
    theyShare: 'TypeScript & System Architecture',
    theyLearn: 'UI/UX Design',
    youShare: 'UI/UX Design & Prototyping',
    matchStrength: 89,
    sharedInterests: 'Developer Tools · Collaborative Apps',
    availability: 'Tue / Thu 19:00–22:00 PST',
    locationTimezone: 'San Francisco · PST',
  },
  {
    id: 'maya',
    peerName: 'Maya Lin',
    photoUrl: '/assets/images/peer_maya_lin_1796937481261.jpg',
    headline: 'You match with Maya',
    youLearn: 'Design Critique',
    theyShare: 'Product Design & User Research',
    theyLearn: 'Spanish Speaking',
    youShare: 'Conversational Practice & Writing',
    matchStrength: 86,
    sharedInterests: 'Study Tools · Language Exchange',
    availability: 'Mon / Wed 17:30–20:00 EST',
    locationTimezone: 'Toronto · EST',
  },
];

export function LandingDiscoveryPreviews({
  onTriggerAuth,
}: LandingDiscoveryPreviewsProps) {
  const [selectedMatchId, setSelectedMatchId] = useState<string>('riya');
  const activeMatch =
    MATCH_SPOTLIGHTS.find((m) => m.id === selectedMatchId) ?? MATCH_SPOTLIGHTS[0];

  const featuredProjects = SEED_PROJECTS.slice(0, 3);

  return (
    <div className="relative bg-white dark:bg-[#020617]">
      {/* 1. Peer Matching Preview */}
      <section
        id="matching-preview"
        aria-labelledby="matching-preview-heading"
        className="relative border-t border-slate-200 dark:border-white/8 py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            {/* Editorial Copy + Selector */}
            <div className="space-y-5 lg:col-span-5">
              <p className="font-mono-num text-[11px] uppercase tracking-[0.2em] text-[#0369A1] dark:text-[#7DD3FC]">
                Reciprocal peer matching
              </p>
              <h2
                id="matching-preview-heading"
                className="font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-white sm:text-4xl"
              >
                Meet peers whose strengths match what you want to learn.
              </h2>
              <p className="text-sm leading-relaxed text-slate-600 dark:text-[#94A3B8] sm:text-base">
                Every PeerGroup profile pairs the skills you want to build with what
                you can share—ranking mutual matches by overlap in skills,
                interests, languages, and weekly availability.
              </p>

              {/* Interactive peer switcher */}
              <div className="space-y-2 pt-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-[#64748B]">
                  Preview live matches
                </p>
                <div className="flex flex-wrap gap-2">
                  {MATCH_SPOTLIGHTS.map((item) => {
                    const isActive = item.id === activeMatch.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedMatchId(item.id)}
                        aria-pressed={isActive}
                        className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                          isActive
                            ? 'border-[#0284C7] bg-sky-50 text-[#0369A1] dark:border-[#00D9FF]/50 dark:bg-[#00D9FF]/14 dark:text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:text-slate-950 dark:border-white/10 dark:bg-white/[0.03] dark:text-[#94A3B8] dark:hover:border-white/25 dark:hover:text-white'
                        }`}
                      >
                        <span>{item.peerName.split(' ')[0]}</span>
                        <span className="font-mono-num text-[#0284C7] dark:text-[#7DD3FC]">
                          {item.matchStrength}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Featured Glassmorphism Match Card */}
            <div className="lg:col-span-7">
              <div className="rounded-2xl border border-sky-200 bg-gradient-to-br from-white via-sky-50/50 to-blue-50/40 p-6 shadow-xl shadow-slate-900/5 dark:border-[#00D9FF]/25 dark:bg-gradient-to-br dark:from-[#08162F]/95 dark:via-[#060F22]/95 dark:to-[#040B18]/95 dark:shadow-2xl dark:shadow-[#00D9FF]/5 sm:p-8">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <PeerAvatar
                      src={activeMatch.photoUrl}
                      name={activeMatch.peerName}
                      size="lg"
                    />
                    <div>
                      <div className="flex items-center gap-2 text-xs font-medium text-[#0369A1] dark:text-[#7DD3FC]">
                        <Sparkles className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
                        <span>Mutual skill match</span>
                      </div>
                      <h3 className="mt-1 font-display text-xl font-bold text-slate-950 dark:text-white sm:text-2xl">
                        {activeMatch.headline}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-[#94A3B8]">
                        {activeMatch.locationTimezone}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 sm:text-right">
                    <span className="block text-[11px] uppercase tracking-[0.14em] text-[#0369A1] dark:text-[#7DD3FC]">
                      Match strength
                    </span>
                    <span className="font-mono-num text-3xl font-bold text-[#0284C7] dark:text-[#00D9FF]">
                      {activeMatch.matchStrength}%
                    </span>
                  </div>
                </div>

                {/* Match strength bar */}
                <div className="mt-5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#00D9FF] transition-all duration-300"
                    style={{ width: `${activeMatch.matchStrength}%` }}
                  />
                </div>

                {/* Reciprocal exchange breakdown */}
                <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#030712]/70">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-[#0369A1] dark:text-[#7DD3FC]">
                      You want to learn
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-950 dark:text-white">
                      {activeMatch.youLearn}
                    </p>
                    <p className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600 dark:border-white/8 dark:text-[#CBD5E1]">
                      {activeMatch.peerName.split(' ')[0]} can share:{' '}
                      <span className="font-medium text-slate-950 dark:text-white">
                        {activeMatch.theyShare}
                      </span>
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-[#030712]/70">
                    <p className="text-[11px] uppercase tracking-[0.12em] text-[#0369A1] dark:text-[#7DD3FC]">
                      {activeMatch.peerName.split(' ')[0]} wants to learn
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-950 dark:text-white">
                      {activeMatch.theyLearn}
                    </p>
                    <p className="mt-2 border-t border-slate-100 pt-2 text-xs text-slate-600 dark:border-white/8 dark:text-[#CBD5E1]">
                      You can share:{' '}
                      <span className="font-medium text-slate-950 dark:text-white">
                        {activeMatch.youShare}
                      </span>
                    </p>
                  </div>
                </div>

                <div className="mt-5 flex flex-col gap-4 border-t border-slate-200 pt-5 dark:border-white/8 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1 text-xs text-slate-600 dark:text-[#94A3B8]">
                    <p>
                      <span className="text-slate-800 dark:text-[#CBD5E1]">Shared interests:</span>{' '}
                      {activeMatch.sharedInterests}
                    </p>
                    <p className="font-mono-num text-[11px] text-[#0369A1] dark:text-[#7DD3FC]">
                      {activeMatch.availability}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onTriggerAuth(
                          'signup',
                          `Connect with ${activeMatch.peerName}`
                        )
                      }
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 text-xs font-semibold text-white hover:bg-[#0369A1] dark:bg-[#00D9FF] dark:text-[#020617] dark:hover:bg-[#3CE3FF] transition-colors cursor-pointer"
                    >
                      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Connect</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onTriggerAuth(
                          'login',
                          `Start chat with ${activeMatch.peerName}`
                        )
                      }
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-900 hover:border-[#0284C7] dark:border-white/15 dark:bg-white/[0.04] dark:text-white dark:hover:border-[#00D9FF]/50 transition-colors cursor-pointer"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#7DD3FC]" aria-hidden="true" />
                      <span>Start chat</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Project Showcase Preview */}
      <section
        id="projects-preview"
        aria-labelledby="projects-preview-heading"
        className="relative border-t border-slate-200 bg-[#F4F7FB] dark:border-white/8 dark:bg-transparent py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <p className="font-mono-num text-[11px] uppercase tracking-[0.2em] text-[#0369A1] dark:text-[#7DD3FC]">
                Peer project showcase
              </p>
              <h2
                id="projects-preview-heading"
                className="mt-2 font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-white sm:text-4xl"
              >
                Turn live sessions into shipped portfolio projects.
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-[#94A3B8] sm:text-base">
                Share works-in-progress, attach GitHub repos or live demos, document
                your learning journey, and collect actionable peer critiques.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onTriggerAuth('signup', 'Share a project')}
              className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border border-[#0284C7]/40 bg-sky-50 px-4 text-xs font-semibold text-[#0369A1] hover:bg-[#0284C7] hover:text-white dark:border-[#00D9FF]/40 dark:bg-[#00D9FF]/10 dark:text-[#7DD3FC] dark:hover:bg-[#00D9FF]/18 dark:hover:text-white transition-colors cursor-pointer"
            >
              <FolderKanban className="h-4 w-4 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
              <span>Share a project</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
            {featuredProjects.map((project) => (
              <article
                key={project.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs transition-colors hover:border-[#0284C7]/50 dark:border-white/10 dark:bg-[#071022]/85 dark:hover:border-[#00D9FF]/40"
              >
                <div className="aspect-video w-full overflow-hidden bg-slate-100 dark:bg-[#030712]">
                  <img
                    src={project.coverImage}
                    alt={`${project.title} showcase cover`}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#0369A1] dark:text-[#7DD3FC]">
                    <span className="font-semibold uppercase tracking-[0.12em]">
                      {project.status}
                    </span>
                    <span className="font-mono-num text-slate-500 dark:text-[#94A3B8]">
                      {project.createdAt}
                    </span>
                  </div>

                  <h3 className="mt-2 font-display text-base font-bold text-slate-950 dark:text-white leading-snug">
                    {project.title}
                  </h3>
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-[#94A3B8]">
                    {project.description}
                  </p>

                  <p className="mt-3 text-[11px] text-slate-700 dark:text-[#CBD5E1]">
                    {project.skillsUsed.slice(0, 3).join(' · ')}
                  </p>

                  <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-4 mt-5 dark:border-white/8">
                    <div className="flex items-center gap-2 min-w-0">
                      <PeerAvatar
                        src={project.creatorPhotoUrl}
                        name={project.creatorName}
                        size="xs"
                      />
                      <span className="truncate text-xs font-medium text-slate-800 dark:text-[#E2E8F0]">
                        {project.creatorName}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 font-mono-num text-[11px] text-slate-500 dark:text-[#94A3B8]">
                      <span className="inline-flex items-center gap-1">
                        <Heart className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
                        {project.likesCount}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="h-3.5 w-3.5 text-[#0369A1] dark:text-[#7DD3FC]" aria-hidden="true" />
                        {project.comments.length}
                      </span>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Community Groups Preview */}
      <section
        id="groups-preview"
        aria-labelledby="groups-preview-heading"
        className="relative border-t border-slate-200 bg-white dark:border-white/8 dark:bg-transparent py-20 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <p className="font-mono-num text-[11px] uppercase tracking-[0.2em] text-[#0369A1] dark:text-[#7DD3FC]">
                Peer community groups
              </p>
              <h2
                id="groups-preview-heading"
                className="mt-2 font-display text-3xl font-bold tracking-tight text-slate-950 dark:text-white sm:text-4xl"
              >
                Join circles built around skills, campuses, and career sprints.
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-[#94A3B8] sm:text-base">
                Every group includes a shared feed, live group chat, pinned study
                resources, and host-moderated member rooms—open or invite-only.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onTriggerAuth('signup', 'Explore community groups')}
              className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 text-xs font-semibold text-slate-900 hover:border-[#0284C7] dark:border-white/15 dark:bg-white/[0.04] dark:text-white dark:hover:border-[#00D9FF]/50 transition-colors cursor-pointer"
            >
              <span>Explore all groups</span>
              <ArrowRight className="h-3.5 w-3.5 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2">
            {SEED_COMMUNITY_GROUPS.map((group) => (
              <div
                key={group.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-[#F8FAFC] p-6 transition-colors hover:border-[#0284C7]/45 dark:border-white/10 dark:bg-[#071022]/85 dark:hover:border-[#00D9FF]/35"
              >
                <div>
                  <div className="flex items-center justify-between gap-3 text-[11px]">
                    <span className="font-semibold uppercase tracking-[0.14em] text-[#0369A1] dark:text-[#7DD3FC]">
                      {group.category}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-num text-slate-600 dark:text-[#94A3B8]">
                      {group.accessType === 'Private' ? (
                        <Lock className="h-3 w-3 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                      ) : (
                        <Globe className="h-3 w-3 text-[#0284C7] dark:text-[#00D9FF]" aria-hidden="true" />
                      )}
                      {group.accessType} · {group.members.length} peers
                    </span>
                  </div>

                  <h3 className="mt-2.5 font-display text-lg font-bold text-slate-950 dark:text-white">
                    {group.name}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-[#94A3B8]">
                    {group.description}
                  </p>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-white/8">
                  <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-[#CBD5E1]">
                    <Users className="h-3.5 w-3.5 text-[#0369A1] dark:text-[#7DD3FC]" aria-hidden="true" />
                    <span className="truncate max-w-[220px]">
                      {group.locationOrCollege}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onTriggerAuth(
                        'signup',
                        group.accessType === 'Private'
                          ? `Request to join ${group.name}`
                          : `Join ${group.name}`
                      )
                    }
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#0284C7]/35 bg-sky-50 px-3.5 text-xs font-semibold text-[#0369A1] hover:bg-[#0284C7] hover:text-white dark:border-[#00D9FF]/35 dark:bg-[#00D9FF]/10 dark:text-[#7DD3FC] dark:hover:bg-[#00D9FF]/20 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    <span>
                      {group.accessType === 'Private'
                        ? 'Request invite'
                        : 'Join group'}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
