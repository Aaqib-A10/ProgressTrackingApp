import type { Request, Response } from 'express'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { prisma } from '../lib/prisma'
import { HOME_COMPANY_ID } from '../lib/company'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError } from '../lib/pm/access'
import { piecesComplete, takePiece } from '../lib/pieces'
import { parse } from '../lib/pm/http'
import { recordActivity } from '../lib/audit'
import { isOn } from '../lib/flags'
import { runAsCompany, runAsSystem } from '../lib/tenancy'
import { companyFileName, ensureFolderFor } from '../lib/companyFiles'
import { BLOCKED_EXT, FILES_DIR, MAX_BIG_FILE_BYTES, PIECE_BYTES, cleanName, extOf, removeStored } from '../lib/pm/files'
import { loadSocial, loadSocialById, needManage, needWork, socialMe, socialMeFor, type SocialCtx, type SocialMe } from '../lib/social/access'
import { NETS, NetError, netOf, type NetAccount } from '../lib/social/net'
import { ADD_ALL_MAX, APP_URL, STATE_COOKIE, addAll, autoLink, connectionFor, linkAccount, makeState, mayUse, netAccounts, readState, redirectUri, refreshKeys, sameAccount, saveConnection, seesProject, unlinkAccount } from '../lib/social/connect'
import { appFor, appsOf, mayChangeApp, removeApp as takeAppOut, saveApp, type OwnApp } from '../lib/social/apps'
import { syncAccount } from '../lib/social/sync'
import { analyticsCsv, analyticsReport } from '../lib/social/analytics'
import { NETWORKS, isSocialAccount, periodOf } from '../lib/social/out'
import { mediaOpen, mediaType, storedPath } from '../lib/social/media'
import { postDetail } from '../lib/social/read'
import { addAsset, assetCtx, flagChanged, measured, needEdit, needQuiet, nextSlot, postCtx, tellChanged } from './socialPostsController'

/**
 * /api/social: connecting the accounts of a project to their network, reading their numbers now, the
 * analytics, and the parts of a post's files the networks need (large videos sent in pieces, the address a
 * network fetches a file from, alt text, the file as it was before a crop).
 */

async function connectOn(me: SocialMe): Promise<void> {
  if (!(await isOn('social-connect', me.companyId))) throw new HttpError(404, 'Connecting accounts is switched off for this company')
}

// ---------- what can be connected, and what is ----------

/** GET /api/social/connect/setup: the networks Metriq signs in to and the sign-ins this person may use. */
export async function setup(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const on = await isOn('social-connect', me.companyId)
  const rows = on ? await prisma.socialConnection.findMany({ where: { companyId: me.companyId }, include: { connectedBy: { select: { id: true, name: true } }, _count: { select: { profiles: true } } }, orderBy: { createdAt: 'asc' } }) : []
  const own = on ? await appsOf(me.companyId) : new Map<string, OwnApp>()
  res.json({
    on,
    publish: await isOn('social-publish', me.companyId),
    networks: Object.values(NETS).map((n) => {
      const mine = own.get(n.key)
      const server = !!n.serverApp()
      return {
        key: n.key, label: n.label, platforms: n.platforms, ready: !!mine || server,
        // Whose app keys are in use: the company's own, typed in Metriq, or the server's.
        keys: mine ? 'COMPANY' : server ? 'SERVER' : null,
        // What goes into the network's developer app: the address it sends people back to and the permissions
        // Metriq asks for. And what the network calls its two keys.
        redirect: redirectUri(n), scopes: n.scopes, names: n.keyNames,
        // The company's own app: its id (it is in every sign-in address anyway) and who entered it. Never the secret.
        app: mine ? { id: mine.appId, configId: mine.configId, by: mine.setBy, at: mine.updatedAt, canChange: mayChangeApp(me, mine) } : null,
        // For whoever runs the server (a Super Admin of the company that runs Metriq, not of a customer): the names of the lines its .env can hold instead.
        ...(me.role === 'SUPER_ADMIN' && me.companyId === HOME_COMPANY_ID ? { env: n.env } : {}),
      }
    }),
    connections: rows.filter((c) => mayUse(me, c)).map((c) => ({
      id: c.id, network: c.network, label: netOf(c.network)?.label ?? c.network, name: c.name, status: c.status, error: c.status === 'OK' ? null : (c.lastError ?? 'Sign in again'),
      expiresAt: c.refreshBox || c.network === 'META' ? null : c.expiresAt, by: c.connectedBy, mine: c.connectedById === me.id, accounts: c._count.profiles, since: c.createdAt,
    })),
  })
}

/** POST /api/social/projects/:slug/connect/:network: where to send the browser to sign in. */
export async function start(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  await connectOn(me)
  const ctx = await loadSocial(me, req.params.slug)
  needManage(ctx)
  if (!ctx.brand.isActive) throw new HttpError(409, 'This project is archived')
  const net = netOf(String(req.params.network || '').toUpperCase())
  if (!net) throw new HttpError(404, 'Metriq does not connect to that network')
  const app = await appFor(me.companyId, net)
  if (!app) throw new HttpError(409, `${net.label} is not set up yet: press "Set up" under Accounts and enter the keys of its developer app`)
  const { state, nonce } = makeState(me, ctx.brand.id, net.key)
  res.cookie(STATE_COOKIE, nonce, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 10 * 60_000, path: '/api/social/connect' })
  res.json({ url: net.authUrl(app, state, redirectUri(net)) })
}

const appBody = z.object({ appId: z.string().trim().min(1).max(200), secret: z.string().max(500).nullish(), configId: z.string().max(60).nullish() })

/** The network of an address like /projects/:slug/connect/:network/app, for someone who runs that project. */
async function appScope(req: AuthedRequest) {
  const me = await socialMe(req)
  await connectOn(me)
  const ctx = await loadSocial(me, req.params.slug)
  needManage(ctx)
  const net = netOf(String(req.params.network || '').toUpperCase())
  if (!net) throw new HttpError(404, 'Metriq does not connect to that network')
  if (!ctx.brand.isActive) throw new HttpError(409, 'This project is archived')
  return { me, ctx, net }
}

/**
 * PUT /api/social/projects/:slug/connect/:network/app { appId, secret?, configId? }: the keys of the network's
 * developer app, for the whole company. Whoever runs a social project enters them once; after that "Connect"
 * works for that network in every project. The secret is sealed and never comes back out; left empty it stays
 * as it is (to change the configuration id alone).
 */
export async function setApp(req: AuthedRequest, res: Response): Promise<void> {
  const { me, net } = await appScope(req)
  const saved = await saveApp(me, net, parse(appBody, req.body))
  await recordActivity(me.id, 'social.app.set', 'SocialNetApp', saved.id, { after: { summary: `${saved.fresh ? 'Entered' : 'Changed'} the ${net.label} app keys (app ${saved.appId})` } })
  res.json({ ok: true, checked: saved.checked })
}

/** DELETE /api/social/projects/:slug/connect/:network/app: take the company's own keys out. */
export async function removeApp(req: AuthedRequest, res: Response): Promise<void> {
  const { me, net } = await appScope(req)
  const gone = await takeAppOut(me, net)
  await recordActivity(me.id, 'social.app.remove', 'SocialNetApp', gone.id, { after: { summary: `Took out the ${net.label} app keys` } })
  res.json({ ok: true, ready: gone.left })
}

const backTo = (slug: string | null, q: Record<string, string>): string => {
  const query = new URLSearchParams({ view: 'settings', ...q }).toString()
  return slug ? `${APP_URL()}/app/social/p/${encodeURIComponent(slug)}?${query}` : `${APP_URL()}/app/social?${query}`
}

/**
 * GET /api/social/connect/:network/callback?code=&state= — the network sends the person back here.
 * Not behind the sign-in of Metriq (the network's redirect carries no Metriq session): who it is, and for
 * which project, is in the signed state, and the state only counts in the browser that started it.
 */
export async function callback(req: Request, res: Response): Promise<void> {
  const state = readState(req.query.state, req.cookies?.[STATE_COOKIE])
  res.clearCookie(STATE_COOKIE, { path: '/api/social/connect' })
  const net = netOf(String(req.params.network || '').toUpperCase())
  if (!state || !net || state.network !== net.key) { res.redirect(backTo(null, { connect: 'failed', why: 'The sign-in took too long or was started in another browser: press Connect again' })); return }
  await runAsCompany(state.companyId, async () => {
    let slug: string | null = null
    try {
      const me = await socialMeFor(state.userId, state.companyId)
      await connectOn(me)
      const ctx = await loadSocialById(me, state.brandId)
      slug = ctx.brand.slug
      needManage(ctx)
      if (req.query.error || !req.query.code) {
        const denied = String(req.query.error || '') === 'access_denied' || String(req.query.error || '') === 'user_cancelled_login' || String(req.query.error || '') === 'user_cancelled_authorize'
        res.redirect(backTo(slug, denied ? { connect: 'cancelled' } : { connect: 'failed', why: String(req.query.error_description || req.query.error || 'The network sent nobody back').slice(0, 200) }))
        return
      }
      const app = await appFor(state.companyId, net)
      if (!app) throw new HttpError(409, `${net.label} is not set up any more: its app keys were taken out while you were signing in`)
      const signIn = await net.signIn(app, String(req.query.code), redirectUri(net))
      const connection = await saveConnection(me, net, signIn)
      const theirs = await netAccounts(connection)
      await refreshKeys(connection, theirs)
      const before = await prisma.brandProfile.count({ where: { brandId: ctx.brand.id, connectionId: connection.id } })
      await autoLink(ctx, connection, theirs)
      // Every other page, profile and channel of the sign-in comes in too (one sign-in brings the whole business account).
      // The sign-in itself is done: a page that could not come in is said by the numbers, not as a failed sign-in.
      const spread = await addAll(ctx, connection, theirs).catch((e) => { console.error('[social-connect] add all', e); return null })
      const linked = await prisma.brandProfile.count({ where: { brandId: ctx.brand.id, connectionId: connection.id } })
      // The accounts tied just now (here and in the other projects) get their numbers straight away, so the screen is not empty.
      const fresh = await prisma.brandProfile.findMany({ where: { connectionId: connection.id, syncedAt: null }, select: { id: true }, take: ADD_ALL_MAX })
      // Not waited for: reading a dozen accounts can take longer than the browser waits for this page.
      void (async () => { for (const f of fresh) await syncAccount(f.id) })().catch((e) => console.error('[social-sync]', e))
      await recordActivity(me.id, 'social.connect', 'Brand', ctx.brand.id, { after: { summary: `Signed in to ${net.label} for ${ctx.brand.name}: ${theirs.length} page${theirs.length === 1 ? '' : 's'} found, ${linked} connected here, ${linked - before} of them new${spread?.elsewhere ? `, ${spread.elsewhere} in ${spread.projects.join(', ')}` : ''}` } })
      res.redirect(backTo(slug, { connect: 'ok', network: net.key, id: connection.id, linked: String(linked), added: String(linked - before), found: String(theirs.length), elsewhere: String(spread?.elsewhere ?? 0), projects: (spread?.projects ?? []).join(', ').slice(0, 300) }))
    } catch (e) {
      const why = e instanceof HttpError || e instanceof NetError ? e.message : 'Something went wrong while connecting'
      if (!(e instanceof HttpError) && !(e instanceof NetError)) console.error('[social-connect]', e)
      res.redirect(backTo(slug, { connect: 'failed', why: why.slice(0, 200) }))
    }
  })
}

/** GET /api/social/connections/:id/accounts?project=slug: the pages of a sign-in, and which account of the project each one is. */
export async function connectionAccounts(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  await connectOn(me)
  const c = await connectionFor(me, req.params.id)
  const ctx = await loadSocial(me, String(req.query.project || ''))
  needManage(ctx)
  let theirs: NetAccount[]
  try { theirs = await netAccounts(c) } catch (e) {
    if (e instanceof NetError) throw new HttpError(e.reconnect ? 409 : 502, e.reconnect ? `Sign in to ${netOf(c.network)?.label ?? 'the network'} again: ${e.message}` : e.message)
    throw e
  }
  const tied = await prisma.brandProfile.findMany({ where: { companyId: me.companyId, externalId: { in: theirs.map((t) => t.externalId) } }, select: { id: true, platform: true, externalId: true, brandId: true, brand: { select: { name: true, slug: true } } } })
  const mine = await prisma.brandProfile.findMany({ where: { brandId: ctx.brand.id, status: { not: 'ARCHIVED' } }, select: { id: true, platform: true, handle: true, url: true, externalId: true } })
  // The name of another project is for whoever sees that project.
  const named = new Map<string, boolean>([[ctx.brand.id, true]])
  for (const t of tied) if (!named.has(t.brandId)) named.set(t.brandId, await seesProject(me, t.brandId))
  res.json({
    connection: { id: c.id, network: c.network, name: c.name },
    accounts: theirs.map((t) => {
      const at = tied.find((x) => x.platform === t.platform && x.externalId === t.externalId)
      const guess = at ? null : mine.filter((m) => m.platform === t.platform && !m.externalId && sameAccount(m, t))
      return {
        platform: t.platform, externalId: t.externalId, name: t.name, handle: t.handle, url: t.url, picture: t.picture, followers: t.followers,
        linkedTo: at ? { accountId: at.id, here: at.brandId === ctx.brand.id, project: named.get(at.brandId) ? at.brand.name : null } : null,
        suggest: guess && guess.length === 1 ? guess[0].id : null,
      }
    }),
  })
}

/** POST /api/social/projects/:slug/link { connectionId, platform, externalId, accountId? }: tie a page to an account (or add it as one). */
export async function link(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  await connectOn(me)
  const ctx = await loadSocial(me, req.params.slug)
  needManage(ctx)
  if (!ctx.brand.isActive) throw new HttpError(409, 'This project is archived')
  const d = parse(z.object({ connectionId: z.string().min(1), platform: z.string().min(1), externalId: z.string().min(1), accountId: z.string().nullish() }), req.body)
  const c = await connectionFor(me, d.connectionId)
  let theirs: NetAccount | undefined
  try { theirs = (await netAccounts(c)).find((t) => t.platform === d.platform && t.externalId === d.externalId) } catch (e) {
    if (e instanceof NetError) throw new HttpError(409, e.message)
    throw e
  }
  if (!theirs) throw new HttpError(404, 'That page is not one this sign-in runs any more')
  const profile = await linkAccount(ctx, c, theirs, d.accountId ?? null)
  const read = await syncAccount(profile.id)
  await recordActivity(me.id, 'social.account.link', 'BrandProfile', profile.id, { after: { summary: `Connected ${NETWORKS[theirs.platform]?.label ?? theirs.platform} (${theirs.name}) of ${ctx.brand.name}` } })
  res.status(201).json({ accountId: profile.id, read })
}

/** POST /api/social/projects/:slug/connections/:id/add-all: every page of a sign-in that no account has yet comes into this project. */
export async function linkAll(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  await connectOn(me)
  const ctx = await loadSocial(me, req.params.slug)
  needManage(ctx)
  if (!ctx.brand.isActive) throw new HttpError(409, 'This project is archived')
  const c = await connectionFor(me, req.params.id)
  let theirs: NetAccount[]
  try { theirs = await netAccounts(c) } catch (e) {
    if (e instanceof NetError) throw new HttpError(409, e.reconnect ? `Sign in to ${netOf(c.network)?.label ?? 'the network'} again: ${e.message}` : e.message)
    throw e
  }
  // The accounts typed in the project that are plainly these pages first, so none of them is made twice.
  const before = await prisma.brandProfile.count({ where: { brandId: ctx.brand.id, connectionId: c.id } })
  await autoLink(ctx, c, theirs)
  const spread = await addAll(ctx, c, theirs)
  const added = (await prisma.brandProfile.count({ where: { brandId: ctx.brand.id, connectionId: c.id } })) - before
  const fresh = await prisma.brandProfile.findMany({ where: { connectionId: c.id, syncedAt: null }, select: { id: true }, take: ADD_ALL_MAX })
  void (async () => { for (const f of fresh) await syncAccount(f.id) })().catch((e) => console.error('[social-sync]', e))
  if (added || spread.elsewhere) await recordActivity(me.id, 'social.account.link', 'Brand', ctx.brand.id, { after: { summary: `Added every page of the ${netOf(c.network)?.label ?? c.network} sign-in "${c.name}" to ${ctx.brand.name}: ${added} connected${spread.elsewhere ? `, ${spread.elsewhere} in ${spread.projects.join(', ')}` : ''}` } })
  res.json({ added, found: theirs.length, elsewhere: spread.elsewhere, projects: spread.projects })
}

async function accountCtx(req: AuthedRequest): Promise<{ me: SocialMe; ctx: SocialCtx; profile: { id: string; brandId: string; platform: string; handle: string | null; externalId: string | null; externalName: string | null } }> {
  const me = await socialMe(req)
  const profile = await prisma.brandProfile.findUnique({ where: { id: req.params.id }, select: { id: true, brandId: true, platform: true, handle: true, externalId: true, externalName: true } })
  if (!profile || !isSocialAccount(profile.platform)) throw new HttpError(404, 'Account not found')
  const ctx = await loadSocialById(me, profile.brandId).catch(() => { throw new HttpError(404, 'Account not found') })
  return { me, ctx, profile }
}

/** POST /api/social/accounts/:id/unlink: Metriq stops reading and posting to it; its counts and posts are kept. */
export async function unlink(req: AuthedRequest, res: Response): Promise<void> {
  const { me, ctx, profile } = await accountCtx(req)
  needManage(ctx)
  if (!profile.externalId) throw new HttpError(409, 'This account is not connected')
  await unlinkAccount(profile.id)
  await recordActivity(me.id, 'social.account.unlink', 'BrandProfile', profile.id, { after: { summary: `Disconnected ${NETWORKS[profile.platform]?.label ?? profile.platform} (${profile.externalName ?? profile.handle ?? ''}) of ${ctx.brand.name}` } })
  res.json({ ok: true })
}

/** POST /api/social/accounts/:id/sync: read its followers and posts now. */
export async function syncNow(req: AuthedRequest, res: Response): Promise<void> {
  const { me, ctx, profile } = await accountCtx(req)
  await connectOn(me)
  needWork(ctx)
  if (!profile.externalId) throw new HttpError(409, 'This account is not connected')
  res.json({ read: await syncAccount(profile.id) })
}

/** DELETE /api/social/connections/:id: forget a sign-in. Every account that goes through it is disconnected. */
export async function removeConnection(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const c = await connectionFor(me, req.params.id)
  const tied = await prisma.brandProfile.findMany({ where: { connectionId: c.id }, select: { id: true } })
  for (const t of tied) await unlinkAccount(t.id)
  await prisma.socialConnection.delete({ where: { id: c.id } })
  await recordActivity(me.id, 'social.disconnect', 'SocialConnection', c.id, { after: { summary: `Took out the ${netOf(c.network)?.label ?? c.network} sign-in "${c.name}" (${tied.length} account${tied.length === 1 ? '' : 's'} disconnected)` } })
  res.json({ ok: true, disconnected: tied.length })
}

// ---------- analytics ----------

/** GET /api/social/analytics?from=&to=&project=&network=&account=[&csv=accounts|networks|posts] */
export async function analytics(req: AuthedRequest, res: Response): Promise<void> {
  const me = await socialMe(req)
  const pick = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const asCsv = req.query.csv === 'accounts' || req.query.csv === 'networks' || req.query.csv === 'posts'
  const report = await analyticsReport(me, periodOf(req.query), { project: pick(req.query.project), network: pick(req.query.network), account: pick(req.query.account) }, asCsv)
  const csv = pick(req.query.csv)
  if (csv === 'accounts' || csv === 'networks' || csv === 'posts') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="social-${csv}-${report.period.from}-to-${report.period.to}.csv"`)
    res.send(`\uFEFF${analyticsCsv(report, csv)}`)
    return
  }
  res.json(report)
}

// ---------- a post's files ----------

/**
 * GET /api/social/media/:id/:exp/:sig/:file — a picture or a video of a post, for the network that is about to
 * post it. No sign-in: the address is signed by Metriq, names one file and stops working after a day.
 */
export async function media(req: Request, res: Response): Promise<void> {
  const { id, exp, sig } = req.params
  if (!mediaOpen(id, exp, sig)) { res.status(404).end(); return }
  const asset = await runAsSystem(() => prisma.socialAsset.findUnique({ where: { id }, select: { storedName: true, name: true } }))
  const type = asset ? mediaType(asset.name) : null
  if (!asset?.storedName || !type || !/^(image|video)\//.test(type)) { res.status(404).end(); return }
  res.setHeader('Content-Type', type)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'private, max-age=3600')
  res.sendFile(storedPath(asset.storedName), (err) => { if (err && !res.headersSent) res.status(404).end() })
}

/** PATCH /api/social/assets/:id { altText }: what a screen reader says for the picture. */
export async function updateAsset(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, asset } = await assetCtx(req)
  const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: asset.postId } })
  needEdit(ctx, post)
  await needQuiet(post.id)
  const d = parse(z.object({ altText: z.string().trim().max(1000).nullable() }), req.body)
  await prisma.socialAsset.update({ where: { id: asset.id }, data: { altText: d.altText || null } })
  res.json({ post: await postDetail(ctx.me, post.id) })
}

/** POST /api/social/assets/:id/original: undo the crop, back to the file as it was uploaded. */
export async function restoreOriginal(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, asset } = await assetCtx(req)
  const post = await prisma.socialPost.findUniqueOrThrow({ where: { id: asset.postId } })
  needEdit(ctx, post)
  await needQuiet(post.id)
  if (!asset.originalName) throw new HttpError(409, 'This file is as it was uploaded')
  const full = storedPath(asset.originalName)
  const stat = await fs.stat(full).catch(() => null)
  if (!stat) throw new HttpError(404, 'The file as it was uploaded is no longer on the server')
  const name = `${asset.name.replace(/\.[^.]+$/, '')}.${extOf(asset.originalName) || extOf(asset.name)}`
  const head = Buffer.alloc(Math.min(stat.size, 512 * 1024))
  const fh = await fs.open(full, 'r')
  try { await fh.read(head, 0, head.length, 0) } finally { await fh.close() }
  let flagged = false
  await prisma.$transaction(async (tx) => {
    await tx.socialAsset.update({ where: { id: asset.id }, data: { name, storedName: asset.originalName, originalName: null, crop: null, size: stat.size, mimeType: mediaType(name) ?? asset.mimeType, ...measured({}, name, head) } })
    flagged = await flagChanged(tx, ctx, post, asset.role === 'COVER' ? 'the cover' : 'the creative')
  })
  await removeStored([asset.storedName])
  if (flagged) await tellChanged(ctx, post, asset.role === 'COVER' ? 'the cover' : 'the creative')
  res.json({ post: await postDetail(ctx.me, post.id) })
}

// ---------- a large file (a video), sent in pieces ----------

interface Pending { id: string; userId: string; postId: string; name: string; mime: string; size: number; received: number; pieces: number; tmp: string; lastAt: number; role: 'MEDIA' | 'COVER'; query: Record<string, unknown> }
const uploads = new Map<string, Pending>()
const STALE_MS = 2 * 3600_000

async function sweep(): Promise<void> {
  for (const u of [...uploads.values()]) if (Date.now() - u.lastAt > STALE_MS) { uploads.delete(u.id); await fs.rm(u.tmp, { force: true }).catch(() => undefined) }
}

/** POST /api/social/posts/:id/uploads { name, mime, size, w?, h?, ms? } */
export async function startUpload(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, post } = await postCtx(req)
  needEdit(ctx, post)
  await needQuiet(post.id)
  const b = parse(z.object({ name: z.string().min(1).max(300), mime: z.string().max(120).optional(), size: z.number().int().positive(), w: z.number().int().positive().optional(), h: z.number().int().positive().optional(), ms: z.number().int().positive().optional() }), req.body ?? {})
  if (b.size > MAX_BIG_FILE_BYTES) throw new HttpError(413, 'Files are limited to 250 MB')
  const name = cleanName(b.name, 200) || 'file'
  if (BLOCKED_EXT.has(extOf(name))) throw new HttpError(415, 'That file type is not allowed')
  await nextSlot(post)
  await sweep()
  if ([...uploads.values()].filter((u) => u.userId === ctx.me.id).length >= 5) throw new HttpError(429, 'Too many files being sent at once')
  await fs.mkdir(FILES_DIR, { recursive: true })
  const id = randomUUID()
  const tmp = path.join(FILES_DIR, `part-${id}`)
  await fs.writeFile(tmp, Buffer.alloc(0))
  uploads.set(id, { id, userId: ctx.me.id, postId: post.id, name, mime: mediaType(name) ?? (b.mime || 'application/octet-stream').slice(0, 120), size: b.size, received: 0, pieces: 0, tmp, lastAt: Date.now(), role: 'MEDIA', query: { w: b.w, h: b.h, ms: b.ms } })
  res.status(201).json({ uploadId: id, pieceSize: PIECE_BYTES })
}

function own(req: AuthedRequest): Pending {
  const u = uploads.get(req.params.uploadId)
  if (!u || !req.user || u.userId !== req.user.id) throw new HttpError(404, 'This upload has expired. Please send the file again.')
  return u
}

/** POST /api/social/uploads/:uploadId/piece?index=n — raw bytes, in order. */
export async function uploadPiece(req: AuthedRequest, res: Response): Promise<void> {
  const u = own(req)
  // In order (?index=) or by place (?at=, several pieces at once): lib/pieces.ts.
  res.json({ ok: true, received: await takePiece(u, req.query, req.body) })
}

/** POST /api/social/uploads/:uploadId/finish — the file is complete: it joins the post. */
export async function finishUpload(req: AuthedRequest, res: Response): Promise<void> {
  const u = own(req)
  if (!piecesComplete(u)) throw new HttpError(409, 'The file did not arrive completely. Please send it again.')
  uploads.delete(u.id)
  let storedName: string | null = null
  try {
    req.params.id = u.postId
    const { ctx, post } = await postCtx(req)
    needEdit(ctx, post)
    await needQuiet(post.id)
    storedName = companyFileName(extOf(u.name) || null)
    await ensureFolderFor(FILES_DIR, storedName, u.size)
    // A picture's size in pixels is read from the file itself, as when it comes in one request, so a wrong size cannot
    // be claimed (a video keeps what the browser measured: its size is not at the start of the file).
    let head: Buffer | undefined
    if (/^image\//i.test(u.mime ?? '') || /\.(png|jpe?g|webp|gif|avif|heic|tiff?|bmp)$/i.test(u.name)) {
      head = Buffer.alloc(Math.min(u.size, 512 * 1024))
      const fh = await fs.open(u.tmp, 'r')
      try { await fh.read(head, 0, head.length, 0) } finally { await fh.close() }
    }
    await fs.rename(u.tmp, path.join(FILES_DIR, storedName))
    await addAsset(ctx, post, { name: u.name, storedName, mimeType: u.mime, size: u.size, role: u.role, ...measured(u.query, u.name, head) })
    res.status(201).json({ post: await postDetail(ctx.me, post.id) })
  } catch (e) {
    if (storedName) await removeStored([storedName])
    throw e
  } finally {
    await fs.rm(u.tmp, { force: true }).catch(() => undefined)
  }
}

/** DELETE /api/social/uploads/:uploadId — stop sending. */
export async function cancelUpload(req: AuthedRequest, res: Response): Promise<void> {
  const u = own(req)
  uploads.delete(u.id)
  await fs.rm(u.tmp, { force: true })
  res.status(204).end()
}
