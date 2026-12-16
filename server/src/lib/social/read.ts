import { SHAPES, canAuto, checkTarget, kindOf, kindsFor } from './rules'
import { rulePost, ruleTarget, varsOf } from './publish'
import type { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import { dateStringFromDb } from '../time'
import { HttpError } from '../pm/access'
import { loadSocial, loadSocialById, visibleSocial, type SocialCtx, type SocialMe } from './access'
import { STAGES, type Stage } from './flow'
import { gainSeries, growthOf, totalOf, type Growth, type GrowthTotal, type StatRow } from './growth'
import { CARD_INCLUDE, PERSON, cardOut, isSocialAccount, periodBeforeOf, todayStr, type Period } from './out'
import { workOf, type PersonWork, type WorkEvent, type WorkTotals } from './work'

/**
 * The Social workspace: everything that is read. The screens and Metra read through the same
 * functions, so a number is the same wherever it is asked for.
 */

/** A count older than this many days is called old on the screen. */
export const STALE_DAYS = 10

const projectOut = (c: SocialCtx) => ({ id: c.brand.id, slug: c.brand.slug, name: c.brand.name, color: c.brand.color })

/** The projects a read is about: one (by slug) or every project the person sees. */
async function scopeOf(me: SocialMe, slug?: string | null): Promise<SocialCtx[]> {
  if (slug) return [await loadSocial(me, slug)]
  return visibleSocial(me)
}

// ---------- Accounts and their counts ----------

export async function accountsOf(brandIds: string[]) {
  if (!brandIds.length) return []
  const rows = await prisma.brandProfile.findMany({
    where: { brandId: { in: brandIds }, status: { not: 'ARCHIVED' } },
    select: { id: true, brandId: true, platform: true, handle: true, url: true, status: true },
    orderBy: [{ platform: 'asc' }, { createdAt: 'asc' }],
  })
  return rows.filter((r) => isSocialAccount(r.platform))
}

/** Every count of these projects up to a day, by account. */
export async function statsByAccount(brandIds: string[], to: string): Promise<Map<string, StatRow[]>> {
  const out = new Map<string, StatRow[]>()
  if (!brandIds.length) return out
  const rows = await prisma.socialAccountStat.findMany({
    where: { brandId: { in: brandIds }, date: { lte: new Date(`${to}T00:00:00Z`) } },
    select: { profileId: true, date: true, followers: true, reach: true, views: true, engagements: true, clicks: true },
    orderBy: { date: 'asc' },
  })
  for (const r of rows) {
    const list = out.get(r.profileId) ?? []
    list.push({ date: dateStringFromDb(r.date), followers: r.followers, reach: r.reach, views: r.views, engagements: r.engagements, clicks: r.clicks })
    out.set(r.profileId, list)
  }
  return out
}

/** The day of each account's newest count, whatever period is being looked at. */
export async function lastCounted(brandIds: string[]): Promise<Map<string, string>> {
  if (!brandIds.length) return new Map()
  const rows = await prisma.socialAccountStat.groupBy({ by: ['profileId'], where: { brandId: { in: brandIds } }, _max: { date: true } })
  return new Map(rows.filter((r) => r._max.date).map((r) => [r.profileId, dateStringFromDb(r._max.date!)]))
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)

export interface AccountGrowth {
  id: string
  platform: string
  handle: string | null
  url: string | null
  status: string
  project: { id: string; slug: string; name: string; color: string | null }
  growth: Growth
  /** Followers gained in the period before (null: not known). */
  beforeNet: number | null
  /** Days since the last count (null: never counted), and whether that is too long ago to trust "now". */
  daysSince: number | null
  stale: boolean
}

export interface GrowthReport {
  period: { from: string; to: string; days: number }
  before: { from: string; to: string }
  accounts: AccountGrowth[]
  projects: { id: string; slug: string; name: string; color: string | null; canEnter: boolean; total: GrowthTotal; beforeNet: number | null }[]
  total: GrowthTotal
  beforeNet: number | null
  series: { bucket: 'day' | 'week' | 'month'; points: { start: string; label: string; gained: number }[] }
}

/** How much the accounts grew in a period: one project, or every project the person sees. */
export async function growthReport(me: SocialMe, period: Period, slug?: string | null): Promise<GrowthReport> {
  const scope = await scopeOf(me, slug)
  const ids = scope.map((c) => c.brand.id)
  const [accounts, stats, newest] = await Promise.all([accountsOf(ids), statsByAccount(ids, period.to), lastCounted(ids)])
  const before = periodBeforeOf(period)
  const today = todayStr()
  const byBrand = new Map(scope.map((c) => [c.brand.id, c]))
  const rows: AccountGrowth[] = accounts.map((a) => {
    const list = stats.get(a.id) ?? []
    const growth = growthOf(list, period.from, period.to)
    // "Not counted lately" is about today, not about the dates looked at: an account counted yesterday is not
    // stale because last month is on the screen.
    const last = newest.get(a.id) ?? null
    const daysSince = last ? Math.max(0, daysBetween(last, today)) : null
    return {
      id: a.id, platform: a.platform, handle: a.handle, url: a.url, status: a.status,
      project: projectOut(byBrand.get(a.brandId)!),
      growth,
      beforeNet: growthOf(list, before.from, before.to).net,
      daysSince,
      stale: daysSince == null || daysSince > STALE_DAYS,
    }
  })
  const sumBefore = (list: AccountGrowth[]) => {
    const have = list.filter((r) => r.beforeNet != null)
    return have.length ? have.reduce((n, r) => n + r.beforeNet!, 0) : null
  }
  return {
    period: { from: period.from, to: period.to, days: period.days },
    before: { from: before.from, to: before.to },
    accounts: rows,
    projects: scope.map((c) => {
      const mine = rows.filter((r) => r.project.id === c.brand.id)
      return { ...projectOut(c), canEnter: c.works && c.brand.isActive, total: totalOf(mine.map((r) => r.growth)), beforeNet: sumBefore(mine) }
    }),
    total: totalOf(rows.map((r) => r.growth)),
    beforeNet: sumBefore(rows),
    series: gainSeries(accounts.map((a) => stats.get(a.id) ?? []), period.from, period.to),
  }
}

// ---------- Work ----------

export interface WorkLine {
  id: string
  type: string
  at: Date
  post: { id: string | null; title: string }
  project: { slug: string; name: string }
  actor: { id: string; name: string }
  subject: { id: string; name: string } | null
  note: string | null
}

export interface WorkReport {
  period: { from: string; to: string; days: number }
  /** The person sees everyone's work in at least one of the projects (they run it). */
  everyone: boolean
  people: (PersonWork & { name: string; job: string | null })[]
  totals: WorkTotals
  before: WorkTotals
  projects: { id: string; slug: string; name: string; color: string | null; everyone: boolean; totals: WorkTotals }[]
  lines: WorkLine[]
}

const CLOCK_DAYS = 90

/** Who did how much in a period. Whoever runs a project sees everyone in it; anyone else their own work. */
export async function workReport(me: SocialMe, period: Period, slug?: string | null): Promise<WorkReport> {
  const scope = await scopeOf(me, slug)
  const before = periodBeforeOf(period)
  const since = new Date(before.start.getTime() - CLOCK_DAYS * 86400000)
  const all = scope.filter((c) => c.manages).map((c) => c.brand.id)
  const own = scope.filter((c) => !c.manages).map((c) => c.brand.id)
  const where: Prisma.SocialPostEventWhereInput = {
    at: { gte: since, lt: period.end },
    OR: [
      ...(all.length ? [{ brandId: { in: all } }] : []),
      ...(own.length ? [{ brandId: { in: own }, OR: [{ actorId: me.id }, { subjectId: me.id }] }] : []),
    ],
  }
  const events = all.length || own.length
    ? await prisma.socialPostEvent.findMany({ where, orderBy: { at: 'asc' }, select: { id: true, brandId: true, postId: true, postTitle: true, type: true, actorId: true, subjectId: true, note: true, data: true, at: true } })
    : []
  // In a project the person does not run, the rows of the others are left out (they would be half of their work).
  const asWork = (list: typeof events): WorkEvent[] => list.map((e) => ({ postId: e.postId, type: e.type, actorId: e.actorId, subjectId: e.subjectId, at: e.at, ownOnly: own.includes(e.brandId), data: (e.data ?? null) as WorkEvent['data'] }))
  const now = workOf(asWork(events), period.start, period.end, me.id)
  const earlier = workOf(asWork(events), before.start, before.end, me.id)
  const ids = now.people.map((p) => p.userId)
  const [users, jobs] = await Promise.all([
    ids.length ? prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [],
    ids.length ? prisma.socialMember.findMany({ where: { userId: { in: ids }, brandId: { in: scope.map((c) => c.brand.id) } }, select: { userId: true, job: true } }) : [],
  ])
  const nameOf = new Map(users.map((u) => [u.id, u.name]))
  const jobOf = new Map(jobs.map((j) => [j.userId, j.job]))
  const people = now.people
    .map((p) => ({ ...p, name: nameOf.get(p.userId) ?? 'Someone', job: jobOf.get(p.userId) ?? null }))
    .sort((a, b) => (b.published + b.delivered + b.created + b.reviews) - (a.published + a.delivered + a.created + a.reviews) || a.name.localeCompare(b.name))

  const inside = events.filter((e) => e.at >= period.start && e.at < period.end && e.type !== 'MOVED' && e.type !== 'EDITED')
  const lineIds = new Set<string>()
  for (const e of inside) { lineIds.add(e.actorId); if (e.subjectId) lineIds.add(e.subjectId) }
  const lineUsers = lineIds.size ? await prisma.user.findMany({ where: { id: { in: [...lineIds] } }, select: { id: true, name: true } }) : []
  const lineName = new Map(lineUsers.map((u) => [u.id, u.name]))
  const brandOf = new Map(scope.map((c) => [c.brand.id, c]))
  const lines: WorkLine[] = inside.slice(-400).reverse().map((e) => ({
    id: e.id, type: e.type, at: e.at,
    post: { id: e.postId, title: e.postTitle },
    project: { slug: brandOf.get(e.brandId)!.brand.slug, name: brandOf.get(e.brandId)!.brand.name },
    actor: { id: e.actorId, name: lineName.get(e.actorId) ?? 'Someone' },
    subject: e.subjectId ? { id: e.subjectId, name: lineName.get(e.subjectId) ?? 'Someone' } : null,
    note: e.note,
  }))

  return {
    period: { from: period.from, to: period.to, days: period.days },
    everyone: all.length > 0,
    people,
    totals: now.totals,
    before: earlier.totals,
    projects: scope.map((c) => ({
      ...projectOut(c),
      everyone: c.manages,
      totals: workOf(asWork(events.filter((e) => e.brandId === c.brand.id)), period.start, period.end, me.id).totals,
    })),
    lines,
  }
}

// ---------- Posts ----------

export interface PostQuery {
  slug?: string | null
  /** Only posts planned or published between these instants. */
  start?: Date
  end?: Date
  /** Also the published posts older than a month (the board leaves them out). */
  all?: boolean
  stage?: Stage | null
  /** Posts waiting for this person: to design, to approve, or sent back to them. */
  mine?: boolean
  archived?: boolean
}

const MONTH = 30 * 86400000

/** What waits for a person: a design to make, a post to approve, a post that came back. */
export function mineWhere(me: SocialMe, manages: string[]): Prisma.SocialPostWhereInput {
  return {
    OR: [
      { designerId: me.id, stage: { in: ['DESIGN', 'CHANGES'] }, designReadyAt: null },
      { reviewerId: me.id, stage: 'REVIEW' },
      ...(manages.length ? [{ brandId: { in: manages }, stage: 'REVIEW', reviewerId: null }] : []),
      { ownerId: me.id, stage: 'CHANGES' },
    ],
  }
}

export async function listPosts(me: SocialMe, q: PostQuery) {
  const scope = await scopeOf(me, q.slug)
  if (!scope.length) return []
  const roleOf = new Map(scope.map((c) => [c.brand.id, c.role]))
  const and: Prisma.SocialPostWhereInput[] = [{ brandId: { in: scope.map((c) => c.brand.id) } }, q.archived ? { archivedAt: { not: null } } : { archivedAt: null }]
  if (q.stage) and.push({ stage: q.stage })
  if (q.start && q.end) and.push({ OR: [{ scheduledAt: { gte: q.start, lt: q.end } }, { publishedAt: { gte: q.start, lt: q.end } }] })
  else if (!q.all && !q.archived) and.push({ OR: [{ stage: { not: 'PUBLISHED' } }, { publishedAt: { gte: new Date(Date.now() - MONTH) } }, { publishedAt: null }] })
  if (q.mine) and.push(mineWhere(me, scope.filter((c) => c.manages).map((c) => c.brand.id)))
  const rows = await prisma.socialPost.findMany({ where: { AND: and }, include: CARD_INCLUDE, orderBy: [{ position: 'asc' }, { createdAt: 'desc' }], take: 1500 })
  return rows.map((p) => cardOut(p, { id: me.id, role: roleOf.get(p.brandId) ?? null }))
}

export async function postDetail(me: SocialMe, id: string) {
  const row = await prisma.socialPost.findUnique({
    where: { id: String(id || '') },
    include: {
      ...CARD_INCLUDE,
      createdBy: PERSON,
      targets: { include: { profile: { select: { platform: true, handle: true, url: true, externalId: true, externalName: true, connectionId: true } } }, orderBy: { profile: { platform: 'asc' } } },
      assets: { include: { uploadedBy: PERSON }, orderBy: [{ round: 'desc' }, { position: 'asc' }] },
      comments: { include: { author: PERSON, files: { orderBy: { createdAt: 'asc' } } }, orderBy: { createdAt: 'asc' } },
      events: { include: { actor: PERSON }, orderBy: { at: 'desc' }, take: 200 },
    },
  })
  if (!row) throw new HttpError(404, 'Post not found')
  let ctx: SocialCtx
  try { ctx = await loadSocialById(me, row.brandId) } catch { throw new HttpError(404, 'Post not found') }
  const card = cardOut(row as never, { id: me.id, role: ctx.role })
  const vars = await varsOf(row.brandId)
  const rules = rulePost(row, row.assets, vars)
  const subjectIds = [...new Set(row.events.map((e) => e.subjectId).filter((x): x is string => !!x))]
  const subjects = subjectIds.length ? await prisma.user.findMany({ where: { id: { in: subjectIds } }, select: { id: true, name: true } }) : []
  const subjectOf = new Map(subjects.map((u) => [u.id, u]))
  return {
    ...card,
    caption: row.caption,
    hashtags: row.hashtags,
    firstComment: row.firstComment,
    link: row.link,
    brief: row.brief,
    briefSize: row.briefSize,
    briefLink: row.briefLink,
    createdBy: row.createdBy,
    targets: row.targets.map((t) => {
      const rt = ruleTarget(t)
      const kind = kindOf(rules, rt)
      return {
      id: t.id, profileId: t.profileId, platform: t.profile.platform, handle: t.profile.handle, url: t.profile.url,
      caption: t.caption, publishedUrl: t.publishedUrl,
      // What this account gets of its own, the kind of post it goes out as, and who posts it.
      options: rt.options, kind, kinds: kindsFor(t.profile.platform), connected: rt.connected, name: t.profile.externalName,
      canAuto: rt.connected && canAuto(t.profile.platform, kind), auto: t.auto,
      state: t.publishState, error: t.publishError, sentAt: t.publishedAt, attempts: t.attempts,
      reach: t.reach, views: t.views, likes: t.likes, comments: t.comments, shares: t.shares, saves: t.saves, clicks: t.clicks, metricsAt: t.metricsAt, metricsBy: t.metricsById ? 'PERSON' : t.metricsAt ? 'NETWORK' : null,
      }
    }),
    assets: row.assets.map((a) => ({
      id: a.id, round: a.round, position: a.position, name: a.name, url: a.url, file: !!a.storedName, mimeType: a.mimeType, size: a.size, uploadedBy: a.uploadedBy, createdAt: a.createdAt,
      role: a.role, width: a.width, height: a.height, durationMs: a.durationMs, altText: a.altText, crop: a.crop, cropped: !!a.originalName,
    })),
    // What the networks would refuse (stops) and what is worth knowing, account by account.
    problems: row.targets.flatMap((t) => checkTarget(rules, ruleTarget(t))),
    shapes: SHAPES,
    thread: row.comments.map((c) => ({
      id: c.id, author: c.author, body: c.body, mentions: c.mentions, createdAt: c.createdAt,
      // The files that came with the comment, and the files of the creative it is about.
      files: c.files.map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size, width: f.width, height: f.height })),
      assetIds: c.assetIds,
    })),
    // The project's variables, so the screen can show a caption as it goes out.
    vars,
    // Time tracking, in short (the whole of it: GET /posts/:id/time).
    estimateMinutes: row.estimateMinutes,
    remainingMinutes: row.remainingMinutes,
    history: row.events.map((e) => ({ id: e.id, type: e.type, actor: e.actor, subject: e.subjectId ? (subjectOf.get(e.subjectId) ?? null) : null, note: e.note, at: e.at })),
  }
}

// ---------- The projects page ----------

export async function overview(me: SocialMe, period: Period, includeArchived = false) {
  const scope = await visibleSocial(me, includeArchived)
  const ids = scope.map((c) => c.brand.id)
  if (!ids.length) return { projects: [], queue: [], total: totalOf([]) }
  const [accounts, stats, members, stages, upcoming, mine] = await Promise.all([
    accountsOf(ids),
    statsByAccount(ids, period.to),
    prisma.socialMember.findMany({ where: { brandId: { in: ids }, user: { isActive: true } }, select: { brandId: true, role: true, job: true, user: PERSON }, orderBy: { createdAt: 'asc' } }),
    prisma.socialPost.groupBy({ by: ['brandId', 'stage'], where: { brandId: { in: ids }, archivedAt: null }, _count: { _all: true } }),
    prisma.socialPost.findMany({ where: { brandId: { in: ids }, archivedAt: null, stage: { not: 'PUBLISHED' }, scheduledAt: { gte: new Date() } }, select: { id: true, brandId: true, title: true, scheduledAt: true, stage: true }, orderBy: { scheduledAt: 'asc' }, take: 400 }),
    prisma.socialPost.findMany({ where: { AND: [{ brandId: { in: ids }, archivedAt: null }, mineWhere(me, scope.filter((c) => c.manages).map((c) => c.brand.id))] }, include: CARD_INCLUDE, orderBy: [{ designDueAt: 'asc' }, { sentAt: 'asc' }], take: 60 }),
  ])
  const roleOf = new Map(scope.map((c) => [c.brand.id, c.role]))
  const growths: Growth[] = []
  const projects = scope.map((c) => {
    const mineAccounts = accounts.filter((a) => a.brandId === c.brand.id)
    const g = mineAccounts.map((a) => growthOf(stats.get(a.id) ?? [], period.from, period.to))
    growths.push(...g)
    const counts = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>
    for (const s of stages) if (s.brandId === c.brand.id && s.stage in counts) counts[s.stage as Stage] = s._count._all
    const team = members.filter((m) => m.brandId === c.brand.id)
    const next = upcoming.find((p) => p.brandId === c.brand.id) ?? null
    return {
      ...projectOut(c),
      about: c.brand.about,
      website: c.brand.website,
      archived: !c.brand.isActive,
      role: c.role,
      accounts: mineAccounts.map((a) => ({ id: a.id, platform: a.platform, handle: a.handle })),
      team: team.slice(0, 6).map((m) => m.user),
      teamCount: team.length,
      stages: counts,
      open: counts.DRAFT + counts.DESIGN + counts.REVIEW + counts.CHANGES + counts.APPROVED + counts.SCHEDULED,
      waiting: mine.filter((p) => p.brandId === c.brand.id).length,
      growth: totalOf(g),
      next: next ? { id: next.id, title: next.title, at: next.scheduledAt, stage: next.stage } : null,
    }
  })
  return {
    projects,
    queue: mine.map((p) => cardOut(p, { id: me.id, role: roleOf.get(p.brandId) ?? null })),
    total: totalOf(growths),
  }
}
