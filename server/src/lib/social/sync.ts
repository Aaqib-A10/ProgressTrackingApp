import cron from 'node-cron'
import { DateTime } from 'luxon'
import type { BrandProfile } from '@prisma/client'
import { prisma } from '../prisma'
import { forEachCompany } from '../company'
import { runTracked } from '../health/jobs'
import { isOn } from '../flags'
import { maybeCompanyId } from '../tenancy'
import { dbDateFromString } from '../time'
import { pmNotify } from '../pm/pmNotify'
import { NETS, NetError, netFor, type NetPost } from './net'
import { keyFor, markExpired } from './connect'
import { todayStr } from './out'
import { syncComments } from './engage'
import { removeStored } from '../pm/files'

/**
 * Reading the numbers of the connected accounts: the followers of today (a count of its own day, like the ones
 * people type, marked AUTO) and the posts of the last 90 days with their numbers, also the ones nobody made in
 * Metriq. Every 6 hours for each account, and at once when someone presses "Read now".
 */

export const SYNC_EVERY_HOURS = 6
export const POSTS_BACK_DAYS = 90

export interface SyncResult { ok: boolean; followers: number | null; posts: number; error: string | null; reconnect: boolean }

/**
 * The address of a post without what differs from one copy of its link to the next (https, www, a trailing
 * slash, what a share button adds). What names the post stays: a YouTube video is watch?v=ID (also when it was
 * copied as youtu.be/ID or shorts/ID), a Facebook post can be story_fbid=ID, an Instagram post is the same post
 * under /p/, /reel/ and /reels/.
 */
export function address(u: string | null | undefined): string {
  const raw = (u ?? '').trim()
  if (!raw) return ''
  try {
    const x = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
    const host = x.hostname.toLowerCase().replace(/^(www|m|web|mobile|mbasic|music)\./, '')
    const path = x.pathname.replace(/\/+$/, '')
    const parts = path.split('/').filter(Boolean)
    if (host === 'youtu.be' && parts[0]) return `youtube.com/watch?v=${parts[0]}`.toLowerCase()
    if (host === 'youtube.com' && ['shorts', 'live', 'embed', 'v'].includes(parts[0] ?? '') && parts[1]) return `youtube.com/watch?v=${parts[1]}`.toLowerCase()
    if (host === 'instagram.com' && parts.length >= 2 && ['p', 'reel', 'reels', 'tv'].includes(parts[parts.length - 2])) return `instagram.com/p/${parts[parts.length - 1]}`.toLowerCase()
    const named = ['v', 'story_fbid', 'fbid', 'id'].filter((k) => x.searchParams.get(k)).map((k) => `${k}=${x.searchParams.get(k)}`).join('&')
    return `${host}${path}${named ? `?${named}` : ''}`.toLowerCase()
  } catch { return raw.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[#].*$/, '').replace(/\/+$/, '') }
}

const NUMBERS = ['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const
/** Only what the network gave this time. What it did not give (an older post it no longer reports on, a refused call) keeps the number read or typed before. */
const known = (n: NetPost) => Object.fromEntries(NUMBERS.filter((k) => n[k] != null).map((k) => [k, n[k]])) as Partial<Record<(typeof NUMBERS)[number], number>>
/** The start of what was written, as one line: how a post made by hand is found again when its link is not the network's own. */
const opening = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60)

async function keepPosts(p: Pick<BrandProfile, 'id' | 'brandId' | 'platform'>, posts: NetPost[]): Promise<void> {
  const now = new Date()
  for (const n of posts) {
    const about = { url: n.url, text: n.text ? n.text.slice(0, 2000) : null, kind: n.kind, thumbUrl: n.thumbUrl ? n.thumbUrl.slice(0, 2000) : null, postedAt: n.postedAt, fetchedAt: now }
    const numbers = { reach: n.reach, views: n.views, likes: n.likes, comments: n.comments, shares: n.shares, saves: n.saves, clicks: n.clicks }
    await prisma.socialNetPost.upsert({ where: { profileId_externalId: { profileId: p.id, externalId: n.externalId } }, update: { ...about, ...known(n) }, create: { profileId: p.id, brandId: p.brandId, externalId: n.externalId, ...about, ...numbers } })
  }
  if (!posts.length) return
  // The posts made in Metriq get the same numbers. Found by the network's id; else by the link (the one Metriq
  // got, or the one someone pasted); else, for a post made by hand, by its opening words and its day, when
  // exactly one post of the network fits.
  const byId = new Map(posts.map((n) => [n.externalId, n]))
  const byUrl = new Map<string, NetPost | null>()
  for (const n of posts) { if (!n.url) continue; const k = address(n.url); byUrl.set(k, byUrl.has(k) ? null : n) } // two posts under one address: neither is taken for it
  // Only what can be one of these posts: tied to one of them already, or not tied yet and from the same days.
  const since = new Date(Math.min(...posts.map((n) => n.postedAt.getTime())) - 4 * 86400000)
  const found = await prisma.socialPostTarget.findMany({
    where: {
      profileId: p.id, post: { stage: { in: ['PUBLISHED', 'SCHEDULED'] } },
      OR: [
        { externalId: { in: [...byId.keys()] } },
        { externalId: null, post: { OR: [{ publishedAt: { gte: since } }, { scheduledAt: { gte: since } }] } },
        // A video Metriq put on a Facebook Page before Facebook had made the post for it: kept under the video's
        // own id (no "page_post" in it), which the Page's list of posts never shows.
        ...(p.platform === 'FACEBOOK' ? [{ publishState: 'SENT', publishedAt: { gte: since }, externalId: { not: null } }] : []),
      ],
    },
    select: { id: true, externalId: true, publishedUrl: true, publishedAt: true, publishState: true, caption: true, post: { select: { stage: true, caption: true, publishedAt: true, scheduledAt: true } } },
  })
  // (Looked for here and not in the query: to the database "_" stands for any letter.) A post tied to a
  // "page_post" id that is not in this list is another, older post: it is left alone.
  const targets = found.filter((t) => !t.externalId || byId.has(t.externalId) || !t.externalId.includes('_'))
  const taken = new Set(targets.map((t) => t.externalId).filter((id): id is string => !!id && byId.has(id)))
  const tie = async (t: (typeof targets)[number], n: NetPost) => {
    taken.add(n.externalId)
    const numbers = known(n)
    await prisma.socialPostTarget.update({
      where: { id: t.id },
      data: { externalId: n.externalId, ...numbers, ...(Object.keys(numbers).length ? { metricsAt: now, metricsById: null } : {}) },
    })
  }
  // First what is certain, for every post: the network's id, then the link. Only then the words, so a post
  // found by its words never takes the network post that another one names by its link.
  const loose: typeof targets = []
  for (const t of targets) {
    let n = (t.externalId && byId.get(t.externalId)) || (t.publishedUrl ? byUrl.get(address(t.publishedUrl)) ?? undefined : undefined)
    if (n && n.externalId !== t.externalId && taken.has(n.externalId)) n = undefined // that post of the network is another account's post already
    if (n) await tie(t, n)
    else loose.push(t)
  }
  for (const t of loose) {
    // Only a post that is out can be one of the network's posts: one that still waits for its day is not.
    const out = t.post.stage === 'PUBLISHED' || t.publishState === 'SENT' || !!t.publishedUrl
    const words = opening(t.caption ?? t.post.caption)
    const at = (t.publishedAt ?? t.post.publishedAt ?? t.post.scheduledAt)?.getTime()
    if (!out || words.length < 20 || !at) continue
    // The network's words go on with the hashtags, so they start with the post's.
    const fits = posts.filter((x) => !taken.has(x.externalId) && opening(x.text).startsWith(words) && Math.abs(x.postedAt.getTime() - at) <= 3 * 86400000)
    if (fits.length === 1) await tie(t, fits[0])
  }
}

/** Read one account now. Never throws: what went wrong is kept on the account and given back. */
export async function syncAccount(profileId: string): Promise<SyncResult> {
  const p = await prisma.brandProfile.findUnique({ where: { id: profileId }, include: { connection: true, brand: { select: { id: true, name: true, slug: true } } } })
  if (!p || !p.externalId || !p.connectionId || !p.connection) return { ok: false, followers: null, posts: 0, error: 'This account is not connected', reconnect: true }
  const net = netFor(p.platform)
  if (!net) return { ok: false, followers: null, posts: 0, error: 'Metriq does not read this kind of account', reconnect: false }
  try {
    const key = await keyFor(p)
    const counts = await net.counts(key)
    const date = dbDateFromString(todayStr())
    const kept = await prisma.socialAccountStat.findUnique({ where: { profileId_date: { profileId: p.id, date } }, select: { id: true } })
    if (kept) await prisma.socialAccountStat.update({ where: { id: kept.id }, data: { followers: counts.followers, source: 'AUTO' } })
    else await prisma.socialAccountStat.create({ data: { profileId: p.id, brandId: p.brandId, date, followers: counts.followers, source: 'AUTO', enteredById: p.connection.connectedById } })
    // What the network gives per day is of the day that ended: it goes on yesterday's count, when there is one.
    if (counts.reach != null || counts.views != null || counts.engagements != null || counts.clicks != null) {
      const yesterday = dbDateFromString(DateTime.fromISO(todayStr(), { zone: 'utc' }).minus({ days: 1 }).toISODate()!)
      // Only what the network gave: what someone typed for that day stays where the network gives nothing.
      const day = Object.fromEntries((['reach', 'views', 'engagements', 'clicks'] as const).filter((k) => counts[k] != null).map((k) => [k, counts[k]]))
      await prisma.socialAccountStat.updateMany({ where: { profileId: p.id, date: yesterday }, data: day })
    }
    let posts: NetPost[] = []
    let postsError: string | null = null
    try { posts = await net.posts(key, new Date(Date.now() - POSTS_BACK_DAYS * 86400000)) } catch (e) {
      if (e instanceof NetError && e.reconnect) throw e
      postsError = e instanceof Error ? e.message : 'The posts could not be read'
    }
    await keepPosts(p, posts)
    await prisma.brandProfile.update({ where: { id: p.id }, data: { syncedAt: new Date(), syncError: postsError ? `The followers were read, the posts were not: ${postsError}`.slice(0, 500) : null } })
    // The comments under its posts, for the Engagement inbox. Its own try: a refusal here never undoes what was read above.
    if (net.comments) await syncComments(p.id).catch((e) => { console.error('[social-engage]', p.id, e) })
    return { ok: true, followers: counts.followers, posts: posts.length, error: postsError, reconnect: false }
  } catch (e) {
    // The network's own words are shown; a fault on Metriq's side is not (it would name files and tables of the server).
    if (!(e instanceof NetError)) console.error('[social-sync]', profileId, e)
    const words = (e instanceof NetError ? e.message : 'Metriq could not finish reading this account (a fault on its own side, not the network\'s). It is tried again by itself.').slice(0, 500)
    const reconnect = e instanceof NetError && e.reconnect
    await prisma.brandProfile.update({ where: { id: p.id }, data: { syncError: words } }).catch(() => undefined)
    if (reconnect && (await markExpired(p.connectionId, words))) {
      await pmNotify({
        userIds: [p.connection.connectedById], actorId: null, type: 'SOCIAL_POST_UPDATE', title: `${net.label}: sign in again`,
        body: `Metriq can no longer read or post to the accounts you connected (${p.brand.name}). ${net.label} said: ${words}`,
        link: `/app/social/p/${encodeURIComponent(p.brand.slug)}?view=settings`,
      }).catch(() => undefined)
    }
    return { ok: false, followers: null, posts: 0, error: words, reconnect }
  }
}

/** One company: every connected account that was not read for 6 hours. */
export async function syncTick(now = new Date()): Promise<number> {
  const companyId = maybeCompanyId()
  if (!companyId || !(await isOn('social-studio', companyId)) || !(await isOn('social-connect', companyId))) return 0
  const due = await prisma.brandProfile.findMany({
    where: {
      externalId: { not: null }, connectionId: { not: null }, status: 'ACTIVE', connection: { status: 'OK' },
      brand: { isActive: true, socialOn: true },
      OR: [{ syncedAt: null }, { syncedAt: { lt: new Date(now.getTime() - SYNC_EVERY_HOURS * 3600_000) } }],
    },
    select: { id: true },
    orderBy: { syncedAt: { sort: 'asc', nulls: 'first' } },
    take: 200,
  })
  let n = 0
  for (const d of due) { if ((await syncAccount(d.id)).ok) n++ }
  return n
}

/** How old the comments of an account may be before the hourly job reads them again. */
export const COMMENTS_EVERY_MIN = 50

/**
 * One company: the comments of every connected account whose comments were not read for about an hour. The
 * Engagement inbox is for answering people, so it is kept fresher than the numbers (which are read every 6 hours).
 */
export async function commentsTick(now = new Date()): Promise<number> {
  const companyId = maybeCompanyId()
  if (!companyId || !(await isOn('social-studio', companyId)) || !(await isOn('social-connect', companyId))) return 0
  // Only the networks whose comments Metriq reads: the accounts of the others are never read, so left in they
  // would sit at the head of the list for ever and push the ones that are read out of the 200.
  const reads = Object.values(NETS).filter((n) => n.comments).flatMap((n) => n.platforms as string[]) as BrandProfile['platform'][]
  if (!reads.length) return 0
  const due = await prisma.brandProfile.findMany({
    where: {
      platform: { in: reads },
      externalId: { not: null }, connectionId: { not: null }, status: 'ACTIVE', connection: { status: 'OK' },
      brand: { isActive: true, socialOn: true },
      OR: [{ commentsAt: null }, { commentsAt: { lt: new Date(now.getTime() - COMMENTS_EVERY_MIN * 60_000) } }],
    },
    select: { id: true, platform: true },
    orderBy: { commentsAt: { sort: 'asc', nulls: 'first' } },
    take: 200,
  })
  let n = 0
  for (const d of due) {
    if (!netFor(d.platform)?.comments) continue
    if ((await syncComments(d.id)).ok) n++
  }
  return n
}

/**
 * One company: the files someone attached to a comment and then never sent it. They are kept a day (the person
 * may still be writing) and then taken away, rows and bytes.
 */
export async function clearUnsentFiles(now = new Date()): Promise<number> {
  const stale = await prisma.socialCommentFile.findMany({ where: { commentId: null, createdAt: { lt: new Date(now.getTime() - 86400_000) } }, select: { id: true, storedName: true }, take: 500 })
  if (!stale.length) return 0
  await prisma.socialCommentFile.deleteMany({ where: { id: { in: stale.map((s) => s.id) }, commentId: null } })
  // A comment sent in this very moment keeps its file: only the bytes of the rows that are gone go.
  const kept = new Set((await prisma.socialCommentFile.findMany({ where: { id: { in: stale.map((s) => s.id) } }, select: { id: true } })).map((r) => r.id))
  const gone = stale.filter((s) => !kept.has(s.id))
  await removeStored(gone.map((s) => s.storedName))
  return gone.length
}

export function startSocialSync(): void {
  cron.schedule('17 * * * *', () => {
    runTracked('social-sync', () => forEachCompany(async () => {
      // Each of the three runs whatever became of the one before it; a failed read of the numbers is still told
      // to the job's record afterwards.
      let failed: unknown = null
      await syncTick().catch((e) => { failed = e ?? new Error('The numbers could not be read') })
      await commentsTick().catch((e) => console.error('[social-engage]', e))
      await clearUnsentFiles().catch((e) => console.error('[social-files]', e))
      if (failed) throw failed
    })).catch((e) => console.error('[social-sync]', e))
  })
}
