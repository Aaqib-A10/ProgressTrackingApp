/**
 * The Social workspace: how much an account grew in a period, from the counts the team typed in.
 *
 * A count is "this account had N followers on this day". Growth in a period is the last count on or
 * before its end minus the last count before its start. The two counts used are always given back,
 * so the screen can say "from 1,204 on 2 Dec to 1,260 on 9 Dec" and a number is never a guess:
 *
 *   - no count inside the period: nothing can be said for it (`net` is null);
 *   - no count before the period: growth is measured from the first count inside it (`sinceFirst`).
 *
 * Reach, views, engagements and clicks are typed "since the entry before", so the entries dated
 * inside the period are added up. No database here.
 */

export interface StatRow { date: string; followers: number; reach?: number | null; views?: number | null; engagements?: number | null; clicks?: number | null }
export interface Count { date: string; followers: number }

export interface Growth {
  /** The count growth is measured from, and the count it is measured to. */
  start: Count | null
  end: Count | null
  /** Followers gained (negative: lost). null: there are not two counts to compare for this period. */
  net: number | null
  /** net ÷ the starting count (null when that is 0 or unknown). */
  rate: number | null
  /** Measured from the first count inside the period, because none was typed before it. */
  sinceFirst: boolean
  reach: number | null
  views: number | null
  engagements: number | null
  clicks: number | null
  /** Engagements ÷ reach, when both were typed. */
  engagementRate: number | null
  /** Counts typed for days inside the period. */
  entries: number
  /** The latest count on or before the period's end (the account's size "now"). */
  latest: Count | null
}

const byDate = (a: StatRow, b: StatRow) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)
const sumOf = (rows: StatRow[], key: 'reach' | 'views' | 'engagements' | 'clicks'): number | null => {
  const have = rows.filter((r) => r[key] != null)
  return have.length ? have.reduce((n, r) => n + (r[key] as number), 0) : null
}

/** Growth of one account between two days (YYYY-MM-DD, both included). */
export function growthOf(rows: StatRow[], from: string, to: string): Growth {
  const all = [...rows].sort(byDate)
  const inside = all.filter((r) => r.date >= from && r.date <= to)
  const before = all.filter((r) => r.date < from)
  const base = before[before.length - 1] ?? null
  const last = inside[inside.length - 1] ?? null
  const latestRow = last ?? base
  const startRow = base ?? inside[0] ?? null
  const comparable = !!last && !!startRow && startRow !== last
  const net = comparable ? last!.followers - startRow!.followers : null
  const reach = sumOf(inside, 'reach')
  const engagements = sumOf(inside, 'engagements')
  return {
    start: comparable ? { date: startRow!.date, followers: startRow!.followers } : null,
    end: comparable ? { date: last!.date, followers: last!.followers } : null,
    net,
    rate: net != null && startRow!.followers > 0 ? net / startRow!.followers : null,
    sinceFirst: comparable && !base,
    reach,
    views: sumOf(inside, 'views'),
    engagements,
    clicks: sumOf(inside, 'clicks'),
    engagementRate: reach && engagements != null ? engagements / reach : null,
    entries: inside.length,
    latest: latestRow ? { date: latestRow.date, followers: latestRow.followers } : null,
  }
}

/** The change between each count and the one before it, dated on the later count (the first count gains nothing). */
export function gainsOf(rows: StatRow[]): { date: string; gained: number }[] {
  const all = [...rows].sort(byDate)
  return all.slice(1).map((r, i) => ({ date: r.date, gained: r.followers - all[i].followers }))
}

export interface GrowthTotal {
  /** Followers gained across the accounts that could be compared; null when none could. */
  net: number | null
  /** The followers those accounts started with, and the growth as a share of it. */
  startFollowers: number
  rate: number | null
  /** Followers now, over every account that has a count. */
  followers: number
  reach: number | null
  views: number | null
  engagements: number | null
  clicks: number | null
  engagementRate: number | null
  /** Accounts in the total, how many of them could be compared, and how many have no count at all. */
  accounts: number
  compared: number
  uncounted: number
}

const addUp = (list: (number | null)[]): number | null => {
  const have = list.filter((n): n is number => n != null)
  return have.length ? have.reduce((a, b) => a + b, 0) : null
}

/** Several accounts together (a project, or everything). */
export function totalOf(list: Growth[]): GrowthTotal {
  const compared = list.filter((g) => g.net != null)
  const startFollowers = compared.reduce((n, g) => n + g.start!.followers, 0)
  const net = compared.length ? compared.reduce((n, g) => n + g.net!, 0) : null
  const reach = addUp(list.map((g) => g.reach))
  const engagements = addUp(list.map((g) => g.engagements))
  return {
    net,
    startFollowers,
    rate: net != null && startFollowers > 0 ? net / startFollowers : null,
    followers: list.reduce((n, g) => n + (g.latest?.followers ?? 0), 0),
    reach,
    views: addUp(list.map((g) => g.views)),
    engagements,
    clicks: addUp(list.map((g) => g.clicks)),
    engagementRate: reach && engagements != null ? engagements / reach : null,
    accounts: list.length,
    compared: compared.length,
    uncounted: list.filter((g) => !g.latest).length,
  }
}

export type Bucket = 'day' | 'week' | 'month'
/** Days for up to two weeks, weeks for up to four months, months beyond (the same rule as the Projects progress view). */
export function bucketFor(from: string, to: string): Bucket {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1
  return days <= 14 ? 'day' : days <= 124 ? 'week' : 'month'
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The start of the bucket a day falls in (weeks start on Monday). */
export function bucketStart(date: string, bucket: Bucket): string {
  const d = new Date(`${date}T00:00:00Z`)
  if (bucket === 'month') return `${date.slice(0, 7)}-01`
  if (bucket === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return iso(d)
}

export interface SeriesPoint { start: string; label: string; gained: number }

/** Followers gained per day, week or month of the period, over any number of accounts. */
export function gainSeries(accounts: StatRow[][], from: string, to: string): { bucket: Bucket; points: SeriesPoint[] } {
  const bucket = bucketFor(from, to)
  const points: SeriesPoint[] = []
  const at = new Map<string, SeriesPoint>()
  for (let d = new Date(`${bucketStart(from, bucket)}T00:00:00Z`); iso(d) <= to; ) {
    const start = iso(d)
    const label = bucket === 'month' ? `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}` : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
    const p = { start, label, gained: 0 }
    points.push(p)
    at.set(start, p)
    if (bucket === 'month') d.setUTCMonth(d.getUTCMonth() + 1)
    else d.setUTCDate(d.getUTCDate() + (bucket === 'week' ? 7 : 1))
  }
  for (const rows of accounts) for (const g of gainsOf(rows)) {
    if (g.date < from || g.date > to) continue
    const p = at.get(bucketStart(g.date, bucket))
    if (p) p.gained += g.gained
  }
  return { bucket, points }
}

/** The period of the same length right before this one. */
export function periodBefore(from: string, to: string): { from: string; to: string } {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  return { from: iso(new Date(a - (b - a) - 86400000)), to: iso(new Date(a - 86400000)) }
}
