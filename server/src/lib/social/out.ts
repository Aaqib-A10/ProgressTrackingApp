import type { Prisma } from '@prisma/client'
import { DateTime } from 'luxon'
import { companyTz } from '../time'
import { HttpError } from '../pm/access'
import { isStage, mayEdit, stepsFor, type SocialRole, type Stage, type Step } from './flow'

/**
 * The Social workspace: the shapes the API answers with, and the small things every controller needs
 * (the period of a request, the limits of each network).
 */

export const PERSON = { select: { id: true, name: true } } as const

/** What a post is read with for a card (board, list, calendar). */
export const CARD_INCLUDE = {
  brand: { select: { id: true, slug: true, name: true, color: true, isActive: true } },
  pillar: { select: { id: true, name: true, color: true } },
  owner: PERSON,
  designer: PERSON,
  reviewer: PERSON,
  approvedBy: PERSON,
  targets: { select: { id: true, profileId: true, publishedUrl: true, auto: true, publishState: true, reach: true, views: true, likes: true, comments: true, shares: true, saves: true, clicks: true, profile: { select: { platform: true, handle: true } } } },
  assets: { select: { id: true, round: true, position: true, name: true, mimeType: true, storedName: true, url: true, role: true }, orderBy: [{ round: 'desc' }, { position: 'asc' }] },
  _count: { select: { comments: true } },
} satisfies Prisma.SocialPostInclude

export type CardRow = Prisma.SocialPostGetPayload<{ include: typeof CARD_INCLUDE }>

export interface Viewer { id: string; role: SocialRole | null }

const isPicture = (a: { mimeType: string | null; name: string; storedName: string | null }) =>
  !!a.storedName && (/^image\//.test(a.mimeType ?? '') || /\.(png|jpe?g|gif|webp)$/i.test(a.name))

export const RESULT_KEYS = ['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const
export type PostResults = Record<(typeof RESULT_KEYS)[number], number | null>

/** The numbers typed for a published post, added over its accounts. A number nobody typed stays unknown (null), it is not zero. */
export function resultsOf(targets: Partial<PostResults>[]): PostResults | null {
  const out = Object.fromEntries(RESULT_KEYS.map((k) => [k, null])) as PostResults
  let any = false
  for (const t of targets) for (const k of RESULT_KEYS) {
    const v = t[k]
    if (v == null) continue
    out[k] = (out[k] ?? 0) + v
    any = true
  }
  return any ? out : null
}

/** The steps this person may take with a post, and whether they may change it. */
export function powersOf(v: Viewer, p: { stage: string; designerId: string | null; reviewerId: string | null; approvedById: string | null; changedAfterApproval: boolean; designReadyAt: Date | null; archivedAt: Date | null }, active: boolean): { steps: Step[]; canEdit: boolean } {
  const flow = {
    stage: (isStage(p.stage) ? p.stage : 'DRAFT') as Stage,
    designerId: p.designerId, reviewerId: p.reviewerId, approvedById: p.approvedById,
    changedAfterApproval: p.changedAfterApproval, designReady: !!p.designReadyAt, archived: !!p.archivedAt, active,
  }
  return { steps: stepsFor(v, flow), canEdit: mayEdit(v, flow) }
}

export function cardOut(p: CardRow, v: Viewer) {
  // The files that go out are the newest round's; a cover picked for a video is kept beside them.
  const files = p.assets.filter((a) => a.role !== 'COVER')
  const latest = files.length ? files[0].round : 0
  const now = files.filter((a) => a.round === latest)
  const cover = p.assets.find((a) => a.role === 'COVER' && isPicture(a)) ?? now.find(isPicture) ?? null
  const text = (p.caption ?? '').replace(/\s+/g, ' ').trim()
  return {
    id: p.id,
    project: { id: p.brand.id, slug: p.brand.slug, name: p.brand.name, color: p.brand.color },
    title: p.title,
    format: p.format,
    stage: p.stage,
    preview: text.length > 220 ? `${text.slice(0, 219)}…` : text,
    pillar: p.pillar,
    accounts: p.targets.map((t) => ({ id: t.profileId, platform: t.profile.platform, handle: t.profile.handle, live: !!t.publishedUrl || t.publishState === 'SENT', auto: t.auto, state: t.publishState })),
    /** An account Metriq was to post did not go out: someone has to look. */
    sendFailed: p.targets.some((t) => t.publishState === 'FAILED'),
    owner: p.owner,
    designer: p.designer,
    designDueAt: p.designDueAt,
    designReadyAt: p.designReadyAt,
    round: p.round,
    reviewer: p.reviewer,
    sentAt: p.sentAt,
    approvedBy: p.approvedBy,
    approvedAt: p.approvedAt,
    changedAfterApproval: p.changedAfterApproval,
    changesNote: p.changesNote,
    scheduledAt: p.scheduledAt,
    publishedAt: p.publishedAt,
    position: p.position,
    cover: cover ? cover.id : null,
    assetCount: now.length,
    comments: p._count.comments,
    results: resultsOf(p.targets),
    archived: !!p.archivedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    ...powersOf(v, p, p.brand.isActive),
  }
}

// ---------- The period of a request ----------

const DAY = /^\d{4}-\d{2}-\d{2}$/

export interface Period {
  /** The first and the last day, YYYY-MM-DD, in the company's time zone. */
  from: string
  to: string
  /** The same as instants: from the start of the first day to the start of the day after the last. */
  start: Date
  end: Date
  days: number
}

/** `?from=&to=` of a request (both days included). Without them: the last 30 days. At most two years. */
export function periodOf(query: Record<string, unknown>): Period {
  const zone = companyTz()
  const today = DateTime.now().setZone(zone).startOf('day')
  const f = typeof query.from === 'string' && DAY.test(query.from) ? DateTime.fromISO(query.from, { zone }) : null
  const t = typeof query.to === 'string' && DAY.test(query.to) ? DateTime.fromISO(query.to, { zone }) : null
  if ((query.from != null && !f?.isValid) || (query.to != null && !t?.isValid)) throw new HttpError(400, 'Dates are given as YYYY-MM-DD')
  const to = t ?? today
  const from = f ?? to.minus({ days: 29 })
  if (from > to) throw new HttpError(400, 'The first day is after the last day')
  const days = Math.round(to.diff(from, 'days').days) + 1
  if (days > 731) throw new HttpError(400, 'A period can be two years at most')
  return { from: from.toISODate()!, to: to.toISODate()!, start: from.startOf('day').toJSDate(), end: to.plus({ days: 1 }).startOf('day').toJSDate(), days }
}

/** The period of the same length right before. */
export function periodBeforeOf(p: Period): Period {
  const zone = companyTz()
  const to = DateTime.fromISO(p.from, { zone }).minus({ days: 1 })
  const from = to.minus({ days: p.days - 1 })
  return { from: from.toISODate()!, to: to.toISODate()!, start: from.startOf('day').toJSDate(), end: to.plus({ days: 1 }).startOf('day').toJSDate(), days: p.days }
}

/** Today in the company's time zone, YYYY-MM-DD. */
export function todayStr(): string {
  return DateTime.now().setZone(companyTz()).toISODate()!
}

// ---------- The networks ----------

/** The longest caption each network takes (characters), and how many hashtags it is worth using. */
export const NETWORKS: Record<string, { label: string; caption: number | null; hashtags: number | null }> = {
  INSTAGRAM: { label: 'Instagram', caption: 2200, hashtags: 5 },
  FACEBOOK: { label: 'Facebook', caption: 63206, hashtags: 3 },
  LINKEDIN: { label: 'LinkedIn', caption: 3000, hashtags: 5 },
  X: { label: 'X', caption: 280, hashtags: 2 },
  TIKTOK: { label: 'TikTok', caption: 2200, hashtags: 5 },
  YOUTUBE: { label: 'YouTube', caption: 5000, hashtags: 15 },
  REDDIT: { label: 'Reddit', caption: 40000, hashtags: null },
  GOOGLE_BUSINESS: { label: 'Google Business', caption: 1500, hashtags: null },
  WEBSITE: { label: 'Website', caption: null, hashtags: null },
  OTHER: { label: 'Other', caption: null, hashtags: null },
}
/** The accounts posts go to and growth is counted for (a website is not one). */
export const isSocialAccount = (platform: string) => platform !== 'WEBSITE'
