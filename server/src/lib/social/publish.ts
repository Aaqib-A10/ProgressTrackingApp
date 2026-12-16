import cron from 'node-cron'
import { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import { forEachCompany } from '../company'
import { runTracked } from '../health/jobs'
import { isOn } from '../flags'
import { maybeCompanyId } from '../tenancy'
import { pmNotify, trunc } from '../pm/pmNotify'
import { NETWORKS } from './out'
import { NetError, netFor, type PublishJob, type PublishMedia } from './net'
import { keyFor, markExpired } from './connect'
import { mediaType, mediaUrl, storedPath } from './media'
import { checkTarget, isImage, isVideo, kindOf, readOptions, stops, textFor, type RuleFile, type RulePost, type RuleTarget } from './rules'
import { expand } from './suite'

/**
 * Posting from Metriq. A scheduled post goes out at its time to every account marked "Metriq posts it":
 * each account on its own, so one that fails does not hold back the others, and what a network refused is
 * kept on the post in the network's own words until someone sends it again. The accounts a person posts to
 * by hand get a reminder at the same time. A post is published when every account Metriq posts to is out
 * and no account is left to do by hand.
 *
 * What Metriq does not send: a post changed after it was approved (it waits until the change is approved),
 * and a post whose time passed more than LATE_HOURS ago without a send (the server was stopped, the switch
 * was off, the post was archived and brought back): that one is marked not posted, and a person decides.
 *
 * States of an account of a post (SocialPostTarget.publishState):
 *   nothing -> WAITING (scheduled) -> SENDING (being sent now) -> SENT | FAILED; FAILED -> WAITING (sent again).
 */

export const MAX_TRIES = 3
/** A send that never reported back (the server stopped in the middle) is given up after this long. */
export const STUCK_MINUTES = 45
/** How long after its time a post still goes out by itself. Later than this a person sends it, or not. */
export const LATE_HOURS = 3
/** Sends that may run side by side (each minute starts one; a long video upload does not hold the others back). */
const SENDERS = 3

const TARGET_INCLUDE = {
  profile: { select: { id: true, platform: true, handle: true, externalId: true, externalName: true, tokenBox: true, connectionId: true, status: true } },
  post: { include: { assets: { orderBy: [{ round: 'desc' }, { position: 'asc' }] }, brand: { select: { id: true, name: true, slug: true, isActive: true, socialOn: true } } } },
} satisfies Prisma.SocialPostTargetInclude
type TargetRow = Prisma.SocialPostTargetGetPayload<{ include: typeof TARGET_INCLUDE }>
type AssetRow = TargetRow['post']['assets'][number]

const linkOf = (slug: string, postId: string) => `/app/social/p/${encodeURIComponent(slug)}?post=${encodeURIComponent(postId)}`
const accountName = (p: { platform: string; handle: string | null; externalName?: string | null }) => `${NETWORKS[p.platform]?.label ?? p.platform}${p.handle || p.externalName ? ` (${p.handle || p.externalName})` : ''}`

/** The files of a post that go out: the kept files of its newest round in their order, and its cover. */
export type FileRow = Pick<AssetRow, 'id' | 'round' | 'position' | 'name' | 'storedName' | 'mimeType' | 'size' | 'role' | 'width' | 'height' | 'durationMs' | 'altText' | 'createdAt'>
export function filesOf<T extends FileRow>(assets: T[]): { files: T[]; cover: T | null } {
  const media = assets.filter((a) => a.role !== 'COVER')
  const latest = media.length ? Math.max(...media.map((a) => a.round)) : 0
  const files = media.filter((a) => a.round === latest && a.storedName).sort((a, b) => a.position - b.position)
  const cover = assets.filter((a) => a.role === 'COVER' && a.storedName).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
  return { files, cover }
}

const ruleFile = (a: Pick<AssetRow, 'id' | 'name' | 'mimeType' | 'size' | 'width' | 'height' | 'durationMs'>): RuleFile => ({ id: a.id, name: a.name, mime: mediaType(a.name) ?? a.mimeType ?? '', size: a.size, width: a.width, height: a.height, durationMs: a.durationMs })

export function rulePost(post: Pick<TargetRow['post'], 'title' | 'format' | 'caption' | 'hashtags' | 'link'>, assets: FileRow[], vars?: Record<string, string>): RulePost {
  const { files, cover } = filesOf(assets)
  return { title: post.title, format: post.format, caption: post.caption ?? '', hashtags: post.hashtags ?? '', link: post.link, files: files.map(ruleFile), cover: cover ? ruleFile(cover) : null, ...(vars ? { vars } : {}) }
}

/** A project's variables, by name in small letters (lib/social/suite.ts). */
export async function varsOf(brandId: string): Promise<Record<string, string>> {
  const rows = await prisma.socialSnippet.findMany({ where: { brandId, kind: 'VARIABLE' }, select: { name: true, body: true } })
  const out: Record<string, string> = {}
  for (const r of rows) out[r.name.toLowerCase()] = r.body
  return out
}

export const ruleTarget = (t: { profileId: string; caption: string | null; options: unknown; auto: boolean; profile: { platform: string; externalId: string | null; connectionId: string | null } }): RuleTarget =>
  ({ accountId: t.profileId, platform: t.profile.platform, caption: t.caption, options: readOptions(t.options), connected: !!t.profile.externalId && !!t.profile.connectionId, auto: t.auto })

function media(a: FileRow): PublishMedia {
  const mime = mediaType(a.name) ?? a.mimeType ?? 'application/octet-stream'
  return { url: mediaUrl(a), path: storedPath(a.storedName!), name: a.name, mime, size: a.size, width: a.width, height: a.height, durationMs: a.durationMs, altText: a.altText, video: isVideo({ mime, name: a.name }) }
}

function jobOf(t: TargetRow, vars: Record<string, string>): PublishJob {
  const rp = rulePost(t.post, t.post.assets, vars)
  const rt = ruleTarget(t)
  const { files, cover } = filesOf(t.post.assets)
  return {
    kind: kindOf(rp, rt), text: textFor(rp, rt), link: rt.options.link ?? t.post.link, title: (rt.options.title ?? t.post.title) || null,
    media: files.map(media), cover: cover && isImage({ mime: mediaType(cover.name) ?? '', name: cover.name }) ? media(cover) : null,
    firstComment: t.post.firstComment ? expand(t.post.firstComment, vars) : t.post.firstComment, options: rt.options, step: stepOf(t.step),
  }
}

/** notBefore: not sent before then. data: where a send of several steps stands. mayBeOut: it failed in a way that may have posted it all the same. */
type StepBox = { notBefore?: number; data?: Record<string, unknown> | null; mayBeOut?: boolean }
const box = (raw: unknown): StepBox => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as StepBox) : {})
const stepOf = (raw: unknown): Record<string, unknown> | null => box(raw).data ?? null
/** Half way through being posted: Metriq is sending it, or the network holds the file already and works on it. */
export const midSend = (t: { publishState: string | null; step: unknown }): boolean => t.publishState === 'SENDING' || (t.publishState === 'WAITING' && !!stepOf(t.step))
/** It failed in a way that may have posted it: only a person who has looked at the account sends it again. */
export const mayBeOut = (t: { publishState: string | null; step: unknown }): boolean => t.publishState === 'FAILED' && box(t.step).mayBeOut === true

/** Who a post's sending is reported to and done in the name of: whoever scheduled it, else its owner. */
async function schedulerOf(postId: string, fallback: (string | null)[]): Promise<string | null> {
  const e = await prisma.socialPostEvent.findFirst({ where: { postId, type: 'SCHEDULED' }, orderBy: { at: 'desc' }, select: { actorId: true } })
  return e?.actorId ?? fallback.find((x): x is string => !!x) ?? null
}

async function event(t: TargetRow, type: string, actorId: string | null, note: string | null, data?: Prisma.InputJsonValue): Promise<void> {
  if (!actorId) return
  await prisma.socialPostEvent.create({ data: { brandId: t.post.brandId, postId: t.postId, postTitle: t.post.title, type, actorId, subjectId: null, note, ...(data !== undefined ? { data } : {}) } })
}

/** After an account went out: is the whole post out now? */
export async function settle(postId: string, actorId: string | null): Promise<void> {
  const post = await prisma.socialPost.findUnique({ where: { id: postId }, include: { targets: { include: { profile: { select: { platform: true, handle: true, externalName: true } } } }, brand: { select: { name: true, slug: true } } } })
  if (!post || post.stage !== 'SCHEDULED') return
  const mine = post.targets.filter((t) => t.auto)
  // Out: sent by Metriq, or posted by a person who gave its link (an account Metriq was to post, done by hand).
  const out = (t: (typeof mine)[number]) => t.publishState === 'SENT' || (!t.publishState && !!t.publishedUrl)
  if (!mine.some((t) => t.publishState === 'SENT') || mine.some((t) => !out(t))) return
  const byHand = post.targets.filter((t) => !t.auto && !t.publishedUrl)
  const people = [post.ownerId, post.approvedById, actorId]
  if (byHand.length) {
    await pmNotify({ userIds: people, actorId: null, type: 'SOCIAL_POST_UPDATE', title: 'Post is out, some accounts are yours', body: `"${trunc(post.title, 80)}" is out on ${mine.map((t) => accountName(t.profile)).join(', ')}. Still to post by hand: ${byHand.map((t) => accountName(t.profile)).join(', ')}.`, link: linkOf(post.brand.slug, post.id) }).catch(() => undefined)
    return
  }
  const at = new Date()
  const done = await prisma.socialPost.updateMany({ where: { id: post.id, stage: 'SCHEDULED', archivedAt: null }, data: { stage: 'PUBLISHED', publishedAt: at } })
  if (!done.count) return
  if (actorId) await prisma.socialPostEvent.create({ data: { brandId: post.brandId, postId: post.id, postTitle: post.title, type: 'PUBLISHED', actorId, note: 'Posted by Metriq', data: { auto: true } } })
  await pmNotify({ userIds: people, actorId: null, type: 'SOCIAL_POST_UPDATE', title: 'Post published', body: `Metriq posted "${trunc(post.title, 80)}" on ${mine.map((t) => accountName(t.profile)).join(', ')}.`, link: linkOf(post.brand.slug, post.id) }).catch(() => undefined)
}

/** Send one account of a post now, if it is waiting. Never throws. */
export async function sendTarget(targetId: string, now = new Date()): Promise<'SENT' | 'FAILED' | 'WAITING' | 'SKIPPED'> {
  // Taken by one sender only: two servers, or a tick and a "send now", cannot both post it.
  const claimed = await prisma.socialPostTarget.updateMany({ where: { id: targetId, publishState: 'WAITING', auto: true }, data: { publishState: 'SENDING', claimedAt: now, attempts: { increment: 1 } } })
  if (!claimed.count) return 'SKIPPED'
  const t = await prisma.socialPostTarget.findUniqueOrThrow({ where: { id: targetId }, include: TARGET_INCLUDE })
  const actorId = await schedulerOf(t.postId, [t.post.ownerId, t.post.createdById])
  const who = accountName(t.profile)
  const back = (data: Prisma.SocialPostTargetUpdateInput) => prisma.socialPostTarget.update({ where: { id: t.id }, data: { claimedAt: null, ...data } })

  // The network took the file already and brings the post out on its own (a Facebook reel): whatever happened
  // to the post in Metriq since, the send is finished, so what is out is also written down as out.
  const going = stepOf(t.step)?.accepted === true
  // The post was taken back, archived or its project closed while it waited: it does not go out.
  if (!going && (t.post.stage !== 'SCHEDULED' || t.post.archivedAt || !t.post.brand.isActive || !t.post.brand.socialOn)) { await back({ publishState: null, step: Prisma.DbNull, attempts: { decrement: 1 } }); return 'SKIPPED' }
  // Changed after it was approved: it waits until whoever approves has seen the change.
  if (!going && t.post.changedAfterApproval) { await back({ publishState: 'WAITING', attempts: { decrement: 1 } }); return 'SKIPPED' }

  const fail = async (words: string, e?: unknown, perhapsOut = false) => {
    const text = words.slice(0, 1000)
    await back({ publishState: 'FAILED', publishError: text, ...(perhapsOut ? { step: { mayBeOut: true } } : {}) })
    await event(t, 'SEND_FAILED', actorId, `${who}: ${trunc(text, 300)}`, { accountId: t.profileId })
    if (e instanceof NetError && e.reconnect && t.profile.connectionId) await markExpired(t.profile.connectionId, text)
    await pmNotify({
      userIds: [t.post.ownerId, actorId], actorId: null, type: 'SOCIAL_POST_UPDATE', title: `Not posted on ${who}`,
      body: `"${trunc(t.post.title, 80)}" did not go out on ${who}. ${NETWORKS[t.profile.platform]?.label ?? 'The network'} said: ${trunc(text, 240)}${e instanceof NetError && e.reconnect ? ' Connect the account again in the project settings, then send the post again.' : ''}`,
      link: linkOf(t.post.brand.slug, t.postId),
    }).catch(() => undefined)
    return 'FAILED' as const
  }

  let result: Awaited<ReturnType<NonNullable<ReturnType<typeof netFor>>['publish']>>
  try {
    const vars = await varsOf(t.post.brandId)
    const net = netFor(t.profile.platform)
    if (!net) return await fail('Metriq does not post to this kind of account')
    if (!going) {
      if (t.profile.status !== 'ACTIVE') return await fail('This account is paused in the project settings. Set it back to "In use", then send the post again.')
      const refused = stops(checkTarget(rulePost(t.post, t.post.assets, vars), ruleTarget(t)))
      if (refused.length) return await fail(refused.map((p) => p.message).join(' · '))
    }
    // Renewing the key posts nothing: when that fails it is tried again, never taken for a post that may be out.
    const key = await keyFor(t.profile).catch((e) => { if (e instanceof NetError) e.unsure = false; throw e })
    result = await net.publish(key, jobOf(t, vars))
  } catch (e) {
    const words = e instanceof Error ? e.message : 'The post could not be sent'
    // The network was busy and refused: try again shortly, a few times, before saying it failed. When nobody
    // knows whether it took the post (no answer came, its own side broke), a second try could post it twice.
    if (e instanceof NetError && e.unsure) return await fail(`${words.replace(/[.\s]+$/, '')}. The post may be out all the same: look at the account before sending it again.`, e, true)
    if (e instanceof NetError && e.again && t.attempts < MAX_TRIES) {
      await back({ publishState: 'WAITING', step: { notBefore: Math.max(now.getTime(), Date.now()) + t.attempts * 2 * 60_000, data: (stepOf(t.step) ?? null) as Prisma.InputJsonObject | null } as Prisma.InputJsonObject })
      return 'WAITING'
    }
    if (!(e instanceof NetError)) { console.error('[social-publish]', e); return await fail('Metriq could not send it (a fault on its own side, not the network\'s). Send it again; if it happens twice, tell whoever runs Metriq.') }
    return await fail(words, e)
  }

  if (!result.done) {
    await back({ publishState: 'WAITING', attempts: { decrement: 1 }, step: { notBefore: Math.max(now.getTime(), Date.now()) + result.retryInMs, data: result.step as Prisma.InputJsonObject } })
    return 'WAITING'
  }
  // The network took it: it is out. Nothing that goes wrong from here on may say it was not posted (someone
  // would send it a second time). If even this cannot be written down, the account stays "being posted" and is
  // given up later with the words "the post may be out".
  const but = [result.commentError ? `the first comment was refused: ${result.commentError}` : '', result.coverError ? `the cover was refused: ${result.coverError}` : ''].filter(Boolean)
  const sent = { publishState: 'SENT', externalId: result.externalId, publishedUrl: result.url ?? t.publishedUrl, publishedAt: new Date(), publishError: but.length ? `It is out, but ${but.join('; ')}`.slice(0, 1000) : null, step: Prisma.DbNull } satisfies Prisma.SocialPostTargetUpdateInput
  for (let tries = 0; ; tries++) {
    try { await back(sent); break } catch (e) {
      if (tries >= 2) { console.error('[social-publish] sent, but not written down', t.id, e); return 'SENT' }
      await new Promise((r) => setTimeout(r, 500 * (tries + 1)))
    }
  }
  try {
    await event(t, 'SENT', actorId, who, { accountId: t.profileId, url: result.url })
    await settle(t.postId, actorId)
  } catch (e) { console.error('[social-publish] sent; the history or the stage was not updated', t.id, e) }
  return 'SENT'
}

/** sendTarget, for callers that go on to the next account whatever happens to this one. */
const sendSafely = (id: string, now?: Date) => sendTarget(id, now).catch((e) => { console.error('[social-publish]', id, e); return 'FAILED' as const })

/** One company: send what is due, give up what got stuck, remind who posts by hand. Says how many went out. */
export async function publishTick(now = new Date()): Promise<number> {
  const companyId = maybeCompanyId()
  if (!companyId || !(await isOn('social-studio', companyId))) return 0
  // A round can take a while (a large video): what is written down as "now" moves on with the clock.
  const started = Date.now()
  const at = () => new Date(now.getTime() + (Date.now() - started))
  await giveUpStuck(now)
  // Posting from Metriq is switched off: nothing goes out and nothing is given up as late. People are still told when it is time.
  const sent = (await isOn('social-publish', companyId)) ? await sendDue(now, at) : 0
  await remindByHand(now)
  return sent
}

async function giveUpStuck(now: Date): Promise<void> {
  // A send cut off in the middle: nobody knows whether it went out, so it is not sent twice.
  const stuck = await prisma.socialPostTarget.findMany({ where: { publishState: 'SENDING', claimedAt: { lt: new Date(now.getTime() - STUCK_MINUTES * 60_000) } }, include: TARGET_INCLUDE })
  for (const t of stuck) {
    const done = await prisma.socialPostTarget.updateMany({ where: { id: t.id, publishState: 'SENDING', claimedAt: t.claimedAt }, data: { publishState: 'FAILED', claimedAt: null, step: { mayBeOut: true }, publishError: 'Metriq was stopped while it was sending this. Look at the account first: the post may be out. If it is, mark it published with its link; if not, send it again.' } })
    if (done.count) await pmNotify({ userIds: [t.post.ownerId], actorId: null, type: 'SOCIAL_POST_UPDATE', title: `Check ${accountName(t.profile)}`, body: `Metriq was stopped while posting "${trunc(t.post.title, 80)}". Look at the account before sending it again.`, link: linkOf(t.post.brand.slug, t.postId) }).catch(() => undefined)
  }
}

async function sendDue(now: Date, at: () => Date): Promise<number> {
  // Too late to go out by itself: the time passed long ago and no send was ever started (the server was
  // stopped, posting was switched off, the post sat in the archive and was brought back). A person looks at it and decides.
  const late = await prisma.socialPostTarget.findMany({
    where: { publishState: 'WAITING', auto: true, post: { stage: 'SCHEDULED', archivedAt: null, scheduledAt: { lt: new Date(now.getTime() - LATE_HOURS * 3600_000) } } },
    include: TARGET_INCLUDE,
    take: 100,
  })
  for (const t of late) {
    const b = box(t.step)
    if (b.data) continue // started at the network: it is finished
    // Asked for by a person, or put back after a busy network: the hours count from then.
    if (now.getTime() - Math.max(t.post.scheduledAt!.getTime(), b.notBefore ?? 0) <= LATE_HOURS * 3600_000) continue
    const hours = Math.floor((now.getTime() - t.post.scheduledAt!.getTime()) / 3600_000)
    const why = t.post.changedAfterApproval
      ? 'It was changed after it was approved, and the change was not approved in time. Approve the changes, then send it again.'
      : `Its time passed ${hours} hours ago and Metriq had not sent it (it was stopped, posting was switched off, or the post was in the archive). Send it again to post it now, or mark it published with its link if it is already out.`
    // Only as it was read: a round next to this one may have started sending it meanwhile.
    const done = await prisma.socialPostTarget.updateMany({ where: { id: t.id, publishState: 'WAITING', claimedAt: null, step: t.step === null ? { equals: Prisma.DbNull } : { equals: t.step as Prisma.InputJsonValue } }, data: { publishState: 'FAILED', publishError: why, step: Prisma.DbNull } })
    if (!done.count) continue
    await event(t, 'SEND_FAILED', await schedulerOf(t.postId, [t.post.ownerId, t.post.createdById]), `${accountName(t.profile)}: ${trunc(why, 300)}`, { accountId: t.profileId }).catch(() => undefined)
    await pmNotify({ userIds: [t.post.ownerId, await schedulerOf(t.postId, [])], actorId: null, type: 'SOCIAL_POST_UPDATE', title: `Not posted on ${accountName(t.profile)}`, body: `"${trunc(t.post.title, 80)}" did not go out. ${why}`, link: linkOf(t.post.brand.slug, t.postId) }).catch(() => undefined)
  }

  // Held: due, but changed after it was approved. Said once, to whoever owns, scheduled and approved it.
  const held = await prisma.socialPostTarget.findMany({
    where: { publishState: 'WAITING', auto: true, remindedAt: null, post: { stage: 'SCHEDULED', archivedAt: null, changedAfterApproval: true, scheduledAt: { lte: now }, brand: { isActive: true, socialOn: true } } },
    select: { id: true, postId: true, post: { select: { title: true, ownerId: true, approvedById: true, brand: { select: { slug: true } } } } },
    take: 200,
  })
  for (const postId of new Set(held.map((t) => t.postId))) {
    const list = held.filter((t) => t.postId === postId)
    const marked = await prisma.socialPostTarget.updateMany({ where: { id: { in: list.map((t) => t.id) }, remindedAt: null }, data: { remindedAt: now } })
    if (!marked.count) continue
    const p = list[0].post
    await pmNotify({ userIds: [p.ownerId, p.approvedById, await schedulerOf(postId, [])], actorId: null, type: 'SOCIAL_POST_UPDATE', title: 'Not posted yet: changed after approval', body: `"${trunc(p.title, 80)}" is due, but it was changed after it was approved, so Metriq holds it. Approve the changes and it goes out (within ${LATE_HOURS} hours of its time).`, link: linkOf(p.brand.slug, postId) }).catch(() => undefined)
  }

  const due = await prisma.socialPostTarget.findMany({
    where: { publishState: 'WAITING', auto: true, post: { stage: 'SCHEDULED', archivedAt: null, changedAfterApproval: false, scheduledAt: { lte: now } } },
    select: { id: true, step: true },
    orderBy: { post: { scheduledAt: 'asc' } },
    take: 100,
  })
  let sent = 0
  for (const d of due) {
    if ((box(d.step).notBefore ?? 0) > at().getTime()) continue
    if ((await sendSafely(d.id, at())) === 'SENT') sent++
  }
  return sent
}

async function remindByHand(now: Date): Promise<void> {
  // The accounts a person posts to: one message at the time, for the post as a whole.
  const byHand = await prisma.socialPostTarget.findMany({
    where: { auto: false, remindedAt: null, publishedUrl: null, post: { stage: 'SCHEDULED', archivedAt: null, scheduledAt: { lte: now, gt: new Date(now.getTime() - 24 * 3600_000) }, brand: { isActive: true, socialOn: true } } },
    include: { profile: { select: { platform: true, handle: true, externalName: true } }, post: { select: { id: true, title: true, ownerId: true, createdById: true, brand: { select: { slug: true } } } } },
    take: 200,
  })
  const posts = new Map<string, typeof byHand>()
  for (const t of byHand) posts.set(t.postId, [...(posts.get(t.postId) ?? []), t])
  for (const [postId, list] of posts) {
    const marked = await prisma.socialPostTarget.updateMany({ where: { id: { in: list.map((t) => t.id) }, remindedAt: null }, data: { remindedAt: now } })
    if (!marked.count) continue
    const p = list[0].post
    await pmNotify({ userIds: [p.ownerId ?? p.createdById, await schedulerOf(postId, [])], actorId: null, type: 'SOCIAL_POST_UPDATE', title: 'Time to post', body: `"${trunc(p.title, 80)}" is due now on ${list.map((t) => accountName(t.profile)).join(', ')}. Post it, then mark it published with its link.`, link: linkOf(p.brand.slug, postId) }).catch(() => undefined)
  }
}

/** Send a post's waiting accounts right away (someone pressed "Post now" or "Send again"). */
export async function sendPostNow(postId: string): Promise<void> {
  const companyId = maybeCompanyId()
  if (!companyId || !(await isOn('social-studio', companyId)) || !(await isOn('social-publish', companyId))) return
  const rows = await prisma.socialPostTarget.findMany({ where: { postId, publishState: 'WAITING', auto: true }, select: { id: true } })
  for (const r of rows) await sendSafely(r.id)
}

// Every account is taken by one sender only (see sendTarget), so a few rounds may run side by side: a long
// upload in one company does not make every other company's posts wait for it.
let running = 0
export function startSocialPublisher(): void {
  cron.schedule('* * * * *', () => {
    if (running >= SENDERS) return
    running++
    runTracked('social-publish', () => forEachCompany(() => publishTick())).catch((e) => console.error('[social-publish]', e)).finally(() => { running-- })
  })
}
