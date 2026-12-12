import { DateTime } from 'luxon'
import { prisma } from '../prisma'
import { companyTz } from '../time'
import type { SocialCtx, SocialMe } from './access'
import { loadSocial, visibleSocial } from './access'
import { bucketFor, bucketStart, gainSeries, growthOf, totalOf, type Growth, type GrowthTotal } from './growth'
import { NETWORKS, periodBeforeOf, todayStr, type Period } from './out'
import { accountsOf, lastCounted, statsByAccount, STALE_DAYS } from './read'
import { netFor } from './net'
import { readyNets } from './apps'

/**
 * How the accounts and their posts did in a period: everything together, by network, by project, by account,
 * and post by post. Followers come from the counts (read by Metriq for a connected account, typed for the
 * others); a post's numbers come from the network for a connected account, and from what was typed on the
 * post for the others. A post made in Metriq and read back from the network is one post, not two.
 */

export const NUMBER_KEYS = ['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const
type NumberKey = (typeof NUMBER_KEYS)[number]
export type Numbers = Record<NumberKey, number | null>

export interface PostLine extends Numbers {
  key: string
  accountId: string
  platform: string
  handle: string | null
  project: { id: string; slug: string; name: string; color: string | null }
  url: string | null
  /** The post in Metriq, when it was made here. */
  postId: string | null
  title: string | null
  text: string | null
  kind: string
  thumbUrl: string | null
  postedAt: string
  /** likes + comments + shares + saves; null when the network gave none of them. */
  interactions: number | null
  /** interactions ÷ reach (÷ views where the network gives no reach); null when there is nothing to divide by. */
  rate: number | null
  /** NETWORK: read by Metriq. TYPED: typed on the post by a person. */
  source: 'NETWORK' | 'TYPED'
}

export interface Sum extends Numbers {
  posts: number
  interactions: number | null
  /** Total interactions ÷ total reach of the posts that have both (not the average of the posts' own rates). */
  rate: number | null
  /** What the rate is a share of: reach, or views where the network gives no reach. */
  rateOf: 'reach' | 'views' | null
}

const add = (a: number | null, b: number | null | undefined): number | null => (b == null ? a : (a ?? 0) + b)

export function interactionsOf(n: Partial<Numbers>): number | null {
  return [n.likes, n.comments, n.shares, n.saves].reduce<number | null>((sum, v) => add(sum, v), null)
}

/** What a post's interactions are a share of. Reach where the network gives it; views otherwise. */
export function rateOf(n: Partial<Numbers>): { rate: number | null; of: 'reach' | 'views' | null } {
  const i = interactionsOf(n)
  if (i == null) return { rate: null, of: null }
  if (n.reach) return { rate: i / n.reach, of: 'reach' }
  if (n.views) return { rate: i / n.views, of: 'views' }
  return { rate: null, of: null }
}

/** Posts added up. The rate divides the totals of the posts that have a base, so a post with 10 views does not weigh like one with 10,000. */
export function sumPosts(list: Partial<Numbers>[]): Sum {
  const out: Sum = { posts: list.length, reach: null, views: null, likes: null, comments: null, shares: null, saves: null, clicks: null, interactions: null, rate: null, rateOf: null }
  let top = 0, bottom = 0, onReach = 0, onViews = 0
  for (const p of list) {
    for (const k of NUMBER_KEYS) out[k] = add(out[k], p[k])
    const i = interactionsOf(p)
    out.interactions = add(out.interactions, i)
    const base = p.reach || p.views || 0
    if (i != null && base > 0) { top += i; bottom += base; if (p.reach) onReach++; else onViews++ }
  }
  if (bottom > 0) { out.rate = top / bottom; out.rateOf = onReach >= onViews ? 'reach' : 'views' }
  return out
}

export interface BestTime { weekday: number; hour: number; posts: number; interactions: number }
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const weekdayName = (n: number): string => WEEKDAYS[n - 1] ?? ''

/**
 * The hours of the week the account's own posts did best at (in the company's time zone): the average
 * interactions of the posts that went out in that hour, for hours with at least two posts. Up to three.
 */
export function bestTimes(posts: { postedAt: string; interactions: number | null }[], zone: string, min = 2): BestTime[] {
  const slots = new Map<string, { weekday: number; hour: number; posts: number; sum: number }>()
  for (const p of posts) {
    if (p.interactions == null) continue
    const t = DateTime.fromISO(p.postedAt, { zone })
    if (!t.isValid) continue
    const key = `${t.weekday}-${t.hour}`
    const s = slots.get(key) ?? { weekday: t.weekday, hour: t.hour, posts: 0, sum: 0 }
    s.posts++; s.sum += p.interactions
    slots.set(key, s)
  }
  return [...slots.values()].filter((s) => s.posts >= min).map((s) => ({ weekday: s.weekday, hour: s.hour, posts: s.posts, interactions: Math.round(s.sum / s.posts) }))
    .sort((a, b) => b.interactions - a.interactions || b.posts - a.posts).slice(0, 3)
}

export interface AccountLine {
  id: string
  platform: string
  handle: string | null
  url: string | null
  status: string
  project: { id: string; slug: string; name: string; color: string | null }
  /** Connected: Metriq reads it. Otherwise a person types the counts. */
  connected: boolean
  /** Metriq could connect this kind of account (and the server has that network's keys). */
  connectable: boolean
  syncedAt: Date | null
  syncError: string | null
  growth: Growth
  beforeNet: number | null
  daysSince: number | null
  stale: boolean
  posts: Sum
}

export interface NetworkLine { platform: string; label: string; accounts: number; connected: number; followers: GrowthTotal; beforeNet: number | null; posts: Sum; postsBefore: Sum }

export interface AnalyticsReport {
  period: { from: string; to: string; days: number }
  before: { from: string; to: string }
  followers: GrowthTotal
  followersBefore: number | null
  posts: Sum
  postsBefore: Sum
  networks: NetworkLine[]
  projects: { id: string; slug: string; name: string; color: string | null; canEnter: boolean; followers: GrowthTotal; beforeNet: number | null; posts: Sum }[]
  accounts: AccountLine[]
  series: { bucket: 'day' | 'week' | 'month'; points: { start: string; label: string; gained: number; posts: number; reach: number; views: number; interactions: number }[] }
  top: PostLine[]
  list: PostLine[]
  /** How many posts the period has; `list` holds the newest of them. */
  listTotal: number
  bestTimes: BestTime[]
  /** The last time any account in the report was read by Metriq. */
  readAt: Date | null
}

export const LIST_MAX = 500

export interface AnalyticsQuery { project?: string | null; network?: string | null; account?: string | null }

const projectOut = (c: SocialCtx) => ({ id: c.brand.id, slug: c.brand.slug, name: c.brand.name, color: c.brand.color })
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)

async function postLines(accounts: { id: string; brandId: string; platform: string; handle: string | null }[], byBrand: Map<string, SocialCtx>, start: Date, end: Date): Promise<PostLine[]> {
  const ids = accounts.map((a) => a.id)
  if (!ids.length) return []
  const acc = new Map(accounts.map((a) => [a.id, a]))
  const [fetched, typed] = await Promise.all([
    prisma.socialNetPost.findMany({ where: { profileId: { in: ids }, postedAt: { gte: start, lt: end } }, orderBy: { postedAt: 'desc' } }),
    prisma.socialPostTarget.findMany({
      where: { profileId: { in: ids }, post: { stage: 'PUBLISHED', archivedAt: null, publishedAt: { gte: start, lt: end } } },
      select: { id: true, profileId: true, externalId: true, publishedUrl: true, reach: true, views: true, likes: true, comments: true, shares: true, saves: true, clicks: true, post: { select: { id: true, title: true, caption: true, format: true, publishedAt: true } } },
    }),
  ])
  // A post made in Metriq and then read from the network: the network's row is the post, with the Metriq post named on it.
  const mine = await prisma.socialPostTarget.findMany({ where: { profileId: { in: ids }, externalId: { in: fetched.map((f) => f.externalId) } }, select: { profileId: true, externalId: true, post: { select: { id: true, title: true } } } })
  const made = new Map(mine.map((t) => [`${t.profileId}:${t.externalId}`, t.post]))
  // A post tied to a post of the network is counted once, as the network's, on the day the network says it went
  // out: also when that day is in another period than the day someone marked it published in Metriq.
  const tiedIds = [...new Set(typed.map((t) => t.externalId).filter((id): id is string => !!id))]
  const tied = tiedIds.length ? await prisma.socialNetPost.findMany({ where: { profileId: { in: ids }, externalId: { in: tiedIds } }, select: { profileId: true, externalId: true } }) : []
  const seen = new Set([...fetched, ...tied].map((f) => `${f.profileId}:${f.externalId}`))
  const line = (accountId: string, n: Numbers, rest: Omit<PostLine, keyof Numbers | 'accountId' | 'platform' | 'handle' | 'project' | 'interactions' | 'rate'>): PostLine => {
    const a = acc.get(accountId)!
    return { ...rest, ...n, accountId, platform: a.platform, handle: a.handle, project: projectOut(byBrand.get(a.brandId)!), interactions: interactionsOf(n), rate: rateOf(n).rate }
  }
  const pick = (r: Numbers): Numbers => ({ reach: r.reach, views: r.views, likes: r.likes, comments: r.comments, shares: r.shares, saves: r.saves, clicks: r.clicks })
  const out: PostLine[] = fetched.map((f) => {
    const post = made.get(`${f.profileId}:${f.externalId}`) ?? null
    return line(f.profileId, pick(f), { key: `n:${f.id}`, url: f.url, postId: post?.id ?? null, title: post?.title ?? null, text: f.text, kind: f.kind, thumbUrl: f.thumbUrl, postedAt: f.postedAt.toISOString(), source: 'NETWORK' })
  })
  for (const t of typed) {
    if (t.externalId && seen.has(`${t.profileId}:${t.externalId}`)) continue
    out.push(line(t.profileId, pick(t), { key: `t:${t.id}`, url: t.publishedUrl, postId: t.post.id, title: t.post.title, text: t.post.caption, kind: t.post.format === 'IMAGE' ? 'PHOTO' : t.post.format === 'TEXT' ? 'POST' : t.post.format, thumbUrl: null, postedAt: t.post.publishedAt!.toISOString(), source: 'TYPED' }))
  }
  return out.sort((a, b) => (a.postedAt < b.postedAt ? 1 : -1))
}

export async function analyticsReport(me: SocialMe, period: Period, q: AnalyticsQuery = {}, whole = false): Promise<AnalyticsReport> {
  const scope = q.project ? [await loadSocial(me, q.project)] : await visibleSocial(me)
  const byBrand = new Map(scope.map((c) => [c.brand.id, c]))
  const brandIds = scope.map((c) => c.brand.id)
  const everyAccount = await accountsOf(brandIds)
  const accounts = everyAccount.filter((a) => (!q.network || a.platform === q.network) && (!q.account || a.id === q.account))
  const accountIds = accounts.map((a) => a.id)
  const before = periodBeforeOf(period)
  const today = todayStr()
  const zone = companyTz()

  const [stats, newest, links, now, was] = await Promise.all([
    statsByAccount(brandIds, period.to),
    lastCounted(brandIds),
    accountIds.length ? prisma.brandProfile.findMany({ where: { id: { in: accountIds } }, select: { id: true, externalId: true, connectionId: true, syncedAt: true, syncError: true } }) : Promise.resolve([]),
    postLines(accounts, byBrand, period.start, period.end),
    postLines(accounts, byBrand, before.start, before.end),
  ])
  const link = new Map(links.map((l) => [l.id, l]))
  const ready = await readyNets(me.companyId)
  const postsOf = (list: PostLine[], test: (p: PostLine) => boolean) => sumPosts(list.filter(test))

  const rows: AccountLine[] = accounts.map((a) => {
    const list = stats.get(a.id) ?? []
    const last = newest.get(a.id) ?? null
    const daysSince = last ? Math.max(0, daysBetween(last, today)) : null
    const l = link.get(a.id)
    const net = netFor(a.platform)
    return {
      id: a.id, platform: a.platform, handle: a.handle, url: a.url, status: a.status, project: projectOut(byBrand.get(a.brandId)!),
      connected: !!l?.externalId && !!l.connectionId, connectable: !!net && ready.has(net.key), syncedAt: l?.syncedAt ?? null, syncError: l?.syncError ?? null,
      growth: growthOf(list, period.from, period.to), beforeNet: growthOf(list, before.from, before.to).net,
      daysSince, stale: daysSince == null || daysSince > STALE_DAYS,
      posts: postsOf(now, (p) => p.accountId === a.id),
    }
  })
  const beforeNetOf = (list: AccountLine[]) => { const have = list.filter((r) => r.beforeNet != null); return have.length ? have.reduce((n, r) => n + r.beforeNet!, 0) : null }

  const platforms = [...new Set(rows.map((r) => r.platform))]
  const networks: NetworkLine[] = platforms.map((platform) => {
    const mine = rows.filter((r) => r.platform === platform)
    return {
      platform, label: NETWORKS[platform]?.label ?? platform, accounts: mine.length, connected: mine.filter((r) => r.connected).length,
      followers: totalOf(mine.map((r) => r.growth)), beforeNet: beforeNetOf(mine),
      posts: postsOf(now, (p) => p.platform === platform), postsBefore: postsOf(was, (p) => p.platform === platform),
    }
  }).sort((a, b) => b.followers.followers - a.followers.followers || a.label.localeCompare(b.label))

  // The chart: followers gained and what the posts of each day, week or month brought.
  const gains = gainSeries(accounts.map((a) => stats.get(a.id) ?? []), period.from, period.to)
  const points = gains.points.map((p) => ({ ...p, posts: 0, reach: 0, views: 0, interactions: 0 }))
  const at = new Map(points.map((p) => [p.start, p]))
  const bucket = bucketFor(period.from, period.to)
  for (const p of now) {
    const day = DateTime.fromISO(p.postedAt, { zone }).toISODate()
    const point = day ? at.get(bucketStart(day, bucket)) : undefined
    if (!point) continue
    point.posts++; point.reach += p.reach ?? 0; point.views += p.views ?? 0; point.interactions += p.interactions ?? 0
  }

  const ranked = [...now].filter((p) => p.interactions != null || p.views != null || p.reach != null)
    .sort((a, b) => (b.interactions ?? -1) - (a.interactions ?? -1) || (b.reach ?? b.views ?? 0) - (a.reach ?? a.views ?? 0))
  const read = links.map((l) => l.syncedAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null

  return {
    period: { from: period.from, to: period.to, days: period.days },
    before: { from: before.from, to: before.to },
    followers: totalOf(rows.map((r) => r.growth)),
    followersBefore: beforeNetOf(rows),
    posts: sumPosts(now),
    postsBefore: sumPosts(was),
    networks,
    projects: scope.filter((c) => rows.some((r) => r.project.id === c.brand.id) || !q.network).map((c) => {
      const mine = rows.filter((r) => r.project.id === c.brand.id)
      return { ...projectOut(c), canEnter: c.works && c.brand.isActive, followers: totalOf(mine.map((r) => r.growth)), beforeNet: beforeNetOf(mine), posts: postsOf(now, (p) => p.project.id === c.brand.id) }
    }),
    accounts: rows,
    series: { bucket: gains.bucket, points },
    top: ranked.slice(0, 5),
    // The screen shows the newest 500 and says so; the CSV has them all.
    list: whole ? now : now.slice(0, LIST_MAX),
    listTotal: now.length,
    // From the posts of the last 90 days of these accounts, whatever period is on the screen: a week of posts says little.
    bestTimes: bestTimes(await postLines(accounts, byBrand, new Date(Date.now() - 90 * 86400000), new Date()), zone),
    readAt: read,
  }
}

// Text that a spreadsheet would read as a formula gets a ' in front. A number stays a number, also a negative one.
export const csvCell = (v: unknown): string => {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  const s = v == null ? '' : String(v)
  const formula = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) // "-1.25" is a number that went down, not a formula
  return formula || /[",\n\r]/.test(s) ? `"${(formula ? `'${s}` : s).replace(/"/g, '""')}"` : s
}
const pct = (v: number | null): string => (v == null ? '' : (v * 100).toFixed(2))

/** The report as CSV: `what` picks the table. */
export function analyticsCsv(r: AnalyticsReport, what: 'accounts' | 'networks' | 'posts'): string {
  const rows: unknown[][] = []
  if (what === 'posts') {
    rows.push(['Posted', 'Project', 'Network', 'Account', 'Kind', 'Post', 'Link', 'Reach', 'Views', 'Likes', 'Comments', 'Shares', 'Saves', 'Clicks', 'Interactions', 'Engagement rate %', 'Numbers from'])
    for (const p of r.list) rows.push([p.postedAt.slice(0, 16).replace('T', ' '), p.project.name, NETWORKS[p.platform]?.label ?? p.platform, p.handle ?? '', p.kind, (p.title ?? p.text ?? '').replace(/\s+/g, ' ').slice(0, 200), p.url ?? '', p.reach, p.views, p.likes, p.comments, p.shares, p.saves, p.clicks, p.interactions, pct(p.rate), p.source === 'NETWORK' ? 'Read by Metriq' : 'Typed'])
  } else if (what === 'networks') {
    rows.push(['Network', 'Accounts', 'Connected', 'Followers now', 'Gained', 'Growth %', 'Gained the period before', 'Posts', 'Reach', 'Views', 'Interactions', 'Engagement rate %', 'Clicks'])
    for (const n of r.networks) rows.push([n.label, n.accounts, n.connected, n.followers.followers, n.followers.net, pct(n.followers.rate), n.beforeNet, n.posts.posts, n.posts.reach, n.posts.views, n.posts.interactions, pct(n.posts.rate), n.posts.clicks])
  } else {
    rows.push(['Project', 'Network', 'Account', 'Read by', 'Followers now', 'Counted on', 'Followers at the start', 'Start counted on', 'Gained', 'Growth %', 'Gained the period before', 'Posts', 'Reach', 'Views', 'Interactions', 'Engagement rate %'])
    for (const a of r.accounts) rows.push([a.project.name, NETWORKS[a.platform]?.label ?? a.platform, a.handle ?? '', a.connected ? 'Metriq' : 'Typed', a.growth.latest?.followers, a.growth.latest?.date, a.growth.start?.followers, a.growth.start?.date, a.growth.net, pct(a.growth.rate), a.beforeNet, a.posts.posts, a.posts.reach, a.posts.views, a.posts.interactions, pct(a.posts.rate)])
  }
  return rows.map((r2) => r2.map(csvCell).join(',')).join('\r\n')
}
