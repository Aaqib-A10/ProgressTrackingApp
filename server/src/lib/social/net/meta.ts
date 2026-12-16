import fs from 'node:fs/promises'
import type { ProfilePlatform } from '@prisma/client'
import { call, NetError, said, sleep, type CallInit, type NetAnswer } from './http'
import { num, type Linked, type Net, type NetAccount, type NetComment, type NetCounts, type NetPost, type NetApp, type NetSignIn, type PublishJob, type PublishMedia, type PublishResult } from './types'

/**
 * Facebook Pages and Instagram professional accounts, through Meta's Graph API.
 *
 * One sign-in with Facebook lists the Pages the person runs; an Instagram account comes with the Page it is
 * tied to and is used with that Page's key. A Page's key does not run out while the person stays an admin.
 * Media is never sent as bytes: Meta fetches it from an address of Metriq (PublishMedia.url).
 *
 * The app keys come from the company (typed in Metriq, lib/social/apps.ts) or from the server's .env:
 * META_APP_ID, META_APP_SECRET, and META_LOGIN_CONFIG_ID for an app that signs in with a "Facebook Login for
 * Business" configuration. META_GRAPH_VERSION changes the version (v27.0).
 */

const version = () => process.env.META_GRAPH_VERSION || 'v27.0'
const graph = (path: string) => `https://graph.facebook.com/${version()}/${path.replace(/^\//, '')}`
const serverApp = (): NetApp | null => {
  const id = (process.env.META_APP_ID || '').trim(), secret = (process.env.META_APP_SECRET || '').trim()
  return id && secret ? { id, secret, configId: (process.env.META_LOGIN_CONFIG_ID || '').trim() || null } : null
}

export const META_SCOPES = [
  'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_engagement', 'pages_read_user_content', 'read_insights',
  'instagram_basic', 'instagram_content_publish', 'instagram_manage_comments', 'instagram_manage_insights', 'business_management',
]

type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/** Meta's own words for a refused call, and whether signing in again is what helps. */
export function metaError(a: NetAnswer): NetError {
  const e: Obj = a.json?.error ?? {}
  const code = num(e.code)
  const words = said(e.error_user_msg || e.message || a.text || `Meta answered ${a.status}`)
  // 190: the key is no longer good. 102: the session is gone. Signing in again is what helps, for every account on it.
  const reconnect = code === 190 || code === 102
  // 10 / 200-299: a permission is missing, for this page or this one thing. The sign-in itself is good and the
  // other accounts on it go on being read, so it is not marked as ended: the words say what to do.
  const lacks = code === 10 || (code !== null && code >= 200 && code <= 299)
  // 1, 2: Meta's side failed. 4, 17, 32, 613: too many calls for now. 5xx without a code.
  const again = code === 1 || code === 2 || code === 4 || code === 17 || code === 32 || code === 613 || (code === null && a.status >= 500)
  // "Too many calls" was refused before anything was done; a fault on Meta's side may have come after the work.
  const unsure = code === 1 || code === 2 || (code === null && a.status >= 500)
  const told = lacks ? `${words.replace(/[.\s]+$/, '')}. The sign-in is not allowed to do this: someone with full control of the page signs in again and allows everything Metriq asks for.` : words
  return new NetError(told, { status: a.status, code: e.error_subcode ? `${code}/${e.error_subcode}` : code, reconnect, again, unsure })
}

async function g(path: string, token: string, init: CallInit = {}): Promise<Obj> {
  const post = init.method === 'POST' || init.form !== undefined || init.body !== undefined
  const a = post
    ? await call(graph(path), { ...init, method: 'POST', ...(init.body !== undefined ? { query: { ...(init.query ?? {}), access_token: token } } : { form: { ...(init.form ?? {}), access_token: token } }) })
    : await call(graph(path), { ...init, query: { ...(init.query ?? {}), access_token: token } })
  if (!a.ok || a.json?.error) {
    const e = metaError(a)
    if (!post) e.unsure = false // a read that failed posted nothing
    throw e
  }
  return a.json as Obj
}

/** Like g, but a refused call gives null: for the extras a small page or a missing permission may not have. */
async function soft(path: string, token: string, init: CallInit = {}): Promise<Obj | null> {
  try { return await g(path, token, init) } catch (e) { if (e instanceof NetError && e.reconnect && e.code?.startsWith('190')) throw e; return null }
}

const insight = (rows: Obj[] | undefined, name: string): number | null => {
  const row = rows?.find((r) => r?.name === name)
  if (!row) return null
  if (row.total_value && row.total_value.value !== undefined) return num(row.total_value.value)
  const values: Obj[] = Array.isArray(row.values) ? row.values : []
  if (!values.length) return null
  return num(values[values.length - 1]?.value)
}

// ---------- sign in ----------

function authUrl(app: NetApp, state: string, redirectUri: string): string {
  // An app with "Facebook Login for Business" signs in with a configuration, which holds the permissions and
  // takes no list of them; the classic "Facebook Login" takes the list.
  const asks: Record<string, string> = app.configId ? { config_id: app.configId, override_default_response_type: 'true' } : { scope: META_SCOPES.join(',') }
  const q = new URLSearchParams({ client_id: app.id, redirect_uri: redirectUri, state, response_type: 'code', ...asks })
  return `https://www.facebook.com/${version()}/dialog/oauth?${q.toString()}`
}

/** Does Meta know this app id with this secret? It gives an app its own key only for the right pair. */
async function check(app: NetApp): Promise<void> {
  const a = await call(graph('oauth/access_token'), { query: { client_id: app.id, client_secret: app.secret, grant_type: 'client_credentials' } })
  if (a.ok && a.json?.access_token) return
  const e = metaError(a)
  // "Too many calls for now" says nothing about the keys: it is no answer, not a no (status 0, like a network that was not reached).
  const busy = a.status === 429 || ['4', '17', '32', '613'].includes((e.code ?? '').split('/')[0])
  throw busy ? new NetError(e.message, { again: true }) : e
}

async function signIn(app: NetApp, code: string, redirectUri: string): Promise<NetSignIn> {
  const first = await call(graph('oauth/access_token'), { query: { client_id: app.id, client_secret: app.secret, redirect_uri: redirectUri, code } })
  if (!first.ok || !first.json?.access_token) throw metaError(first)
  // The key of a sign-in lasts an hour or two: swap it for the one that lasts about 60 days. Page keys made from that one do not run out.
  const long = await call(graph('oauth/access_token'), { query: { grant_type: 'fb_exchange_token', client_id: app.id, client_secret: app.secret, fb_exchange_token: first.json.access_token } })
  if (!long.ok || !long.json?.access_token) throw metaError(long)
  const token = String(long.json.access_token)
  const seconds = num(long.json.expires_in)
  const me = await g('me', token, { query: { fields: 'id,name' } })
  const perms = await soft('me/permissions', token)
  const granted = (perms?.data as Obj[] | undefined)?.filter((p) => p.status === 'granted').map((p) => String(p.permission)) ?? null
  return { token, refresh: null, expiresAt: seconds ? new Date(Date.now() + seconds * 1000) : null, scopes: granted ? granted.join(',') : null, userId: String(me.id), userName: String(me.name ?? 'Facebook') }
}

// ---------- the pages and accounts ----------

async function accounts(token: string): Promise<NetAccount[]> {
  const out: NetAccount[] = []
  let after: string | undefined
  for (let page = 0; page < 10; page++) {
    const r = await g('me/accounts', token, { query: { fields: 'id,name,link,username,access_token,followers_count,fan_count,picture{url},instagram_business_account{id,username,name,followers_count,profile_picture_url}', limit: 100, after } })
    for (const p of (r.data as Obj[] | undefined) ?? []) {
      const key = p.access_token ? String(p.access_token) : null
      out.push({ platform: 'FACEBOOK', externalId: String(p.id), name: String(p.name ?? 'Page'), handle: p.username ? String(p.username) : null, url: p.link ? String(p.link) : `https://www.facebook.com/${p.id}`, picture: p.picture?.data?.url ?? null, followers: num(p.followers_count) ?? num(p.fan_count), token: key })
      const ig: Obj | undefined = p.instagram_business_account
      if (ig?.id) out.push({ platform: 'INSTAGRAM', externalId: String(ig.id), name: String(ig.name || ig.username || p.name), handle: ig.username ? String(ig.username) : null, url: ig.username ? `https://www.instagram.com/${ig.username}/` : null, picture: ig.profile_picture_url ?? null, followers: num(ig.followers_count), token: key })
    }
    after = r.paging?.cursors?.after
    if (!after || !r.paging?.next) break
  }
  return out
}

// ---------- numbers ----------

const dayRange = (days = 2) => { const until = Math.floor(Date.now() / 1000); return { since: until - days * 86400, until } }

async function counts(a: Linked): Promise<NetCounts> {
  if (a.platform === 'INSTAGRAM') {
    const me = await g(a.externalId, a.token, { query: { fields: 'followers_count' } })
    const followers = num(me.followers_count)
    if (followers === null) throw new NetError('Instagram did not give the follower count of this account')
    // One total for the range asked for: one day, so the number is a day's and not two days added up.
    const ins = await soft(`${a.externalId}/insights`, a.token, { query: { metric: 'reach,views,total_interactions', period: 'day', metric_type: 'total_value', ...dayRange(1) } })
    const rows = ins?.data as Obj[] | undefined
    return { followers, reach: insight(rows, 'reach'), views: insight(rows, 'views'), engagements: insight(rows, 'total_interactions'), clicks: null }
  }
  const me = await g(a.externalId, a.token, { query: { fields: 'followers_count,fan_count' } })
  const followers = num(me.followers_count) ?? num(me.fan_count)
  if (followers === null) throw new NetError('Facebook did not give the follower count of this Page')
  const ins = await soft(`${a.externalId}/insights`, a.token, { query: { metric: 'page_media_view,page_total_media_view_unique,page_post_engagements', period: 'day', ...dayRange() } })
  const rows = ins?.data as Obj[] | undefined
  return { followers, reach: insight(rows, 'page_total_media_view_unique'), views: insight(rows, 'page_media_view'), engagements: insight(rows, 'page_post_engagements'), clicks: null }
}

const FB_POST_FIELDS = 'id,message,created_time,permalink_url,full_picture,status_type,attachments{media_type},shares,reactions.summary(true).limit(0),comments.summary(true).limit(0)'
const FB_POST_INSIGHTS = 'insights.metric(post_media_view,post_total_media_view_unique,post_clicks)'

function fbKind(p: Obj): string {
  const t = String(p.attachments?.data?.[0]?.media_type ?? '').toLowerCase()
  if (t === 'video') return 'VIDEO'
  if (t === 'album') return 'CAROUSEL'
  if (t === 'photo') return 'PHOTO'
  if (t === 'link' || p.status_type === 'shared_story') return 'LINK'
  return 'POST'
}

async function fbPosts(a: Linked, since: Date): Promise<NetPost[]> {
  const query = { since: Math.floor(since.getTime() / 1000), limit: 50 }
  // The view and click numbers need read_insights and a Page of some size: without them the post list still comes.
  const r = (await soft(`${a.externalId}/published_posts`, a.token, { query: { ...query, fields: `${FB_POST_FIELDS},${FB_POST_INSIGHTS}` } }))
    ?? await g(`${a.externalId}/published_posts`, a.token, { query: { ...query, fields: FB_POST_FIELDS } })
  return ((r.data as Obj[] | undefined) ?? []).filter((p) => p.created_time).map((p) => {
    const rows = p.insights?.data as Obj[] | undefined
    return {
      externalId: String(p.id), url: p.permalink_url ? String(p.permalink_url) : null, text: p.message ? String(p.message) : null, kind: fbKind(p),
      thumbUrl: p.full_picture ? String(p.full_picture) : null, postedAt: new Date(p.created_time),
      reach: insight(rows, 'post_total_media_view_unique'), views: insight(rows, 'post_media_view'),
      likes: num(p.reactions?.summary?.total_count), comments: num(p.comments?.summary?.total_count), shares: num(p.shares?.count) ?? (p.reactions ? 0 : null),
      saves: null, clicks: insight(rows, 'post_clicks'),
    }
  })
}

function igKind(m: Obj): string {
  const product = String(m.media_product_type ?? '').toUpperCase()
  if (product === 'REELS') return 'REEL'
  if (product === 'STORY') return 'STORY'
  const t = String(m.media_type ?? '').toUpperCase()
  return t === 'CAROUSEL_ALBUM' ? 'CAROUSEL' : t === 'VIDEO' ? 'VIDEO' : 'PHOTO'
}

/** How many of an account's posts get their numbers read in one go (each is its own call at Instagram). */
export const IG_INSIGHT_POSTS = 30

async function igPosts(a: Linked, since: Date): Promise<NetPost[]> {
  const r = await g(`${a.externalId}/media`, a.token, { query: { fields: 'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count', limit: 50 } })
  const media = ((r.data as Obj[] | undefined) ?? []).filter((m) => m.timestamp && new Date(m.timestamp).getTime() >= since.getTime())
  const out: NetPost[] = []
  for (const [i, m] of media.entries()) {
    const ins = i < IG_INSIGHT_POSTS ? await soft(`${m.id}/insights`, a.token, { query: { metric: 'reach,views,likes,comments,shares,saved,total_interactions' } }) : null
    const rows = ins?.data as Obj[] | undefined
    const picture = String(m.media_type ?? '').toUpperCase() === 'VIDEO' ? m.thumbnail_url : m.media_url
    out.push({
      externalId: String(m.id), url: m.permalink ? String(m.permalink) : null, text: m.caption ? String(m.caption) : null, kind: igKind(m),
      thumbUrl: picture ? String(picture) : null, postedAt: new Date(m.timestamp),
      reach: insight(rows, 'reach'), views: insight(rows, 'views'),
      likes: insight(rows, 'likes') ?? num(m.like_count), comments: insight(rows, 'comments') ?? num(m.comments_count),
      shares: insight(rows, 'shares'), saves: insight(rows, 'saved'), clicks: null,
    })
  }
  return out
}

// ---------- comments ----------

/** How many of an account's newest posts have their comments read in one go. */
export const COMMENT_POSTS = 25

const FB_COMMENT = 'id,message,created_time,from{id,name},like_count,parent{id}'

async function fbComments(a: Linked, since: Date): Promise<NetComment[]> {
  // Every comment and every answer of a post in one list ("stream"), the newest first, so on a post with more
  // than a hundred it is the new ones that are read. Who wrote it comes with the permission to
  // read what people write on the Page; without it the comment still comes, without a name.
  const r = await g(`${a.externalId}/published_posts`, a.token, { query: { since: Math.floor(since.getTime() / 1000), limit: COMMENT_POSTS, fields: `id,message,permalink_url,comments.filter(stream).order(reverse_chronological).limit(100){${FB_COMMENT}}` } })
  const out: NetComment[] = []
  for (const p of (r.data as Obj[] | undefined) ?? []) {
    for (const c of (p.comments?.data as Obj[] | undefined) ?? []) {
      if (!c?.id || !c.created_time) continue
      const from: Obj | undefined = c.from
      out.push({
        externalId: String(c.id), postExternalId: String(p.id), postUrl: p.permalink_url ? String(p.permalink_url) : null, postText: p.message ? String(p.message) : null,
        parentExternalId: c.parent?.id ? String(c.parent.id) : null,
        authorName: from?.name ? String(from.name) : 'Someone on Facebook', authorExternalId: from?.id ? String(from.id) : null,
        mine: !!from?.id && String(from.id) === a.externalId,
        text: String(c.message ?? ''), postedAt: new Date(c.created_time), likes: num(c.like_count),
      })
    }
  }
  return out
}

const IG_COMMENT = 'id,text,timestamp,username,like_count,from{id,username}'

async function igComments(a: Linked, since: Date): Promise<NetComment[]> {
  const r = await g(`${a.externalId}/media`, a.token, { query: { limit: COMMENT_POSTS, fields: `id,caption,permalink,timestamp,comments_count,comments.limit(50){${IG_COMMENT},replies.limit(50){${IG_COMMENT}}}` } })
  const own = (a.handle ?? '').replace(/^@/, '').toLowerCase()
  const out: NetComment[] = []
  for (const m of (r.data as Obj[] | undefined) ?? []) {
    if (!m.timestamp || new Date(m.timestamp).getTime() < since.getTime()) continue
    const row = (c: Obj, parent: string | null): void => {
      if (!c?.id || !c.timestamp) return
      const name = String(c.username ?? c.from?.username ?? '')
      out.push({
        externalId: String(c.id), postExternalId: String(m.id), postUrl: m.permalink ? String(m.permalink) : null, postText: m.caption ? String(m.caption) : null,
        parentExternalId: parent, authorName: name ? `@${name}` : 'Someone on Instagram', authorExternalId: c.from?.id ? String(c.from.id) : null,
        mine: (!!c.from?.id && String(c.from.id) === a.externalId) || (!!own && name.toLowerCase() === own),
        text: String(c.text ?? ''), postedAt: new Date(c.timestamp), likes: num(c.like_count),
      })
    }
    for (const c of (m.comments?.data as Obj[] | undefined) ?? []) {
      row(c, null)
      for (const x of (c.replies?.data as Obj[] | undefined) ?? []) row(x, String(c.id))
    }
  }
  return out
}

/** An answer under a comment, written as the Page or the Instagram account. */
async function answer(a: Linked, comment: { externalId: string }, text: string): Promise<{ externalId: string }> {
  const r = await g(`${comment.externalId}/${a.platform === 'INSTAGRAM' ? 'replies' : 'comments'}`, a.token, { form: { message: text } })
  if (!r.id) throw new NetError(`${a.platform === 'INSTAGRAM' ? 'Instagram' : 'Facebook'} took the answer but gave no id for it`, { unsure: true })
  return { externalId: String(r.id) }
}

// ---------- publishing ----------

const KINDS: Partial<Record<ProfilePlatform, string[]>> = { FACEBOOK: ['POST', 'REEL'], INSTAGRAM: ['POST', 'REEL', 'STORY'] }

async function firstComment(objectId: string, a: Linked, text: string | null): Promise<string | null> {
  if (!text?.trim()) return null
  try { await g(`${objectId}/comments`, a.token, { form: { message: text } }); return null } catch (e) { return e instanceof Error ? e.message : 'The first comment was refused' }
}

async function fbPermalink(id: string, a: Linked, fallback: string): Promise<string> {
  const r = await soft(id, a.token, { query: { fields: 'permalink_url' } })
  const link = r?.permalink_url ? String(r.permalink_url) : ''
  if (!link) return fallback
  return link.startsWith('http') ? link : `https://www.facebook.com${link.startsWith('/') ? '' : '/'}${link}`
}

/** The video is out either way; when Facebook refuses the cover it keeps the frame it picked, and its words come back. */
async function fbCover(videoId: string, a: Linked, cover: PublishMedia | null): Promise<string | null> {
  if (!cover) return null
  try {
    const form = new FormData()
    form.append('source', new Blob([await fs.readFile(cover.path)], { type: cover.mime }), cover.name)
    form.append('is_preferred', 'true')
    await g(`${videoId}/thumbnails`, a.token, { body: form, timeoutMs: 120_000 })
    return null
  } catch (e) { return e instanceof Error ? e.message : 'Facebook refused the cover' }
}

/** A video on a Page is also a post of the Page, and the Page's list of posts names it by the post's id: that is the id kept, so its numbers find it. */
async function fbPostId(page: string, videoId: string, a: Linked, known = ''): Promise<string> {
  const raw = known || String((await soft(videoId, a.token, { query: { fields: 'post_id' } }))?.post_id ?? '')
  if (!raw) return videoId
  return raw.includes('_') ? raw : `${page}_${raw}`
}

async function fbPublish(a: Linked, job: PublishJob): Promise<PublishResult> {
  const page = a.externalId
  const videos = job.media.filter((m) => m.video)
  const pictures = job.media.filter((m) => !m.video)

  if (job.kind === 'REEL') {
    const step = job.step ?? {}
    let videoId = typeof step.videoId === 'string' ? step.videoId : ''
    let postId = typeof step.postId === 'string' ? step.postId : ''
    if (!videoId) {
      const video = videos[0]
      if (!video) throw new NetError('A reel needs a video')
      const start = await g(`${page}/video_reels`, a.token, { form: { upload_phase: 'start' } })
      videoId = String(start.video_id)
      const up = await call(String(start.upload_url), { method: 'POST', headers: { Authorization: `OAuth ${a.token}`, file_url: video.url }, timeoutMs: 300_000 })
      if (!up.ok || up.json?.error || up.json?.success === false) throw metaError(up)
      const fin = await g(`${page}/video_reels`, a.token, { form: { upload_phase: 'finish', video_id: videoId, video_state: 'PUBLISHED', description: job.text, title: job.title } })
      if (fin.post_id) postId = String(fin.post_id)
    }
    const st = await soft(videoId, a.token, { query: { fields: 'status' } })
    const phase = String(st?.status?.video_status ?? '').toLowerCase()
    if (phase === 'error') throw new NetError(said(st?.status?.processing_phase?.errors?.[0]?.message || st?.status?.uploading_phase?.errors?.[0]?.message || 'Facebook could not work with this video'))
    if (phase && phase !== 'ready' && phase !== 'published') {
      const tries = num(step.tries) ?? 0
      // Facebook goes on with a reel on its own once "finish" is accepted: after a while it is taken as out.
      // "accepted" says so to the sender: from here the reel comes out whatever is done in Metriq.
      if (tries < 20) return { done: false, step: { videoId, postId, tries: tries + 1, accepted: true }, retryInMs: 30_000 }
    }
    const coverError = await fbCover(videoId, a, job.cover)
    return { done: true, externalId: await fbPostId(page, videoId, a, postId), url: await fbPermalink(videoId, a, `https://www.facebook.com/reel/${videoId}`), commentError: await firstComment(videoId, a, job.firstComment), coverError }
  }

  if (videos.length) {
    const video = videos[0]
    const r = await g(`${page}/videos`, a.token, { form: { file_url: video.url, title: job.title, description: job.text }, timeoutMs: 300_000 })
    const id = String(r.id)
    const coverError = await fbCover(id, a, job.cover)
    return { done: true, externalId: await fbPostId(page, id, a), url: await fbPermalink(id, a, `https://www.facebook.com/${page}/videos/${id}`), commentError: await firstComment(id, a, job.firstComment), coverError }
  }

  let postId: string
  if (pictures.length === 1) {
    const r = await g(`${page}/photos`, a.token, { form: { url: pictures[0].url, caption: job.text, alt_text_custom: pictures[0].altText }, timeoutMs: 120_000 })
    postId = String(r.post_id ?? r.id)
  } else if (pictures.length > 1) {
    const step = job.step ?? {}
    const ids: string[] = Array.isArray(step.photos) ? (step.photos as unknown[]).map(String) : []
    for (const p of pictures.slice(ids.length)) {
      const r = await g(`${page}/photos`, a.token, { form: { url: p.url, published: false, alt_text_custom: p.altText }, timeoutMs: 120_000 })
      ids.push(String(r.id))
    }
    const form: Record<string, string> = { message: job.text }
    ids.forEach((id, i) => { form[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id }) })
    const r = await g(`${page}/feed`, a.token, { form })
    postId = String(r.id)
  } else {
    if (!job.text.trim() && !job.link) throw new NetError('There is nothing to post: no words, no link and no file')
    const r = await g(`${page}/feed`, a.token, { form: { message: job.text, link: job.link } })
    postId = String(r.id)
  }
  return { done: true, externalId: postId, url: await fbPermalink(postId, a, `https://www.facebook.com/${postId}`), commentError: await firstComment(postId, a, job.firstComment) }
}

/** Instagram works on a file before it can be published: FINISHED, IN_PROGRESS, or what went wrong. */
async function igReady(containerId: string, a: Linked): Promise<boolean> {
  const r = await g(containerId, a.token, { query: { fields: 'status_code,status' } })
  const code = String(r.status_code ?? '').toUpperCase()
  if (code === 'FINISHED' || code === 'PUBLISHED') return true
  if (code === 'ERROR' || code === 'EXPIRED') throw new NetError(said(r.status || (code === 'EXPIRED' ? 'Instagram dropped the upload because it waited too long: send it again' : 'Instagram could not work with this file')))
  return false
}

async function igPublish(a: Linked, job: PublishJob): Promise<PublishResult> {
  const ig = a.externalId
  const step = { ...(job.step ?? {}) } as { children?: string[]; container?: string; tries?: number }
  const o = job.options
  const collaborators = o.collaborators?.length ? JSON.stringify(o.collaborators.slice(0, 3)) : undefined

  if (!step.container) {
    const media = job.media
    if (!media.length) throw new NetError('Instagram needs a picture or a video')
    const one = media[0]
    if (job.kind === 'STORY') {
      const r = await g(`${ig}/media`, a.token, { form: { media_type: 'STORIES', ...(one.video ? { video_url: one.url } : { image_url: one.url }) } })
      step.container = String(r.id)
    } else if (job.kind === 'REEL' || (media.length === 1 && one.video)) {
      if (!one.video) throw new NetError('A reel needs a video')
      const r = await g(`${ig}/media`, a.token, { form: { media_type: 'REELS', video_url: one.url, caption: job.text, share_to_feed: o.shareToFeed !== false, cover_url: job.cover?.url, thumb_offset: job.cover ? undefined : o.coverAtMs ?? undefined, collaborators } })
      step.container = String(r.id)
    } else if (media.length === 1) {
      const r = await g(`${ig}/media`, a.token, { form: { image_url: one.url, caption: job.text, alt_text: one.altText, collaborators } })
      step.container = String(r.id)
    } else {
      const children = step.children ?? []
      // Ten in a carousel: what Instagram takes from another program (its own app takes twenty).
      for (const m of media.slice(children.length, 10)) {
        const r = await g(`${ig}/media`, a.token, { form: { is_carousel_item: true, ...(m.video ? { media_type: 'VIDEO', video_url: m.url } : { image_url: m.url, alt_text: m.altText }) } })
        children.push(String(r.id))
        step.children = children
      }
      for (const id of children) if (!(await igReady(id, a))) return { done: false, step: { ...step, tries: (step.tries ?? 0) + 1 }, retryInMs: 20_000 }
      const r = await g(`${ig}/media`, a.token, { form: { media_type: 'CAROUSEL', children: children.join(','), caption: job.text, collaborators } })
      step.container = String(r.id)
    }
  }

  // A picture is ready at once; a video takes from seconds to a few minutes.
  let ready = false
  for (let i = 0; i < 4 && !ready; i++) { if (i) await sleep(3000); ready = await igReady(step.container, a) }
  if (!ready) {
    if ((step.tries ?? 0) >= 40) throw new NetError('Instagram is still working on the file after 20 minutes: send it again')
    return { done: false, step: { ...step, tries: (step.tries ?? 0) + 1 }, retryInMs: 30_000 }
  }
  const pub = await g(`${ig}/media_publish`, a.token, { form: { creation_id: step.container } })
  const id = String(pub.id)
  const link = await soft(id, a.token, { query: { fields: 'permalink' } })
  return { done: true, externalId: id, url: link?.permalink ? String(link.permalink) : null, commentError: job.kind === 'STORY' ? null : await firstComment(id, a, job.firstComment) }
}

export const meta: Net = {
  key: 'META',
  label: 'Facebook and Instagram',
  platforms: ['FACEBOOK', 'INSTAGRAM'],
  env: ['META_APP_ID', 'META_APP_SECRET'],
  serverApp,
  keyNames: { id: 'App ID', secret: 'App secret' },
  idShape: /^\d{6,25}$/,
  idWords: 'A Meta App ID is a number of about 15 digits: copy it from the app\'s Settings, Basic',
  scopes: META_SCOPES,
  authUrl,
  signIn,
  check,
  accounts,
  counts,
  posts: (a, since) => (a.platform === 'INSTAGRAM' ? igPosts(a, since) : fbPosts(a, since)),
  kinds: (platform) => KINDS[platform] ?? [],
  publish: (a, job) => (a.platform === 'INSTAGRAM' ? igPublish(a, job) : fbPublish(a, job)),
  comments: (a, since) => (a.platform === 'INSTAGRAM' ? igComments(a, since) : fbComments(a, since)),
  reply: answer,
}
