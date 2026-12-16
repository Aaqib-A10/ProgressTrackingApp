import crypto from 'node:crypto'
import { Prisma, type BrandProfile, type ProfilePlatform, type SocialConnection } from '@prisma/client'
import { prisma } from '../prisma'
import { HttpError } from '../pm/access'
import { signText, signedBy } from '../auth'
import { decryptSecret, encryptSecret } from '../leads/inbox'
import { NetError, netFor, netOf, type Linked, type Net, type NetAccount, type NetSignIn } from './net'
import { loadSocialById, type SocialCtx, type SocialMe } from './access'
import { appFor } from './apps'

/**
 * Connecting the accounts of a social project to their network.
 *
 * Someone who runs a project signs in at the network once (Facebook also brings Instagram). Metriq keeps the
 * key sealed, finds the pages and accounts that sign-in runs, and ties each one to the account of the project
 * with the same link or name. From then on Metriq reads the followers and the posts' numbers itself
 * (lib/social/sync.ts) and can post to the account (lib/social/publish.ts).
 *
 * A link alone is not enough for Facebook, Instagram, LinkedIn or YouTube: none of them gives a page's numbers,
 * or lets anyone post, without an admin of the page saying yes once. That yes is the sign-in.
 */

export const APP_URL = () => (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '')

/** Where the network sends the person back to. This exact address is entered in the network's developer app. */
export const redirectUri = (net: Net): string => `${APP_URL()}/api/social/connect/${net.key.toLowerCase()}/callback`

// ---------- the state of a sign-in ----------

export interface ConnectState { userId: string; companyId: string; brandId: string; network: string; nonce: string; exp: number }

const STATE_MINUTES = 10
export const STATE_COOKIE = 'mq_social_connect'

export function makeState(me: SocialMe, brandId: string, network: string): { state: string; nonce: string } {
  const nonce = crypto.randomBytes(16).toString('base64url')
  const body = Buffer.from(JSON.stringify({ userId: me.id, companyId: me.companyId, brandId, network, nonce, exp: Date.now() + STATE_MINUTES * 60_000 } satisfies ConnectState)).toString('base64url')
  return { state: `${body}.${signText('social-connect', body)}`, nonce }
}

/** The state as Metriq made it, or null: changed, too old, or not from the browser that started (the nonce is in its cookie). */
export function readState(state: unknown, cookieNonce: unknown): ConnectState | null {
  const [body, sig] = String(state ?? '').split('.')
  if (!body || !sig || !signedBy('social-connect', body, sig)) return null
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ConnectState
    if (!s.userId || !s.companyId || !s.brandId || !s.network || !s.nonce || typeof s.exp !== 'number' || s.exp < Date.now()) return null
    if (typeof cookieNonce !== 'string' || cookieNonce.length !== s.nonce.length || !crypto.timingSafeEqual(Buffer.from(cookieNonce), Buffer.from(s.nonce))) return null
    return s
  } catch { return null }
}

// ---------- the sign-in kept ----------

export async function saveConnection(me: SocialMe, net: Net, s: NetSignIn): Promise<SocialConnection> {
  const data = {
    name: s.userName.slice(0, 200), tokenBox: await encryptSecret(s.token), refreshBox: s.refresh ? await encryptSecret(s.refresh) : null,
    expiresAt: s.expiresAt, scopes: s.scopes?.slice(0, 2000) ?? null, status: 'OK', lastError: null, connectedById: me.id,
  }
  return prisma.socialConnection.upsert({
    where: { companyId_network_externalId: { companyId: me.companyId, network: net.key, externalId: s.userId } },
    update: data,
    create: { network: net.key, externalId: s.userId, ...data },
  })
}

/** May this person use this sign-in to connect accounts? The one who signed in, and whoever runs every project. */
export const mayUse = (me: SocialMe, c: { connectedById: string }): boolean => c.connectedById === me.id || me.lead

export async function connectionFor(me: SocialMe, id: string): Promise<SocialConnection> {
  const c = await prisma.socialConnection.findFirst({ where: { id, companyId: me.companyId } })
  if (!c || !mayUse(me, c)) throw new HttpError(404, 'That sign-in is not there')
  return c
}

/** The key of a sign-in, renewed first when it is about to run out and the network renews (YouTube: every hour). */
export async function tokenOf(c: SocialConnection): Promise<string> {
  const net = netOf(c.network)
  if (!net) throw new NetError('Metriq does not connect to that network')
  if (c.status !== 'OK') throw new NetError(c.lastError || 'The sign-in ran out: connect again', { reconnect: true })
  const soon = c.expiresAt && c.expiresAt.getTime() < Date.now() + 2 * 60_000
  if (!soon) return decryptSecret(c.tokenBox)
  if (!net.renew || !c.refreshBox) throw new NetError('The sign-in ran out: connect again', { reconnect: true })
  // A fresh key is asked for with the keys of the app the sign-in was made with.
  const app = await appFor(c.companyId, net)
  if (!app) throw new NetError(`${net.label} is not set up any more: its app keys are missing, so the sign-in cannot be renewed`)
  const fresh = await net.renew(app, await decryptSecret(c.refreshBox))
  await prisma.socialConnection.update({ where: { id: c.id }, data: { tokenBox: await encryptSecret(fresh.token), refreshBox: fresh.refresh ? await encryptSecret(fresh.refresh) : c.refreshBox, expiresAt: fresh.expiresAt } })
  return fresh.token
}

/** The sign-in stopped working: say so once, on the sign-in and to the person who made it. */
export async function markExpired(connectionId: string, words: string): Promise<boolean> {
  const done = await prisma.socialConnection.updateMany({ where: { id: connectionId, status: 'OK' }, data: { status: 'EXPIRED', lastError: words.slice(0, 500) } })
  return done.count > 0
}

type LinkedProfile = Pick<BrandProfile, 'id' | 'platform' | 'externalId' | 'tokenBox' | 'connectionId'>

/** The account with the key to use for it. Throws NetError (reconnect) when it is not connected or the key is gone. */
export async function keyFor(p: LinkedProfile): Promise<Linked> {
  if (!p.externalId || !p.connectionId) throw new NetError('This account is not connected', { reconnect: true })
  if (p.tokenBox) return { platform: p.platform, externalId: p.externalId, token: await decryptSecret(p.tokenBox) }
  const c = await prisma.socialConnection.findUnique({ where: { id: p.connectionId } })
  if (!c) throw new NetError('This account is not connected', { reconnect: true })
  return { platform: p.platform, externalId: p.externalId, token: await tokenOf(c) }
}

// ---------- matching and tying ----------

const bare = (s: string) => s.trim().toLowerCase().replace(/^@/, '')
/** A link as people type it, down to what tells accounts apart: no https, no www, no tracking, no trailing slash. */
function address(u: string): string {
  let s = u.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^(www|m|web)\./, '').replace(/#.*$/, '')
  const q = s.indexOf('?')
  if (q >= 0) { const id = /[?&]id=(\d+)/.exec(s.slice(q)); s = s.slice(0, q) + (id ? `?id=${id[1]}` : '') }
  return s.replace(/\/+$/, '')
}

/** Is the project's account (its name and link as someone typed them) this page of the network? */
export function sameAccount(mine: { handle: string | null; url: string | null }, theirs: Pick<NetAccount, 'externalId' | 'name' | 'handle' | 'url'>): boolean {
  const h = mine.handle ? bare(mine.handle) : ''
  if (h && ((theirs.handle && bare(theirs.handle) === h) || bare(theirs.name) === h || theirs.externalId === h)) return true
  if (!mine.url) return false
  const u = address(mine.url)
  if (theirs.url && address(theirs.url) === u) return true
  const parts = u.split(/[/?=&]/).filter(Boolean).slice(1)
  return parts.includes(theirs.externalId.toLowerCase()) || (!!theirs.handle && parts.includes(bare(theirs.handle)))
}

export async function netAccounts(c: SocialConnection): Promise<NetAccount[]> {
  const net = netOf(c.network)
  if (!net) return []
  return net.accounts(await tokenOf(c))
}

/** May this person know the name of that project? (A page tied elsewhere is said so; where, only to who sees that project.) */
export const seesProject = (me: SocialMe, brandId: string): Promise<boolean> => loadSocialById(me, brandId).then(() => true, () => false)

/** Tie an account of a project to a page of the network (or make the account from the page). */
export async function linkAccount(ctx: SocialCtx, c: SocialConnection, theirs: NetAccount, accountId?: string | null): Promise<BrandProfile> {
  // The account asked for, if one was: it has to be an account of this project, of the page's network.
  const asked = accountId ? await prisma.brandProfile.findFirst({ where: { id: accountId, brandId: ctx.brand.id } }) : null
  if (accountId && !asked) throw new HttpError(404, 'That account is not in this project')
  if (asked && asked.platform !== theirs.platform) throw new HttpError(422, 'That is an account of another network')
  // Its counts and posts are the ones of the page it is tied to: it does not change pages without a word.
  if (asked?.externalId && asked.externalId !== theirs.externalId) throw new HttpError(409, `${asked.handle || 'That account'} is connected to ${asked.externalName ?? 'another page'}: disconnect it first, then connect it to ${theirs.name}`)

  // One page is one account: tied to two, its followers and posts would be counted twice and a post would go out on it twice.
  const taken = await prisma.brandProfile.findFirst({
    where: { companyId: ctx.me.companyId, platform: theirs.platform, externalId: theirs.externalId, ...(asked ? { NOT: { id: asked.id } } : {}) },
    select: { id: true, brandId: true, brand: { select: { name: true } } },
  })
  if (taken && taken.brandId !== ctx.brand.id) throw new HttpError(409, `${theirs.name} is already connected in ${(await seesProject(ctx.me, taken.brandId)) ? `the project ${taken.brand.name}` : 'another project of the company'}: disconnect it there first`)
  if (taken && asked) throw new HttpError(409, `${theirs.name} is already connected to another account of this project: disconnect that one first`)

  const link = { connectionId: c.id, externalId: theirs.externalId, externalName: theirs.name.slice(0, 200), tokenBox: theirs.token ? await encryptSecret(theirs.token) : null, linkedAt: new Date(), syncError: null }
  // Two people tying the same page in the same second: the database lets one through.
  const once = <T>(p: Promise<T>): Promise<T> => p.catch((e) => {
    if ((e as { code?: string } | null)?.code === 'P2002') throw new HttpError(409, `${theirs.name} was connected by someone else just now: look at the accounts again`)
    throw e
  })
  // No account asked for and the page is tied in this project already (signed in again): that account gets the fresh key.
  const mine = asked ?? (taken ? await prisma.brandProfile.findFirst({ where: { id: taken.id, brandId: ctx.brand.id } }) : null)
  if (mine) return once(prisma.brandProfile.update({ where: { id: mine.id }, data: { ...link, handle: mine.handle ?? theirs.handle ?? theirs.name, url: mine.url ?? theirs.url, status: mine.status === 'ARCHIVED' ? 'ACTIVE' : mine.status } }))
  return once(prisma.brandProfile.create({ data: { brandId: ctx.brand.id, platform: theirs.platform, handle: theirs.handle ?? theirs.name, url: theirs.url, ownerId: ctx.me.id, ...link } }))
}

/** After a sign-in: tie every account of the project that is plainly one of the pages. Says how many. */
export async function autoLink(ctx: SocialCtx, c: SocialConnection, theirs: NetAccount[]): Promise<number> {
  const net = netOf(c.network)
  if (!net) return 0
  const mine = await prisma.brandProfile.findMany({ where: { brandId: ctx.brand.id, platform: { in: net.platforms }, status: { not: 'ARCHIVED' } } })
  const used = new Set(mine.filter((m) => m.externalId).map((m) => `${m.platform}:${m.externalId}`))
  let n = 0
  for (const m of mine) {
    if (m.externalId) {
      // Signed in again: an account tied before gets its fresh key.
      const again = theirs.find((t) => t.platform === m.platform && t.externalId === m.externalId)
      if (again) { await linkAccount(ctx, c, again, m.id); n++ }
      continue
    }
    const hits = theirs.filter((t) => t.platform === m.platform && !used.has(`${t.platform}:${t.externalId}`) && sameAccount(m, t))
    if (hits.length !== 1) continue
    try { await linkAccount(ctx, c, hits[0], m.id); used.add(`${m.platform}:${hits[0].externalId}`); n++ } catch (e) { if (!(e instanceof HttpError)) throw e }
  }
  return n
}

/** The most accounts one sign-in adds to a project by itself (a business account can run hundreds of pages). */
export const ADD_ALL_MAX = 50

/**
 * After a sign-in (or "Add all" on a sign-in): every page, profile and channel it runs that no account of the
 * company has yet becomes an account of this project, the way Mixpost brings in every page of a business
 * account. Where the project has exactly one typed account of a network that is not connected and the sign-in
 * runs exactly one page of that network at all, the two are the same and are tied together; otherwise each page
 * is a new account (with two pages, which one the typed account means is not known). A page connected in another project stays there. Says how many were added or tied.
 */
export async function addAll(ctx: SocialCtx, c: SocialConnection, theirs: NetAccount[]): Promise<number> {
  const taken = await prisma.brandProfile.findMany({ where: { companyId: ctx.me.companyId, externalId: { in: theirs.map((t) => t.externalId) } }, select: { platform: true, externalId: true } })
  const used = new Set(taken.map((t) => `${t.platform}:${t.externalId}`))
  const left = theirs.filter((t) => !used.has(`${t.platform}:${t.externalId}`))
  const typed = await prisma.brandProfile.findMany({ where: { brandId: ctx.brand.id, externalId: null, status: { not: 'ARCHIVED' } }, select: { id: true, platform: true } })
  let n = 0
  for (const t of left) {
    if (n >= ADD_ALL_MAX) break
    const same = theirs.filter((x) => x.platform === t.platform)
    const mine = typed.filter((m) => m.platform === t.platform)
    try {
      await linkAccount(ctx, c, t, same.length === 1 && mine.length === 1 ? mine[0].id : null)
      n++
    } catch (e) { if (!(e instanceof HttpError)) throw e }
  }
  return n
}

/** After someone signed in again: every account that goes through this sign-in, in any project, gets its fresh key. */
export async function refreshKeys(c: SocialConnection, theirs: NetAccount[]): Promise<void> {
  const tied = await prisma.brandProfile.findMany({ where: { connectionId: c.id, externalId: { not: null } }, select: { id: true, platform: true, externalId: true } })
  for (const t of tied) {
    const now = theirs.find((x) => x.platform === t.platform && x.externalId === t.externalId)
    if (now?.token) await prisma.brandProfile.update({ where: { id: t.id }, data: { tokenBox: await encryptSecret(now.token), syncError: null } })
  }
}

export async function unlinkAccount(profileId: string): Promise<void> {
  await prisma.brandProfile.update({ where: { id: profileId }, data: { connectionId: null, externalId: null, externalName: null, tokenBox: null, linkedAt: null, syncError: null } })
  // What was waiting to go out through it goes back to "post it yourself".
  await prisma.socialPostTarget.updateMany({ where: { profileId, publishState: { in: ['WAITING', 'FAILED'] } }, data: { auto: false, publishState: null, publishError: null, step: Prisma.DbNull } })
  await prisma.socialPostTarget.updateMany({ where: { profileId, auto: true, publishState: null }, data: { auto: false } })
}

/** What a screen may know about how an account is connected (never a key). */
export function linkOut(p: Pick<BrandProfile, 'platform' | 'externalId' | 'externalName' | 'linkedAt' | 'syncedAt' | 'syncError' | 'connectionId'>, connection: { status: string; lastError: string | null; expiresAt: Date | null; refreshBox: string | null } | null | undefined, ready: ReadonlySet<string>) {
  const net = netFor(p.platform as ProfilePlatform)
  return {
    /** Metriq can connect this kind of account at all, and the network's app keys are there (lib/social/apps.ts). */
    network: net ? { key: net.key, label: net.label, ready: ready.has(net.key) } : null,
    connected: !!p.externalId && !!p.connectionId,
    name: p.externalName,
    since: p.linkedAt,
    syncedAt: p.syncedAt,
    error: p.externalId ? (connection && connection.status !== 'OK' ? (connection.lastError || 'The sign-in ran out: connect again') : p.syncError) : null,
    reconnect: !!p.externalId && !!connection && connection.status !== 'OK',
    /** The day the person has to sign in again (a network that does not renew the key by itself). */
    expiresAt: p.externalId && connection?.expiresAt && !connection.refreshBox && !p.platform.match(/^(FACEBOOK|INSTAGRAM)$/) ? connection.expiresAt : null,
  }
}
