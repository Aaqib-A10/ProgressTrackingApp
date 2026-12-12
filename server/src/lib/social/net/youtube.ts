import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { Readable } from 'node:stream'
import { call, NetError, said, type CallInit, type NetAnswer, type NetBody, reads } from './http'
import { num, type Linked, type Net, type NetAccount, type NetCounts, type NetPost, type NetApp, type NetSignIn, type PublishJob, type PublishResult } from './types'

/**
 * YouTube channels, through the YouTube Data API v3.
 *
 * The sign-in is Google's: the person picks the channel. Its key lasts an hour and is renewed with the
 * long-lived one Google gives once (so the consent screen is always asked for). While the Google Cloud
 * project's sign-in screen is in "Testing", Google ends the long-lived key after 7 days: publish the screen.
 *
 * The app keys (a Google OAuth web client with the YouTube Data API v3 switched on) come from the company
 * (typed in Metriq, lib/social/apps.ts) or from the server's .env: YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET.
 */

const serverApp = (): NetApp | null => {
  const id = (process.env.YOUTUBE_CLIENT_ID || '').trim(), secret = (process.env.YOUTUBE_CLIENT_SECRET || '').trim()
  return id && secret ? { id, secret } : null
}
const api = (path: string) => `https://www.googleapis.com/youtube/v3/${path}`
export const YOUTUBE_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly']

type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export function googleError(a: NetAnswer): NetError {
  const e: Obj = a.json?.error ?? {}
  const reason = typeof e === 'string' ? e : String(e.errors?.[0]?.reason ?? e.status ?? '')
  const words = said((typeof e === 'string' ? a.json?.error_description || e : e.message) || a.text || `YouTube answered ${a.status}`)
  const reconnect = a.status === 401 || reason === 'invalid_grant' || reason === 'authError' || reason === 'insufficientPermissions' || reason === 'youtubeSignupRequired'
  const again = a.status >= 500 || reason === 'rateLimitExceeded' || reason === 'backendError'
  return new NetError(reason === 'quotaExceeded' || reason === 'uploadLimitExceeded' ? `${words} (YouTube's limit for today is used up: it starts again at midnight Pacific time)` : words, { status: a.status, code: reason || a.status, reconnect, again, unsure: a.status >= 500 || reason === 'backendError' })
}

async function yt(url: string, token: string, init: CallInit = {}): Promise<NetAnswer> {
  const a = await call(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } })
  if (!a.ok) {
    const e = googleError(a)
    if (reads(init)) e.unsure = false // a read that failed posted nothing
    throw e
  }
  return a
}

function authUrl(app: NetApp, state: string, redirectUri: string): string {
  const q = new URLSearchParams({ client_id: app.id, redirect_uri: redirectUri, response_type: 'code', scope: YOUTUBE_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`
}

async function channels(token: string): Promise<Obj[]> {
  const a = await yt(api('channels'), token, { query: { part: 'snippet,statistics,contentDetails', mine: true, maxResults: 50 } })
  return (a.json?.items as Obj[] | undefined) ?? []
}

async function signIn(app: NetApp, code: string, redirectUri: string): Promise<NetSignIn> {
  const a = await call('https://oauth2.googleapis.com/token', { form: { grant_type: 'authorization_code', code, client_id: app.id, client_secret: app.secret, redirect_uri: redirectUri } })
  if (!a.ok || !a.json?.access_token) throw googleError(a)
  const token = String(a.json.access_token)
  const seconds = num(a.json.expires_in) ?? 3600
  const mine = await channels(token)
  if (!mine.length) throw new NetError('This Google sign-in has no YouTube channel')
  if (!a.json.refresh_token) throw new NetError('Google did not give a lasting key: take Metriq out at myaccount.google.com/permissions and connect again')
  return { token, refresh: String(a.json.refresh_token), expiresAt: new Date(Date.now() + seconds * 1000), scopes: a.json.scope ? String(a.json.scope) : null, userId: String(mine[0].id), userName: String(mine[0].snippet?.title ?? 'YouTube channel') }
}

async function renew(app: NetApp, refresh: string): Promise<{ token: string; refresh: string | null; expiresAt: Date | null }> {
  const a = await call('https://oauth2.googleapis.com/token', { form: { grant_type: 'refresh_token', refresh_token: refresh, client_id: app.id, client_secret: app.secret } })
  // It is the app's keys Google refuses, not the person's sign-in: signing in again would not help, the right
  // secret does, and the sign-in works again by itself once it is entered.
  if (a.json?.error === 'invalid_client' || a.json?.error === 'unauthorized_client') throw new NetError('Google does not take the app keys Metriq has for YouTube (the client secret is wrong, or was made again at Google): enter them again under Accounts, App keys', { status: a.status, code: 'invalid_client' })
  if (!a.ok || !a.json?.access_token) throw googleError(a)
  return { token: String(a.json.access_token), refresh, expiresAt: new Date(Date.now() + (num(a.json.expires_in) ?? 3600) * 1000) }
}

const channelUrl = (c: Obj) => (c.snippet?.customUrl ? `https://www.youtube.com/${String(c.snippet.customUrl).replace(/^\//, '')}` : `https://www.youtube.com/channel/${c.id}`)

async function accounts(token: string): Promise<NetAccount[]> {
  return (await channels(token)).map((c) => ({
    platform: 'YOUTUBE' as const, externalId: String(c.id), name: String(c.snippet?.title ?? 'Channel'), handle: c.snippet?.customUrl ? String(c.snippet.customUrl) : null,
    url: channelUrl(c), picture: c.snippet?.thumbnails?.default?.url ?? null, followers: c.statistics?.hiddenSubscriberCount ? null : num(c.statistics?.subscriberCount), token: null,
  }))
}

async function channel(a: Linked, part: string): Promise<Obj> {
  const r = await yt(api('channels'), a.token, { query: { part, id: a.externalId } })
  const c = (r.json?.items as Obj[] | undefined)?.[0]
  if (!c) throw new NetError('YouTube no longer shows this channel to the connected sign-in', { reconnect: true })
  return c
}

async function counts(a: Linked): Promise<NetCounts> {
  const c = await channel(a, 'statistics')
  const followers = num(c.statistics?.subscriberCount)
  if (followers === null || c.statistics?.hiddenSubscriberCount) throw new NetError('This channel hides its subscriber count')
  // YouTube rounds the subscriber count to three figures, also for the channel's owner.
  return { followers, reach: null, views: null, engagements: null, clicks: null }
}

const seconds = (iso: string): number => { const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || ''); return m ? (Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) : 0 }

async function posts(a: Linked, since: Date): Promise<NetPost[]> {
  const uploads = (await channel(a, 'contentDetails')).contentDetails?.relatedPlaylists?.uploads
  if (!uploads) return []
  const list = await yt(api('playlistItems'), a.token, { query: { part: 'contentDetails', playlistId: uploads, maxResults: 50 } })
  const ids = ((list.json?.items as Obj[] | undefined) ?? []).filter((i) => new Date(i.contentDetails?.videoPublishedAt ?? 0).getTime() >= since.getTime()).map((i) => String(i.contentDetails.videoId))
  if (!ids.length) return []
  const vids = await yt(api('videos'), a.token, { query: { part: 'snippet,statistics,contentDetails', id: ids.join(','), maxResults: 50 } })
  return ((vids.json?.items as Obj[] | undefined) ?? []).map((v) => {
    const short = seconds(String(v.contentDetails?.duration ?? '')) > 0 && seconds(String(v.contentDetails?.duration ?? '')) <= 180
    return {
      externalId: String(v.id), url: `https://www.youtube.com/watch?v=${v.id}`, text: v.snippet?.title ? String(v.snippet.title) : null, kind: short ? 'SHORT' : 'VIDEO',
      thumbUrl: v.snippet?.thumbnails?.medium?.url ?? v.snippet?.thumbnails?.default?.url ?? null, postedAt: new Date(v.snippet?.publishedAt ?? Date.now()),
      reach: null, views: num(v.statistics?.viewCount), likes: num(v.statistics?.likeCount), comments: num(v.statistics?.commentCount), shares: null, saves: null, clicks: null,
    }
  })
}

export const YT_TITLE = 100
export const YT_DESCRIPTION = 5000

async function publish(a: Linked, job: PublishJob): Promise<PublishResult> {
  const video = job.media.find((m) => m.video)
  if (!video) throw new NetError('YouTube needs a video')
  const o = job.options
  const title = (job.title || job.text.split('\n')[0] || video.name).replace(/[<>]/g, '').trim().slice(0, YT_TITLE)
  if (!title) throw new NetError('YouTube needs a title')
  const metadata = {
    // 5,000 bytes, not letters: cut on a whole letter.
    snippet: { title, description: Buffer.from(job.text.replace(/[<>]/g, ''), 'utf8').subarray(0, YT_DESCRIPTION).toString('utf8').replace(/\uFFFD+$/, ''), ...(o.tags?.length ? { tags: o.tags } : {}), categoryId: o.category || '22' },
    status: { privacyStatus: o.privacy ?? 'public', selfDeclaredMadeForKids: !!o.madeForKids },
  }
  const start = await yt('https://www.googleapis.com/upload/youtube/v3/videos', a.token, {
    method: 'POST', query: { uploadType: 'resumable', part: 'snippet,status', notifySubscribers: o.notifySubscribers !== false },
    headers: { 'X-Upload-Content-Length': String(video.size), 'X-Upload-Content-Type': video.mime || 'video/*' }, json: metadata,
  })
  const session = start.headers.get('location')
  if (!session) throw new NetError('YouTube did not open an upload')
  // The file is read from the disk as it goes, with its length known up front (an older Node streams it in pieces).
  const whole = typeof fs.openAsBlob === 'function' ? await fs.openAsBlob(video.path, { type: video.mime || 'video/*' }) : null
  const up = whole
    ? await call(session, { method: 'PUT', headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': video.mime || 'video/*' }, body: whole as unknown as NetBody, timeoutMs: 30 * 60_000 })
    : await call(session, { method: 'PUT', headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': video.mime || 'video/*' }, body: Readable.toWeb(fs.createReadStream(video.path)) as unknown as NetBody, duplex: 'half', timeoutMs: 30 * 60_000 })
  if (!up.ok || !up.json?.id) throw googleError(up)
  const id = String(up.json.id)
  let coverError: string | null = null
  if (job.cover) {
    try {
      await yt('https://www.googleapis.com/upload/youtube/v3/thumbnails/set', a.token, { method: 'POST', query: { videoId: id, uploadType: 'media' }, headers: { 'Content-Type': job.cover.mime }, body: await fsp.readFile(job.cover.path), timeoutMs: 120_000 })
    } catch (e) {
      // The video is up; YouTube keeps the frame it picked, and the person is told why (a custom thumbnail needs a verified channel).
      coverError = e instanceof Error ? e.message : 'YouTube refused the thumbnail'
    }
  }
  return { done: true, externalId: id, url: job.kind === 'SHORT' ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`, commentError: null, coverError }
}

export const youtube: Net = {
  key: 'YOUTUBE',
  label: 'YouTube',
  platforms: ['YOUTUBE'],
  env: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
  serverApp,
  keyNames: { id: 'Client ID', secret: 'Client secret' },
  idShape: /^[A-Za-z0-9_.-]{6,200}\.apps\.googleusercontent\.com$/,
  idWords: 'A Google Client ID ends with .apps.googleusercontent.com: copy it from the OAuth client in Google Cloud',
  scopes: YOUTUBE_SCOPES,
  authUrl,
  signIn,
  renew,
  accounts,
  counts,
  posts,
  kinds: () => ['VIDEO', 'SHORT'],
  publish,
}
