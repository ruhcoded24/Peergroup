import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, getSchemaCapabilities } from '../db/index.ts';
import { analyticsEvents, communityCreditEvents } from '../db/schema.ts';

export const ROOM_MILESTONE_TIERS = [
  { threshold: 50, points: 12, label: '50+ members' },
  { threshold: 100, points: 25, label: '100+ members' },
  { threshold: 200, points: 50, label: '200+ members' },
  { threshold: 500, points: 100, label: '500+ members' },
  { threshold: 1000, points: 200, label: '1,000+ members' },
] as const;

/**
 * Pure calculation for technical project credits based on Adaption AI score.
 * Anti-spam: projects below 60 receive 0 points.
 */
export function calculateProjectTechnicalCredits(overallScore: number): number {
  if (!Number.isFinite(overallScore) || overallScore < 60) return 0;
  if (overallScore >= 90) return 50;
  if (overallScore >= 75) return 30;
  return 15;
}

/**
 * Pure calculation for teaching credits based on peer review count and average rating.
 * Anti-spam: requires at least 1 peer review (and hosted session attendance).
 */
export function calculateSessionTeachingCredits(
  reviewCount: number,
  avgRating: number
): number {
  if (!Number.isFinite(reviewCount) || reviewCount < 1) return 0;
  const base = 5;
  const bonus =
    avgRating >= 4.8 ? 15 : avgRating >= 4.5 ? 10 : avgRating >= 4.0 ? 5 : 0;
  return base + bonus;
}

/**
 * Computes which milestone tiers are unlocked for a given unique participant count.
 */
export function getUnlockedRoomMilestones(participantCount: number) {
  return ROOM_MILESTONE_TIERS.filter((t) => participantCount >= t.threshold);
}

async function insertCreditEventIdempotent(params: {
  groupId: string;
  userId: string;
  category: 'leadership' | 'technical' | 'teaching';
  sourceType: 'milestone' | 'project' | 'session_review';
  sourceId: string;
  milestoneKey: string;
  points: number;
  reason: string;
}): Promise<void> {
  if (params.points <= 0 || !params.groupId || !params.userId) return;
  const caps = await getSchemaCapabilities();
  if (caps.hasCommunityCreditTable) {
    await db
      .insert(communityCreditEvents)
      .values({
        id: `cred-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        groupId: params.groupId,
        userId: params.userId,
        category: params.category,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        milestoneKey: params.milestoneKey,
        points: params.points,
        reason: params.reason,
      })
      .onConflictDoNothing({
        target: [
          communityCreditEvents.groupId,
          communityCreditEvents.userId,
          communityCreditEvents.sourceType,
          communityCreditEvents.sourceId,
          communityCreditEvents.milestoneKey,
        ],
      });
    return;
  }

  // Fallback ledger using analytics_events when community_credit_events table is not yet migrated
  const existing = await db
    .select()
    .from(analyticsEvents)
    .where(eq(analyticsEvents.eventName, 'community_credit'));
  const dup = existing.some((ev) => {
    const m = ev.metadata as Record<string, unknown>;
    return (
      m.groupId === params.groupId &&
      m.userId === params.userId &&
      m.sourceType === params.sourceType &&
      m.sourceId === params.sourceId &&
      m.milestoneKey === params.milestoneKey
    );
  });
  if (dup) return;

  await db.insert(analyticsEvents).values({
    id: `cred-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    eventName: 'community_credit',
    category: 'community_ledger',
    metadata: {
      groupId: params.groupId,
      userId: params.userId,
      creditCategory: params.category,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      milestoneKey: params.milestoneKey,
      points: params.points,
      reason: params.reason,
    },
  });
}

export async function awardRoomMilestoneCredits(params: {
  groupId: string;
  hostUserId: string;
  sourceId: string;
  title: string;
  participantCount: number;
}): Promise<void> {
  const unlocked = getUnlockedRoomMilestones(params.participantCount);
  for (const tier of unlocked) {
    await insertCreditEventIdempotent({
      groupId: params.groupId,
      userId: params.hostUserId,
      category: 'leadership',
      sourceType: 'milestone',
      sourceId: params.sourceId,
      milestoneKey: `members:${tier.threshold}`,
      points: tier.points,
      reason: `Room "${params.title}" reached ${tier.label}`,
    });
  }
}

export async function awardProjectTechnicalCredits(params: {
  groupId: string;
  creatorUserId: string;
  projectId: string;
  projectTitle: string;
  overallScore: number;
}): Promise<void> {
  const points = calculateProjectTechnicalCredits(params.overallScore);
  if (points <= 0) return;
  await insertCreditEventIdempotent({
    groupId: params.groupId,
    userId: params.creatorUserId,
    category: 'technical',
    sourceType: 'project',
    sourceId: params.projectId,
    milestoneKey: `ai_verified:${points >= 50 ? '90+' : points >= 30 ? '75+' : '60+'}`,
    points,
    reason: `AI-verified project "${params.projectTitle}" (score ${params.overallScore}/100)`,
  });
}

export async function awardSessionTeachingCredits(params: {
  groupId: string;
  hostUserId: string;
  sessionId: string;
  sessionTitle: string;
  reviewCount: number;
  avgRating: number;
}): Promise<void> {
  const points = calculateSessionTeachingCredits(params.reviewCount, params.avgRating);
  if (points <= 0) return;
  await insertCreditEventIdempotent({
    groupId: params.groupId,
    userId: params.hostUserId,
    category: 'teaching',
    sourceType: 'session_review',
    sourceId: params.sessionId,
    milestoneKey: `teaching:${points}`,
    points,
    reason: `Hosted "${params.sessionTitle}" (${params.reviewCount} review(s), avg ${params.avgRating.toFixed(1)}★)`,
  });
}
