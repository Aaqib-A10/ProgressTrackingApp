import fs from 'node:fs/promises'
import { call, NetError, said, type CallInit, type NetAnswer, reads } from './http'
import { num, type Linked, type Net, type NetAccount, type NetCounts, type NetPost, type NetApp, type NetSignIn, type PublishJob, type PublishMedia, type PublishResult } from './types'

/**
 * LinkedIn company pages, through LinkedIn's Community Management API (versioned REST).
 *
 * LinkedIn gives this API only to an app it has vetted (a form, a verified company, the page's super admin):
 * until then the sign-in is refused by LinkedIn itself. The person who signs in must be an administrator of
 * the page. The key lasts 60 days; LinkedIn renews it only for approved partners, so the person signs in again.
 *
 * The app keys come from the company (typed in Metriq, lib/social/apps.ts) or from the server's .env:
 * LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET. LINKEDIN_API_VERSION changes the version (202611).
 */

const serverApp = (): NetApp | null => {
  const id = (process.env.LINKEDIN_CLIENT_ID || '').trim(), secret = (process.env.LINKEDIN_CLIENT_SECRET || '').trim()
  return id && secret ? { id, secret } : null
}
const apiVersion = () => process.env.LINKEDIN_API_VERSION || '202611'
const rest = (path: string) => `https://api.linkedin.com/rest/${path.replace(/^\//, '')}`
export const LINKEDIN_SCOPES = ['r_organization_social', 'w_organization_social', 'rw_organization_admin']

type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

export function linkedinError(a: NetAnswer): NetError {
  const j: Obj = a.json ?? {}
  const words = said(j.message || j.error_description || j.error || a.text || `LinkedIn answered ${a.status}`)
  // 401: the key is no longer good, sign in again. 403: this one thing is not allowed (not an admin of this page,
  // or the app has no access to it yet): the sign-in itself is good, so the other pages on it go on being read.
  const told = a.status === 403 ? `${words.replace(/[.\s]+$/, '')}. LinkedIn does not allow this for the page: an admin of the page has to sign in, and Metriq's LinkedIn app needs its Community Management access.` : words
  return new NetError(told, { status: a.status, code: j.serviceErrorCode ?? j.code ?? a.status, reconnect: a.status === 401, again: a.status === 429 || a.status >= 500, unsure: a.status >= 500 })
}

const headers = (token: string, more: Record<string, string> = {}) => ({ Authorization: `Bearer ${token}`, 'LinkedIn-Version': apiVersion(), 'X-Restli-Protocol-Version': '2.0.0', ...more })

async function li(path: string, token: string, init: CallInit = {}): Promise<NetAnswer> {
  const a = await call(rest(path), { ...init, headers: headers(token, init.headers) })
  if (!a.ok) {
    const e = linkedinError(a)
    if (reads(init)) e.unsure = false // a read that failed posted nothing
    throw e
  }
  return a
}

const orgUrn = (id: string) => (id.startsWith('urn:') ? id : `urn:li:organization:${id}`)
const orgId = (urn: string) => urn.split(':').pop() ?? urn
const enc = encodeURIComponent

function authUrl(app: NetApp, state: string, redirectUri: string): string {
  const q = new URLSearchParams({ response_type: 'code', client_id: app.id, redirect_uri: redirectUri, state, scope: LINKEDIN_SCOPES.join(' ') })
  return `https://www.linkedin.com/oauth/v2/authorization?${q.toString()}`
}

async function acls(token: string): Promise<Obj[]> {
  const a = await li('organizationAcls', token, { query: { q: 'roleAssignee', role: 'ADMINISTRATOR', state: 'APPROVED', count: 100 } })
  return (a.json?.elements as Obj[] | undefined) ?? []
}

async function signIn(app: NetApp, code: string, redirectUri: string): Promise<NetSignIn> {
  const a = await call('https://www.linkedin.com/oauth/v2/accessToken', { form: { grant_type: 'authorization_code', code, client_id: app.id, client_secret: app.secret, redirect_uri: redirectUri } })
  if (!a.ok || !a.json?.access_token) throw linkedinError(a)
  const token = String(a.json.access_token)
  const seconds = num(a.json.expires_in)
  // The page scopes do not include reading the person's profile: who signed in is told by the pages they administer.
  const rows = await acls(token)
  const person = rows.find((r) => r.roleAssignee)?.roleAssignee
  if (!person) throw new NetError('This LinkedIn sign-in is not an administrator of any company page')
  return { token, refresh: a.json.refresh_token ? String(a.json.refresh_token) : null, expiresAt: seconds ? new Date(Date.now() + seconds * 1000) : null, scopes: a.json.scope ? String(a.json.scope) : null, userId: String(person), userName: 'LinkedIn page admin' }
}

async function renew(app: NetApp, refresh: string): Promise<{ token: string; refresh: string | null; expiresAt: Date | null }> {
  const a = await call('https://www.linkedin.com/oauth/v2/accessToken', { form: { grant_type: 'refresh_token', refresh_token: refresh, client_id: app.id, client_secret: app.secret } })
  // It is the app's keys LinkedIn refuses, not the person's sign-in: signing in again would not help, the right
  // secret does, and the sign-in works again by itself once it is entered.
  if (a.json?.error === 'invalid_client' || a.json?.error === 'unauthorized_client') throw new NetError('LinkedIn does not take the app keys Metriq has for it (the client secret is wrong, or was made again at LinkedIn): enter them again under Accounts, App keys', { status: a.status, code: 'invalid_client' })
  if (!a.ok || !a.json?.access_token) throw linkedinError(a)
  const seconds = num(a.json.expires_in)
  return { token: String(a.json.access_token), refresh: a.json.refresh_token ? String(a.json.refresh_token) : refresh, expiresAt: seconds ? new Date(Date.now() + seconds * 1000) : null }
}

async function followersOf(urn: string, token: string): Promise<number | null> {
  const a = await li(`networkSizes/${enc(urn)}`, token, { query: { edgeType: 'COMPANY_FOLLOWED_BY_MEMBER' } })
  return num(a.json?.firstDegreeSize)
}

async function accounts(token: string): Promise<NetAccount[]> {
  const out: NetAccount[] = []
  for (const row of await acls(token)) {
    const urn = String(row.organization ?? '')
    if (!urn) continue
    const id = orgId(urn)
    let name = `Company ${id}`
    let vanity: string | null = null
    try {
      const o = (await li(`organizations/${id}`, token)).json as Obj
      name = String(o.localizedName ?? name)
      vanity = o.vanityName ? String(o.vanityName) : null
    } catch (e) { if (e instanceof NetError && e.status === 401) throw e }
    let followers: number | null = null
    try { followers = await followersOf(urn, token) } catch (e) { if (e instanceof NetError && e.status === 401) throw e }
    out.push({ platform: 'LINKEDIN', externalId: id, name, handle: vanity, url: `https://www.linkedin.com/company/${vanity ?? id}/`, picture: null, followers, token: null })
  }
  return out
}

async function counts(a: Linked): Promise<NetCounts> {
  const followers = await followersOf(orgUrn(a.externalId), a.token)
  if (followers === null) throw new NetError('LinkedIn did not give the follower count of this page')
  return { followers, reach: null, views: null, engagements: null, clicks: null }
}

function liKind(p: Obj): string {
  const c: Obj = p.content ?? {}
  if (c.multiImage) return 'CAROUSEL'
  if (c.article) return 'LINK'
  const id = String(c.media?.id ?? '')
  if (id.includes(':video:')) return 'VIDEO'
  if (id.includes(':image:')) return 'PHOTO'
  if (id.includes(':document:')) return 'DOCUMENT'
  return 'POST'
}

async function posts(a: Linked, since: Date): Promise<NetPost[]> {
  const urn = orgUrn(a.externalId)
  const list = await li('posts', a.token, { query: { author: urn, q: 'author', count: 50, sortBy: 'LAST_MODIFIED' }, headers: { 'X-RestLi-Method': 'FINDER' } })
  const rows = ((list.json?.elements as Obj[] | undefined) ?? []).filter((p) => p.id && (num(p.publishedAt) ?? num(p.createdAt) ?? 0) >= since.getTime() && p.lifecycleState !== 'DRAFT')
  const stats = new Map<string, Obj>()
  const ask = async (param: 'shares' | 'ugcPosts', ids: string[]) => {
    for (let i = 0; i < ids.length; i += 20) {
      const part = ids.slice(i, i + 20)
      try {
        // Rest.li wants the list written as List(a,b) with only the values encoded.
        const a2 = await call(`${rest('organizationalEntityShareStatistics')}?q=organizationalEntity&organizationalEntity=${enc(urn)}&${param}=List(${part.map(enc).join(',')})`, { headers: headers(a.token) })
        if (!a2.ok) throw linkedinError(a2)
        for (const e of (a2.json?.elements as Obj[] | undefined) ?? []) stats.set(String(e.share ?? e.ugcPost), e.totalShareStatistics ?? {})
      } catch (e) { if (e instanceof NetError && e.status === 401) throw e }
    }
  }
  await ask('shares', rows.map((p) => String(p.id)).filter((id) => id.includes(':share:')))
  await ask('ugcPosts', rows.map((p) => String(p.id)).filter((id) => id.includes(':ugcPost:')))
  return rows.map((p) => {
    const s = stats.get(String(p.id))
    return {
      externalId: String(p.id), url: `https://www.linkedin.com/feed/update/${p.id}/`, text: p.commentary ? String(p.commentary) : null, kind: liKind(p), thumbUrl: null,
      postedAt: new Date(num(p.publishedAt) ?? num(p.createdAt) ?? Date.now()),
      reach: num(s?.uniqueImpressionsCount), views: num(s?.impressionCount), likes: num(s?.likeCount), comments: num(s?.commentCount), shares: num(s?.shareCount), saves: null, clicks: num(s?.clickCount),
    }
  })
}

/** LinkedIn reads some characters as its own markup: they go out with a backslash so the words stay as typed. */
export const plainText = (s: string): string => s.replace(/[\\|{}@[\]()<>*_~]/g, (c) => `\\${c}`)

async function putFile(uploadUrl: string, token: string, m: PublishMedia, bytes?: Buffer): Promise<NetAnswer> {
  const a = await call(uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: bytes ?? await fs.readFile(m.path), timeoutMs: 300_000 })
  if (!a.ok) throw linkedinError(a)
  return a
}

async function upload(kind: 'images' | 'documents', owner: string, token: string, m: PublishMedia): Promise<string> {
  const init = (await li(`${kind}?action=initializeUpload`, token, { json: { initializeUploadRequest: { owner } } })).json?.value as Obj | undefined
  const urn = init?.image ?? init?.document
  if (!init?.uploadUrl || !urn) throw new NetError('LinkedIn did not give an address to upload to')
  await putFile(String(init.uploadUrl), token, m)
  return String(urn)
}

async function uploadVideo(owner: string, token: string, m: PublishMedia, cover: PublishMedia | null): Promise<string> {
  const init = (await li('videos?action=initializeUpload', token, { json: { initializeUploadRequest: { owner, fileSizeBytes: m.size, uploadCaptions: false, uploadThumbnail: !!cover } } })).json?.value as Obj | undefined
  const parts: Obj[] = init?.uploadInstructions ?? []
  if (!init?.video || !parts.length) throw new NetError('LinkedIn did not give an address to upload the video to')
  const file = await fs.open(m.path, 'r')
  const etags: string[] = []
  try {
    for (const p of parts) {
      const first = Number(p.firstByte), last = Number(p.lastByte)
      const buf = Buffer.alloc(last - first + 1)
      await file.read(buf, 0, buf.length, first)
      const a = await putFile(String(p.uploadUrl), token, m, buf)
      etags.push(String(a.headers.get('etag') ?? '').replace(/"/g, ''))
    }
  } finally { await file.close() }
  if (cover && init.thumbnailUploadUrl) { try { await putFile(String(init.thumbnailUploadUrl), token, cover) } catch { /* the video goes out with LinkedIn's own frame */ } }
  await li('videos?action=finalizeUpload', token, { json: { finalizeUploadRequest: { video: init.video, uploadToken: init.uploadToken ?? '', uploadedPartIds: etags } } })
  return String(init.video)
}

async function publish(a: Linked, job: PublishJob): Promise<PublishResult> {
  const owner = orgUrn(a.externalId)
  const pictures = job.media.filter((m) => !m.video && m.mime.startsWith('image/'))
  const video = job.media.find((m) => m.video)
  const document = job.media.find((m) => !m.video && !m.mime.startsWith('image/'))
  let content: Obj | undefined
  if (job.kind === 'DOCUMENT' && document) content = { media: { id: await upload('documents', owner, a.token, document), title: job.title || document.name } }
  else if (video) content = { media: { id: await uploadVideo(owner, a.token, video, job.cover), title: job.title || undefined } }
  else if (pictures.length === 1) content = { media: { id: await upload('images', owner, a.token, pictures[0]), ...(pictures[0].altText ? { altText: pictures[0].altText } : {}) } }
  else if (pictures.length > 1) {
    const images: Obj[] = []
    for (const p of pictures.slice(0, 20)) images.push({ id: await upload('images', owner, a.token, p), ...(p.altText ? { altText: p.altText } : {}) })
    content = { multiImage: { images } }
  } else if (job.link) content = { article: { source: job.link, title: job.title || job.link } }
  if (!content && !job.text.trim()) throw new NetError('There is nothing to post: no words, no link and no file')

  const res = await li('posts', a.token, { json: {
    author: owner, commentary: plainText(job.text), visibility: 'PUBLIC',
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
    ...(content ? { content } : {}), lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
  } })
  const id = String(res.headers.get('x-restli-id') ?? res.json?.id ?? '')
  if (!id) throw new NetError('LinkedIn took the post but did not say which one it is: look at the page before sending again')
  let commentError: string | null = null
  if (job.firstComment?.trim()) {
    try { await li(`socialActions/${enc(id)}/comments`, a.token, { json: { actor: owner, object: id, message: { text: job.firstComment } } }) }
    catch (e) { commentError = e instanceof Error ? e.message : 'The first comment was refused' }
  }
  return { done: true, externalId: id, url: `https://www.linkedin.com/feed/update/${id}/`, commentError }
}

export const linkedin: Net = {
  key: 'LINKEDIN',
  label: 'LinkedIn',
  platforms: ['LINKEDIN'],
  env: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
  serverApp,
  keyNames: { id: 'Client ID', secret: 'Primary Client Secret' },
  idShape: /^[A-Za-z0-9_-]{6,60}$/,
  idWords: 'A LinkedIn Client ID is about 14 letters and digits: copy it from the app\'s Auth tab',
  scopes: LINKEDIN_SCOPES,
  authUrl,
  signIn,
  renew,
  accounts,
  counts,
  posts,
  kinds: () => ['POST', 'DOCUMENT'],
  publish,
}
