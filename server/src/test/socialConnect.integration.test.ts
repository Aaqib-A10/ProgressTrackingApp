import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import request from 'supertest'
import type { Role } from '@prisma/client'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { hashPassword } from '../lib/auth'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { companyToday } from '../lib/time'
import { runAsCompany } from '../lib/tenancy'
import { setNetFetch } from '../lib/social/net'
import { publishTick, sendTarget } from '../lib/social/publish'
import { syncTick } from '../lib/social/sync'
import { mediaUrl } from '../lib/social/media'

// The Social workspace, connected: an account of a project is tied to its page on the network by a sign-in,
// Metriq reads its followers and its posts' numbers, the analytics add them up by network, and a scheduled
// post goes out by itself. The network here is a pretend Meta (setNetFetch): every call Metriq makes is
// answered from `net` below and written down in `net.calls`, so nothing leaves this computer.
//
// Roles:  lead = Marketing team lead (runs every project)   sam = social team, starts the project and runs it
//         dana = ITAD member, works in the project           cora = Marketing content, not in it

type Who = { id: string; role: Role }
let w: SeededWorld
let lead: Who, sam: Who, cora: Who, dana: Who
const S = 'rti'
const KEY = 'page-key-of-the-pretend-network'
const LONG = 'long-key-of-the-pretend-network'
const FLAGS = ['social-studio', 'social-connect', 'social-publish'] as const

const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const patch = (who: Who, url: string, body: object) => request(app).patch(url).set(...auth(who)).send(body)
const put = (who: Who, url: string, body: object) => request(app).put(url).set(...auth(who)).send(body)
/** Wait for what is done after the answer went out (the first read of an account that was just connected). */
async function until(ok: () => Promise<boolean>, ms = 15000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await ok()) return; await new Promise((r) => setTimeout(r, 50)) }
  throw new Error('It did not happen in time')
}
const del = (who: Who, url: string) => request(app).delete(url).set(...auth(who))
const step = (who: Who, id: string, body: object) => post(who, `/api/social/posts/${id}/step`, body)
const notes = (who: Who) => prisma.notification.findMany({ where: { userId: who.id, type: 'SOCIAL_POST_UPDATE' as never }, orderBy: { createdAt: 'asc' } })
const tick = (now?: Date) => runAsCompany(HOME_COMPANY_ID, () => publishTick(now))
const inAnHour = () => new Date(Date.now() + 3600000).toISOString()

/** A JPEG as far as its first bytes go: the start, one header, and the frame header that holds the size. */
function jpeg(width: number, height: number, pad = 64): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00])
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.alloc(pad), Buffer.from([0xff, 0xd9])])
}
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(40)
  b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20)
  return b
}
const upload = (who: Who, id: string, name: string, bytes: Buffer, query = '') =>
  request(app).post(`/api/social/posts/${id}/assets?name=${encodeURIComponent(name)}${query}`).set(...auth(who)).set('Content-Type', 'application/octet-stream').send(bytes)

// ---------- the pretend network ----------

interface Call { method: string; path: string; params: Record<string, string> }
const net = {
  calls: [] as Call[],
  igFollowers: 5000,
  fbFollowers: 2000,
  /** What the next call whose path has this text answers instead (once). */
  fail: new Map<string, { status: number; body: object }>(),
  /** How many times Instagram still says "working on it" for a container. */
  igBusy: 0,
  made: 0,
  /** Posts Instagram lists besides the usual ones (for one test). */
  more: [] as object[],
  /** The same for the posts of the Facebook Page. */
  moreFb: [] as object[],
  /** The only pages the sign-in runs (for one test); null: all of them. */
  only: null as string[] | null,
  reset() { this.calls = []; this.fail.clear(); this.igBusy = 0; this.more = []; this.moreFb = []; this.only = null },
  posted(path: string) { return this.calls.filter((c) => c.method === 'POST' && c.path.endsWith(path)) },
}
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

async function pretend(url: string, init?: RequestInit): Promise<Response> {
  const u = new URL(url)
  const path = u.pathname.replace(/^\/v[\d.]+/, '')
  const params: Record<string, string> = Object.fromEntries(u.searchParams)
  if (init?.body instanceof URLSearchParams) for (const [k, v] of init.body) params[k] = v
  const method = (init?.method ?? 'GET').toUpperCase()
  net.calls.push({ method, path, params })
  for (const [part, answer] of net.fail) if (path.includes(part)) { net.fail.delete(part); return json(answer.body, answer.status) }
  const today = new Date()
  const ago = (days: number) => new Date(today.getTime() - days * 86400000).toISOString()

  if (path === '/oauth/access_token') return json(params.grant_type ? { access_token: LONG, expires_in: 5184000 } : { access_token: 'short-key' })
  if (path === '/me') return json({ id: 'user-1', name: 'Sam at Facebook' })
  if (path === '/me/permissions') return json({ data: [{ permission: 'pages_show_list', status: 'granted' }, { permission: 'instagram_basic', status: 'granted' }] })
  if (path === '/me/accounts') return json({ data: [
    { id: 'page-1', name: 'RTI Recycling', link: 'https://www.facebook.com/rti', username: 'rti', access_token: KEY, followers_count: net.fbFollowers,
      instagram_business_account: { id: 'ig-1', username: 'rti', name: 'RTI', followers_count: net.igFollowers } },
    { id: 'page-2', name: 'Another Page', link: 'https://www.facebook.com/another', access_token: `${KEY}-2`, followers_count: 10 },
  ].filter((p) => !net.only || net.only.includes(p.id)) })
  // Instagram
  if (path === '/ig-1' && method === 'GET') return json({ followers_count: net.igFollowers })
  if (path === '/ig-1/insights') return json({ data: [{ name: 'reach', total_value: { value: 900 } }, { name: 'views', total_value: { value: 1500 } }, { name: 'total_interactions', total_value: { value: 80 } }] })
  if (path === '/ig-1/media' && method === 'GET') return json({ data: [
    { id: 'ig-old-1', caption: 'A reel from before Metriq', media_type: 'VIDEO', media_product_type: 'REELS', permalink: 'https://www.instagram.com/reel/old1/', thumbnail_url: 'https://cdn.example/old1.jpg', timestamp: ago(3), like_count: 90, comments_count: 10 },
    { id: 'ig-old-2', caption: 'A picture', media_type: 'IMAGE', media_product_type: 'FEED', permalink: 'https://www.instagram.com/p/old2/', media_url: 'https://cdn.example/old2.jpg', timestamp: ago(5), like_count: 40, comments_count: 4 },
    { id: 'ig-ancient', caption: 'Long ago', media_type: 'IMAGE', permalink: 'https://www.instagram.com/p/ancient/', timestamp: ago(400), like_count: 1, comments_count: 0 },
    ...net.more,
  ] })
  if (path === '/ig-old-1/insights') return json({ data: [{ name: 'reach', values: [{ value: 4000 }] }, { name: 'views', values: [{ value: 9000 }] }, { name: 'likes', values: [{ value: 100 }] }, { name: 'comments', values: [{ value: 12 }] }, { name: 'shares', values: [{ value: 8 }] }, { name: 'saved', values: [{ value: 30 }] }] })
  if (path === '/ig-old-2/insights') return json({ data: [{ name: 'reach', values: [{ value: 1000 }] }, { name: 'likes', values: [{ value: 40 }] }, { name: 'comments', values: [{ value: 4 }] }, { name: 'shares', values: [{ value: 1 }] }, { name: 'saved', values: [{ value: 5 }] }] })
  if (path === '/ig-1/media' && method === 'POST') return json({ id: `container-${++net.made}` })
  if (/^\/container-\d+$/.test(path)) { if (net.igBusy > 0) { net.igBusy--; return json({ status_code: 'IN_PROGRESS' }) } return json({ status_code: 'FINISHED' }) }
  if (path === '/ig-1/media_publish') return json({ id: `ig-new-${params.creation_id}` })
  if (/^\/ig-new-[^/]+$/.test(path) && method === 'GET') return json({ permalink: `https://www.instagram.com/p/${path.slice(1)}/` })
  // Facebook
  if (path === '/page-1' && method === 'GET') return json({ followers_count: net.fbFollowers, fan_count: net.fbFollowers })
  if (path === '/page-1/insights') return json({ data: [] })
  if (path === '/page-2' && method === 'GET') return json({ followers_count: 10, fan_count: 10 })
  if (path === '/page-2/insights' || path === '/page-2/published_posts') return json({ data: [] })
  if (path === '/page-1/published_posts') return json({ data: [
    { id: 'page-1_500', message: 'A link we shared', created_time: ago(2), permalink_url: 'https://www.facebook.com/rti/posts/500', attachments: { data: [{ media_type: 'link' }] },
      shares: { count: 3 }, reactions: { summary: { total_count: 20 } }, comments: { summary: { total_count: 2 } },
      insights: { data: [{ name: 'post_media_view', values: [{ value: 700 }] }, { name: 'post_total_media_view_unique', values: [{ value: 500 }] }, { name: 'post_clicks', values: [{ value: 25 }] }] } },
    ...net.moreFb,
  ] })
  if (path === '/page-1/photos') { const n = ++net.made; return json({ id: `photo-${n}`, post_id: `page-1_${n}` }) }
  if (path === '/page-1/feed') return json({ id: `page-1_${++net.made}` })
  if (/^\/page-1_\d+$/.test(path) && method === 'GET') return json({ permalink_url: `https://www.facebook.com/rti/posts/${path.split('_')[1]}` })
  if (path.endsWith('/comments') && method === 'POST') return json({ id: 'comment-1' })
  return json({ error: { message: `The pretend network has no answer for ${method} ${path}`, code: 100 } }, 400)
}

let insta = ''
let fb = ''
let x = ''
let connectionId = ''

/** Sign in at the pretend network the way a browser would: start, then come back with the state and the cookie. */
async function signIn(who: Who, slug = S) {
  const start = await post(who, `/api/social/projects/${slug}/connect/meta`).expect(200)
  const state = new URL(start.body.url).searchParams.get('state')!
  const cookie = (start.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ')
  return { start, state, cookie, back: () => request(app).get(`/api/social/connect/meta/callback?code=the-code&state=${encodeURIComponent(state)}`).set('Cookie', cookie) }
}

/** A post with one square JPEG, approved and scheduled for `at`, going to the accounts given. */
async function scheduled(title: string, accountIds: string[], at = inAnHour(), body: object = {}): Promise<string> {
  const made = await post(sam, `/api/social/projects/${S}/posts`, { title, format: 'IMAGE', caption: `${title}, in words.`, hashtags: '#rti', accountIds, ...body }).expect(201)
  const id = made.body.post.id as string
  await upload(sam, id, 'square.jpg', jpeg(1080, 1080)).expect(201)
  await step(lead, id, { step: 'APPROVE' }).expect(200)
  await step(sam, id, { step: 'SCHEDULE', scheduledAt: at }).expect(200)
  return id
}
const due = (id: string) => prisma.socialPost.update({ where: { id }, data: { scheduledAt: new Date(Date.now() - 60000) } })
const targetsOf = async (id: string) => Object.fromEntries((await prisma.socialPostTarget.findMany({ where: { postId: id }, include: { profile: { select: { platform: true } } } })).map((t) => [t.profile.platform as string, t]))

// The app keys of the networks, as this process had them: put back at the end, so the test files that run
// after this one in the same process do not find a server that "has keys for Meta".
const KEYS = ['META_APP_ID', 'META_APP_SECRET', 'META_LOGIN_CONFIG_ID', 'LINKEDIN_CLIENT_ID'] as const
const keysBefore = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))

beforeAll(async () => {
  w = await seedWorld()
  for (const k of FLAGS) await setCompanyFlag(k, HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  process.env.META_APP_ID = 'pretend-app'
  process.env.META_APP_SECRET = 'pretend-app-secret'
  delete process.env.LINKEDIN_CLIENT_ID
  delete process.env.META_LOGIN_CONFIG_ID
  setNetFetch(pretend as never)
  const mkt = await prisma.department.create({ data: { type: 'MARKETING', name: 'Marketing' } })
  const [social, content] = await Promise.all([
    prisma.subDepartment.create({ data: { name: 'Social Media', slug: 'social', departmentId: mkt.id } }),
    prisma.subDepartment.create({ data: { name: 'Content', slug: 'content', departmentId: mkt.id } }),
  ])
  const passwordHash = await hashPassword('Password123!')
  const mk = async (name: string, role: Role, subDepartmentId?: string): Promise<Who> => {
    const u = await prisma.user.create({ data: { name, email: `${name.replace(/\s+/g, '.').toLowerCase()}@test.local`, role, status: 'ACTIVE', isActive: true, passwordHash, departmentId: mkt.id, subDepartmentId } })
    return { id: u.id, role: u.role }
  }
  lead = await mk('Mona Lead', 'TEAM_LEAD')
  sam = await mk('Sam Social', 'MEMBER', social.id)
  cora = await mk('Cora Content', 'MEMBER', content.id)
  dana = w.itadMember
  await post(sam, '/api/social/projects', {
    name: 'RTI', accounts: [{ platform: 'INSTAGRAM', handle: '@rti' }, { platform: 'FACEBOOK', handle: 'RTI Recycling', url: 'https://facebook.com/rti/' }, { platform: 'X', handle: '@rti' }],
  }).expect(201)
  const accounts = (await get(sam, `/api/social/projects/${S}`).expect(200)).body.project.accounts as { id: string; platform: string }[]
  insta = accounts.find((a) => a.platform === 'INSTAGRAM')!.id
  fb = accounts.find((a) => a.platform === 'FACEBOOK')!.id
  x = accounts.find((a) => a.platform === 'X')!.id
  await post(sam, `/api/social/projects/${S}/members`, { userId: dana.id, role: 'MEMBER', job: 'DESIGN' }).expect(201)
})
afterAll(async () => {
  setNetFetch(null)
  for (const k of KEYS) { if (keysBefore[k] === undefined) delete process.env[k]; else process.env[k] = keysBefore[k] }
  for (const k of FLAGS) await setCompanyFlag(k, HOME_COMPANY_ID, null, 'test')
  await prisma.$disconnect()
})
beforeEach(() => net.reset())

describe('connecting an account to its network', () => {
  it('says which networks can be connected, and only whoever runs the project starts a sign-in', async () => {
    const s = await get(sam, '/api/social/connect/setup').expect(200)
    expect(s.body).toMatchObject({ on: true, publish: true, connections: [] })
    expect(s.body.networks.find((n: { key: string }) => n.key === 'META')).toMatchObject({ ready: true, platforms: ['FACEBOOK', 'INSTAGRAM'] })
    expect(s.body.networks.find((n: { key: string }) => n.key === 'LINKEDIN')).toMatchObject({ ready: false })
    // The server's keys are in use, and the company has none of its own.
    expect(s.body.networks.find((n: { key: string }) => n.key === 'META')).toMatchObject({ keys: 'SERVER', app: null })
    expect(s.body.networks.find((n: { key: string }) => n.key === 'LINKEDIN')).toMatchObject({ keys: null, app: null })
    // What goes into the network's developer app is told to whoever sets it up from a project.
    expect(s.body.networks[0].redirect).toMatch(/\/api\/social\/connect\/meta\/callback$/)
    // The names of the server's settings are for whoever runs the server, nobody else.
    expect(s.body.networks[0].env).toBeUndefined()
    const forAdmin = (await get(w.superAdmin, '/api/social/connect/setup').expect(200)).body.networks.find((n: { key: string }) => n.key === 'META')
    expect(forAdmin.env).toEqual(['META_APP_ID', 'META_APP_SECRET'])
    expect(forAdmin.redirect).toMatch(/\/api\/social\/connect\/meta\/callback$/)

    await post(dana, `/api/social/projects/${S}/connect/meta`).expect(403)
    await post(cora, `/api/social/projects/${S}/connect/meta`).expect(404)
    await post(sam, `/api/social/projects/${S}/connect/tiktok`).expect(404)
    const no = await post(sam, `/api/social/projects/${S}/connect/linkedin`).expect(409)
    expect(no.body.error).toMatch(/LinkedIn is not set up yet: press "Set up"/)
    const { start } = await signIn(sam)
    expect(start.body.url).toMatch(/^https:\/\/www\.facebook\.com\/v[\d.]+\/dialog\/oauth\?/)
    expect(start.body.url).toContain('client_id=pretend-app')
    expect(start.body.url).not.toContain('pretend-app-secret')
    expect(decodeURIComponent(start.body.url)).toContain('/api/social/connect/meta/callback')
  })

  it('a sign-in that is changed, or comes back in another browser, connects nothing', async () => {
    const a = await signIn(sam)
    const bad = await request(app).get(`/api/social/connect/meta/callback?code=the-code&state=${encodeURIComponent(a.state)}`).expect(302)
    expect(bad.headers.location).toMatch(/connect=failed/)
    const other = await signIn(lead)
    const mixed = await request(app).get(`/api/social/connect/meta/callback?code=the-code&state=${encodeURIComponent(a.state)}`).set('Cookie', other.cookie).expect(302)
    expect(mixed.headers.location).toMatch(/connect=failed/)
    const [body, sig] = a.state.split('.')
    const forged = await request(app).get(`/api/social/connect/meta/callback?code=the-code&state=${encodeURIComponent(`${body}x.${sig}`)}`).set('Cookie', a.cookie).expect(302)
    expect(forged.headers.location).toMatch(/connect=failed/)
    const cancelled = await request(app).get(`/api/social/connect/meta/callback?error=access_denied&state=${encodeURIComponent(a.state)}`).set('Cookie', a.cookie).expect(302)
    expect(cancelled.headers.location).toMatch(/connect=cancelled/)
    expect(await prisma.socialConnection.count()).toBe(0)
    expect(net.calls).toHaveLength(0)
  })

  it('after the sign-in the accounts that are plainly these pages are tied, every other page comes in as an account, all are read at once, and no key ever reaches a screen', async () => {
    const a = await signIn(sam)
    const back = await a.back().expect(302)
    const to = new URL(back.headers.location)
    expect(to.pathname).toBe(`/app/social/p/${S}`)
    expect(Object.fromEntries(to.searchParams)).toMatchObject({ view: 'settings', connect: 'ok', network: 'META', linked: '3', added: '3', found: '3' })
    connectionId = to.searchParams.get('id')!
    // The page no account was typed for came in by itself, as a new account of the project (the way Mixpost brings in a business account).
    const another = await prisma.brandProfile.findFirstOrThrow({ where: { externalId: 'page-2' } })
    expect(another).toMatchObject({ platform: 'FACEBOOK', handle: 'Another Page', connectionId, brandId: (await prisma.brandProfile.findUniqueOrThrow({ where: { id: fb } })).brandId })
    // The first read is not waited for by the sign-in page (a dozen accounts take longer than a browser waits): it follows at once.
    await until(async () => (await prisma.brandProfile.count({ where: { id: { in: [insta, fb] }, syncedAt: { not: null } } })) === 2 && (await prisma.socialNetPost.count()) === 3)

    const rows = await prisma.brandProfile.findMany({ where: { id: { in: [insta, fb, x] } } })
    const ig = rows.find((r) => r.id === insta)!, page = rows.find((r) => r.id === fb)!
    expect(ig).toMatchObject({ externalId: 'ig-1', externalName: 'RTI', connectionId, handle: '@rti' })
    expect(page).toMatchObject({ externalId: 'page-1', externalName: 'RTI Recycling', connectionId })
    expect(rows.find((r) => r.id === x)!.externalId).toBeNull()
    // Sealed where they are kept.
    const kept = await prisma.socialConnection.findUniqueOrThrow({ where: { id: connectionId } })
    expect(kept).toMatchObject({ network: 'META', externalId: 'user-1', name: 'Sam at Facebook', status: 'OK', connectedById: sam.id })
    for (const box of [kept.tokenBox, ig.tokenBox!, page.tokenBox!]) { expect(box).not.toContain(KEY); expect(box).not.toContain(LONG) }

    // Read straight away: today's count, and the posts of the last 90 days with their numbers.
    const today = companyToday()
    const counts = await prisma.socialAccountStat.findMany({ where: { profileId: { in: [insta, fb] } } })
    expect(counts.map((c) => [c.profileId === insta ? 'ig' : 'fb', c.date.toISOString().slice(0, 10), c.followers, c.source, c.enteredById]).sort()).toEqual([['fb', today, 2000, 'AUTO', sam.id], ['ig', today, 5000, 'AUTO', sam.id]])
    const posts = await prisma.socialNetPost.findMany({ orderBy: { externalId: 'asc' } })
    expect(posts.map((p) => p.externalId)).toEqual(['ig-old-1', 'ig-old-2', 'page-1_500'])
    expect(posts[0]).toMatchObject({ kind: 'REEL', reach: 4000, views: 9000, likes: 100, comments: 12, shares: 8, saves: 30, clicks: null })
    expect(posts[2]).toMatchObject({ kind: 'LINK', reach: 500, views: 700, likes: 20, comments: 2, shares: 3, clicks: 25 })

    const project = await get(sam, `/api/social/projects/${S}`).expect(200)
    const link = (id: string) => project.body.project.accounts.find((p: { id: string }) => p.id === id).link
    expect(link(insta)).toMatchObject({ connected: true, name: 'RTI', error: null, reconnect: false, network: { key: 'META', ready: true } })
    expect(link(x)).toMatchObject({ connected: false, network: null })
    const setup = await get(sam, '/api/social/connect/setup').expect(200)
    expect(setup.body.connections).toEqual([expect.objectContaining({ id: connectionId, network: 'META', name: 'Sam at Facebook', status: 'OK', mine: true, accounts: 3 })])
    const pages = await get(sam, `/api/social/connections/${connectionId}/accounts?project=${S}`).expect(200)
    expect(pages.body.accounts.map((p: { name: string; linkedTo: { here: boolean } | null }) => [p.name, p.linkedTo?.here ?? null])).toEqual([['RTI Recycling', true], ['RTI', true], ['Another Page', true]])
    for (const body of [project.body, setup.body, pages.body, (await get(sam, '/api/social/analytics')).body]) {
      const text = JSON.stringify(body)
      expect(text).not.toContain(KEY); expect(text).not.toContain(LONG); expect(text).not.toMatch(/tokenBox|refreshBox|access_token/)
    }
    // Someone else's sign-in is not theirs to use, unless they run every project.
    expect((await get(dana, '/api/social/connect/setup').expect(200)).body.connections).toEqual([])
    await get(dana, `/api/social/connections/${connectionId}/accounts?project=${S}`).expect(404)
    expect((await get(lead, '/api/social/connect/setup').expect(200)).body.connections).toHaveLength(1)
    expect(await prisma.auditLog.count({ where: { action: 'social.connect' } })).toBe(1)
  })

  it('a page is tied by hand, to one project only; an account disconnected keeps its counts', async () => {
    const other = await post(sam, '/api/social/projects', { name: 'Second Brand' }).expect(201)
    const slug = other.body.project.slug as string
    // "Add all" on the sign-in: nothing new for a project whose pages are all connected elsewhere.
    expect((await post(sam, `/api/social/projects/${slug}/connections/${connectionId}/add-all`).expect(200)).body).toEqual({ added: 0, found: 3, elsewhere: 0, projects: [] })
    await post(dana, `/api/social/projects/${S}/connections/${connectionId}/add-all`).expect(403)
    // RTI does not post on the page that came in by itself: "Not used any more" lets it go, and another project can take it.
    const came = await prisma.brandProfile.findFirstOrThrow({ where: { externalId: 'page-2' } })
    await patch(sam, `/api/social/accounts/${came.id}`, { status: 'ARCHIVED' }).expect(200)
    expect(await prisma.brandProfile.findUniqueOrThrow({ where: { id: came.id } })).toMatchObject({ status: 'ARCHIVED', externalId: null })
    const taken = await post(sam, `/api/social/projects/${slug}/link`, { connectionId, platform: 'FACEBOOK', externalId: 'page-1' }).expect(409)
    expect(taken.body.error).toMatch(/already connected in the project RTI/)
    await post(dana, `/api/social/projects/${S}/link`, { connectionId, platform: 'FACEBOOK', externalId: 'page-2' }).expect(403)
    await post(sam, `/api/social/projects/${slug}/link`, { connectionId, platform: 'FACEBOOK', externalId: 'page-9' }).expect(404)
    // No account named: the page becomes an account of the project.
    const made = await post(sam, `/api/social/projects/${slug}/link`, { connectionId, platform: 'FACEBOOK', externalId: 'page-2' }).expect(201)
    expect(made.body.read).toMatchObject({ ok: true, followers: 10, posts: 0 })
    const second = await prisma.brandProfile.findUniqueOrThrow({ where: { id: made.body.accountId } })
    expect(second).toMatchObject({ platform: 'FACEBOOK', handle: 'Another Page', externalId: 'page-2', url: 'https://www.facebook.com/another' })
    // An account of another project, or of another network, cannot take the page.
    await post(sam, `/api/social/projects/${slug}/link`, { connectionId, platform: 'FACEBOOK', externalId: 'page-2', accountId: x }).expect(404)

    await post(dana, `/api/social/accounts/${second.id}/unlink`).expect(404)
    await post(sam, `/api/social/accounts/${second.id}/unlink`).expect(200)
    await post(sam, `/api/social/accounts/${second.id}/unlink`).expect(409)
    expect(await prisma.brandProfile.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ externalId: null, connectionId: null, tokenBox: null })
    await post(sam, `/api/social/accounts/${second.id}/sync`).expect(409)
    expect(await prisma.socialAccountStat.count({ where: { profileId: second.id } })).toBe(1)

    const addAll = async () => (await post(sam, `/api/social/projects/${slug}/connections/${connectionId}/add-all`).expect(200)).body
    const page2 = () => prisma.brandProfile.findUniqueOrThrow({ where: { id: second.id } })
    // "Add all" first ties the typed account that is plainly a page (here by its link), so no account is made twice.
    await patch(sam, `/api/social/accounts/${second.id}`, { handle: 'Our Facebook' }).expect(200)
    expect(await addAll()).toMatchObject({ added: 1, found: 3, elsewhere: 0 })
    expect(await page2()).toMatchObject({ externalId: 'page-2', connectionId, handle: 'Our Facebook' })
    expect(await prisma.brandProfile.count({ where: { brandId: second.brandId } })).toBe(1)
    await post(sam, `/api/social/accounts/${second.id}/unlink`).expect(200)

    // A typed account that is not plainly a page: "RTI Recycling" carries the name of the project RTI, so "Another Page"
    // is the one Facebook page of the sign-in for this project, and the one typed Facebook account of it is that page.
    await patch(sam, `/api/social/accounts/${second.id}`, { url: null }).expect(200)
    expect(await addAll()).toMatchObject({ added: 1, found: 3, elsewhere: 0 })
    expect(await page2()).toMatchObject({ externalId: 'page-2', handle: 'Our Facebook' })
    expect(await prisma.brandProfile.count({ where: { brandId: second.brandId } })).toBe(1)
    await post(sam, `/api/social/accounts/${second.id}/unlink`).expect(200)
    net.only = ['page-2']

    // A project per brand: a page goes to the project whose name it carries, not to the one the sign-in came from.
    // (Tied, the account took the page's link; without it, nothing in this project is plainly that page.)
    await patch(sam, `/api/social/accounts/${second.id}`, { url: null }).expect(200)
    const brand = (await post(sam, '/api/social/projects', { name: 'Another', accounts: [{ platform: 'FACEBOOK', handle: 'Facebook' }] }).expect(201)).body.project
    expect(await addAll()).toEqual({ added: 0, found: 1, elsewhere: 1, projects: ['Another'] })
    const there = await prisma.brandProfile.findFirstOrThrow({ where: { brandId: brand.id, platform: 'FACEBOOK' } })
    expect(there).toMatchObject({ externalId: 'page-2', connectionId, handle: 'Facebook' })
    expect((await page2()).externalId).toBeNull()
    await post(sam, `/api/social/accounts/${there.id}/unlink`).expect(200)
    await patch(sam, `/api/social/accounts/${there.id}`, { status: 'ARCHIVED' }).expect(200)
  })
})

describe('reading the numbers', () => {
  it('"Read now" takes the count of today again; the hourly reader leaves alone what was read lately', async () => {
    net.igFollowers = 5120
    const r = await post(dana, `/api/social/accounts/${insta}/sync`).expect(200)
    expect(r.body.read).toMatchObject({ ok: true, followers: 5120, posts: 2, error: null })
    const counts = await prisma.socialAccountStat.findMany({ where: { profileId: insta } })
    expect(counts).toHaveLength(1)
    expect(counts[0].followers).toBe(5120)
    await post(cora, `/api/social/accounts/${insta}/sync`).expect(404)
    net.reset()
    expect(await runAsCompany(HOME_COMPANY_ID, () => syncTick())).toBe(0)
    expect(net.calls).toHaveLength(0)
    // Seven hours on, both are read again.
    expect(await runAsCompany(HOME_COMPANY_ID, () => syncTick(new Date(Date.now() + 7 * 3600000)))).toBe(2)
  })

  it('a count from before and the count of today give the growth, by network and all together', async () => {
    const today = companyToday()
    const back = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10)
    await post(sam, `/api/social/projects/${S}/stats`, { date: back(10), rows: [{ accountId: insta, followers: 4900 }, { accountId: fb, followers: 2050 }, { accountId: x, followers: 300 }] }).expect(201)
    await post(sam, `/api/social/projects/${S}/stats`, { date: today, rows: [{ accountId: x, followers: 330 }] }).expect(201)

    const a = (await get(sam, `/api/social/analytics?project=${S}`).expect(200)).body
    const of = (platform: string) => a.networks.find((n: { platform: string }) => n.platform === platform)
    expect(of('INSTAGRAM')).toMatchObject({ label: 'Instagram', accounts: 1, connected: 1, followers: { followers: 5120, net: 220 }, posts: { posts: 2, reach: 5000, views: 9000, likes: 140, comments: 16, shares: 9, saves: 35, interactions: 200, rateOf: 'reach' } })
    expect(of('INSTAGRAM').posts.rate).toBeCloseTo(200 / 5000, 6)
    expect(of('FACEBOOK')).toMatchObject({ connected: 1, followers: { followers: 2000, net: -50 }, posts: { posts: 1, reach: 500, likes: 20, comments: 2, shares: 3, saves: null, clicks: 25, interactions: 25 } })
    expect(of('X')).toMatchObject({ connected: 0, followers: { followers: 330, net: 30 }, posts: { posts: 0, reach: null, interactions: null, rate: null } })
    // Everything together: the totals are divided, the rates are not averaged.
    expect(a.followers).toMatchObject({ followers: 7450, net: 200, accounts: 3, compared: 3 })
    expect(a.posts).toMatchObject({ posts: 3, reach: 5500, views: 9700, interactions: 225, clicks: 25 })
    expect(a.posts.rate).toBeCloseTo(225 / 5500, 6)
    expect(a.top[0]).toMatchObject({ platform: 'INSTAGRAM', kind: 'REEL', interactions: 150, source: 'NETWORK', postId: null })
    expect(a.list).toHaveLength(3)
    expect(a.accounts.find((r: { id: string }) => r.id === insta)).toMatchObject({ connected: true, connectable: true, stale: false, posts: { posts: 2 } })
    expect(a.accounts.find((r: { id: string }) => r.id === x)).toMatchObject({ connected: false, connectable: false })
    expect(a.series.points.reduce((n: number, p: { posts: number }) => n + p.posts, 0)).toBe(3)

    // One network, one account.
    const ig = (await get(sam, '/api/social/analytics?network=INSTAGRAM').expect(200)).body
    expect(ig.networks.map((n: { platform: string }) => n.platform)).toEqual(['INSTAGRAM'])
    expect(ig.posts.posts).toBe(2)
    expect((await get(sam, `/api/social/analytics?account=${fb}`).expect(200)).body.posts).toMatchObject({ posts: 1, reach: 500 })
    // A period before any of it: nothing went out, and nothing is invented.
    const old = (await get(sam, `/api/social/analytics?from=${back(60)}&to=${back(40)}`).expect(200)).body
    expect(old.posts).toMatchObject({ posts: 0, reach: null, rate: null })
    // Someone outside the project sees none of it; someone in it sees it.
    expect((await get(cora, '/api/social/analytics').expect(200)).body).toMatchObject({ accounts: [], networks: [], list: [], posts: { posts: 0 } })
    await get(cora, `/api/social/analytics?project=${S}`).expect(404)
    expect((await get(dana, '/api/social/analytics').expect(200)).body.posts.posts).toBe(3)
    await get(sam, '/api/social/analytics?from=nonsense').expect(400)

    const csv = await get(sam, `/api/social/analytics?project=${S}&csv=networks`).expect(200)
    expect(csv.headers['content-type']).toMatch(/text\/csv/)
    expect(csv.text).toContain('Instagram,1,1,5120,220')
    const list = await get(sam, `/api/social/analytics?project=${S}&csv=posts`).expect(200)
    expect(list.text.split('\r\n')).toHaveLength(4)
    expect(list.text).toContain('Read by Metriq')
    const count = (await get(sam, `/api/social/accounts/${insta}/stats`).expect(200)).body.rows
    expect(count.map((r: { source: string }) => r.source)).toEqual(['AUTO', 'MANUAL'])
  })

  it('a key the network no longer takes: the sign-in is marked, its maker told once, the screen says to connect again', async () => {
    const before = (await notes(sam)).length
    net.fail.set('/page-1', { status: 400, body: { error: { message: 'Error validating access token: the session has been invalidated', code: 190, error_subcode: 460 } } })
    const r = await post(sam, `/api/social/accounts/${fb}/sync`).expect(200)
    expect(r.body.read).toMatchObject({ ok: false, reconnect: true })
    expect(r.body.read.error).toMatch(/session has been invalidated/)
    expect(await prisma.socialConnection.findUniqueOrThrow({ where: { id: connectionId } })).toMatchObject({ status: 'EXPIRED' })
    const told = await notes(sam)
    expect(told).toHaveLength(before + 1)
    expect(told[told.length - 1].title).toMatch(/sign in again/)
    const project = await get(sam, `/api/social/projects/${S}`).expect(200)
    expect(project.body.project.accounts.find((p: { id: string }) => p.id === fb).link).toMatchObject({ connected: true, reconnect: true })
    // The hourly reader leaves a broken sign-in alone, and a second failure does not tell again.
    expect(await runAsCompany(HOME_COMPANY_ID, () => syncTick(new Date(Date.now() + 9 * 3600000)))).toBe(0)
    expect(await notes(sam)).toHaveLength(before + 1)

    // Signing in again mends it, for every account that goes through it.
    await (await signIn(sam)).back().expect(302)
    expect(await prisma.socialConnection.findUniqueOrThrow({ where: { id: connectionId } })).toMatchObject({ status: 'OK', lastError: null })
    expect(await prisma.socialConnection.count()).toBe(1)
    expect((await post(sam, `/api/social/accounts/${fb}/sync`).expect(200)).body.read).toMatchObject({ ok: true, followers: 2000 })
  })
})

describe('a post that Metriq sends out', () => {
  it('a connected account is posted by Metriq unless told otherwise; what a network would refuse stops the schedule', async () => {
    const made = await post(sam, `/api/social/projects/${S}/posts`, { title: 'Wrong file', format: 'IMAGE', caption: 'Words', accountIds: [insta, fb, x] }).expect(201)
    const id = made.body.post.id as string
    const of = (body: { post: { targets: { platform: string }[] } }, platform: string) => body.post.targets.find((t) => t.platform === platform) as unknown as Record<string, unknown>
    expect(of(made.body, 'INSTAGRAM')).toMatchObject({ auto: true, connected: true, canAuto: true, kind: 'POST', state: null })
    expect(of(made.body, 'X')).toMatchObject({ auto: false, connected: false, canAuto: false })
    // Instagram needs a picture or a video at all.
    expect(made.body.post.problems.some((p: { accountId: string; stops: boolean; field: string }) => p.accountId === insta && p.stops && p.field === 'media')).toBe(true)
    await patch(sam, `/api/social/posts/${id}`, { autos: { [x]: true } }).expect(422)

    const up = await upload(sam, id, 'wide.png', png(1200, 630)).expect(201)
    expect(up.body.post.assets[0]).toMatchObject({ name: 'wide.png', width: 1200, height: 630, role: 'MEDIA' })
    await step(lead, id, { step: 'APPROVE' }).expect(200)
    const no = await step(sam, id, { step: 'SCHEDULE', scheduledAt: inAnHour() }).expect(422)
    expect(no.body.error).toMatch(/^Not scheduled\./)
    expect(no.body.error).toMatch(/JPEG/)
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).stage).toBe('APPROVED')
    const check = await get(dana, `/api/social/posts/${id}/check`).expect(200)
    expect(check.body.problems.filter((p: { stops: boolean }) => p.stops).length).toBeGreaterThan(0)
    await get(cora, `/api/social/posts/${id}/check`).expect(404)

    // Told that a person posts Instagram, nothing stops it; and the choice is kept.
    const mine = await patch(sam, `/api/social/posts/${id}`, { autos: { [insta]: false } }).expect(200)
    expect(of(mine.body, 'INSTAGRAM')).toMatchObject({ auto: false })
    await step(sam, id, { step: 'SCHEDULE', scheduledAt: inAnHour() }).expect(200)
    const t = await targetsOf(id)
    expect([t.INSTAGRAM.publishState, t.FACEBOOK.publishState, t.X.publishState]).toEqual([null, 'WAITING', null])
    await step(lead, id, { step: 'REOPEN' }).expect(200)
    expect((await targetsOf(id)).FACEBOOK.publishState).toBeNull()
  })

  it('at its time it goes out to each account, the post becomes published, and the file is fetched from a signed address', async () => {
    const id = await scheduled('Goes out by itself', [insta, fb], inAnHour(), { firstComment: 'Link in bio' })
    expect(await tick()).toBe(0) // not yet
    expect(net.calls).toHaveLength(0)
    await due(id)
    expect(await tick()).toBe(2)

    const t = await targetsOf(id)
    expect(t.INSTAGRAM).toMatchObject({ publishState: 'SENT', publishError: null, attempts: 1 })
    expect(t.INSTAGRAM.externalId).toMatch(/^ig-new-container-/)
    expect(t.INSTAGRAM.publishedUrl).toMatch(/^https:\/\/www\.instagram\.com\/p\/ig-new-/)
    expect(t.FACEBOOK).toMatchObject({ publishState: 'SENT' })
    expect(t.FACEBOOK.publishedUrl).toMatch(/^https:\/\/www\.facebook\.com\/rti\/posts\/\d+$/)
    const row = await prisma.socialPost.findUniqueOrThrow({ where: { id } })
    expect(row.stage).toBe('PUBLISHED')
    expect(row.publishedAt).not.toBeNull()
    const events = await prisma.socialPostEvent.findMany({ where: { postId: id }, orderBy: { at: 'asc' } })
    expect(events.map((e) => e.type).slice(-3).sort()).toEqual(['PUBLISHED', 'SENT', 'SENT'])
    expect(events.find((e) => e.type === 'PUBLISHED')).toMatchObject({ actorId: sam.id, note: 'Posted by Metriq' })
    expect((await notes(sam)).some((n) => n.title === 'Post published' && n.body.includes('Goes out by itself'))).toBe(true)

    // What the network was given: the words with the hashtags, the key of the page, and an address of the file.
    const container = net.posted('/ig-1/media')[0]
    expect(container.params).toMatchObject({ caption: 'Goes out by itself, in words.\n\n#rti', access_token: KEY })
    const photo = net.posted('/page-1/photos')[0]
    expect(photo.params.caption).toBe('Goes out by itself, in words.\n\n#rti')
    expect(net.posted('/comments').map((c) => c.params.message)).toEqual(['Link in bio', 'Link in bio'])
    const address = new URL(container.params.image_url)
    expect(address.pathname).toMatch(/^\/api\/social\/media\/[^/]+\/\d+\/[^/]+\/media\.jpg$/)
    expect(photo.params.url).toBe(container.params.image_url)
    // That address opens without a sign-in, serves the picture as a picture, and only as long as it is signed.
    const file = await request(app).get(address.pathname).expect(200)
    expect(file.headers['content-type']).toBe('image/jpeg')
    expect(file.headers['x-content-type-options']).toBe('nosniff')
    expect(file.body.length).toBe(jpeg(1080, 1080).length)
    const parts = address.pathname.split('/') // '', api, social, media, id, exp, sig, file
    await request(app).get([...parts.slice(0, 6), `${parts[6].slice(0, -2)}xx`, parts[7]].join('/')).expect(404)
    await request(app).get([...parts.slice(0, 5), String(Number(parts[5]) + 5), ...parts.slice(6)].join('/')).expect(404)
    await request(app).get([...parts.slice(0, 5), '1', ...parts.slice(6)].join('/')).expect(404)

    // A second tick sends nothing twice.
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)
    // On the next read the post is one post in the numbers, with the Metriq post named on it.
    await prisma.socialNetPost.create({ data: { profileId: insta, brandId: row.brandId, externalId: t.INSTAGRAM.externalId!, url: t.INSTAGRAM.publishedUrl, kind: 'PHOTO', postedAt: new Date(), reach: 800, likes: 60 } })
    const a = (await get(sam, `/api/social/analytics?account=${insta}`).expect(200)).body
    const mine = a.list.filter((p: { postId: string | null }) => p.postId === id)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ title: 'Goes out by itself', source: 'NETWORK', reach: 800, likes: 60 })
  })

  it("an account the network refuses fails on its own, in the network's words; it is sent again without posting the other twice", async () => {
    const id = await scheduled('One of two fails', [insta, fb])
    await due(id)
    const before = (await notes(sam)).length
    net.fail.set('/page-1/photos', { status: 400, body: { error: { message: 'Invalid parameter', error_user_msg: 'Your photo could not be uploaded: it is too small.', code: 100 } } })
    expect(await tick()).toBe(1)
    let t = await targetsOf(id)
    expect(t.INSTAGRAM.publishState).toBe('SENT')
    expect(t.FACEBOOK).toMatchObject({ publishState: 'FAILED', publishError: 'Your photo could not be uploaded: it is too small.' })
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).stage).toBe('SCHEDULED')
    const told = (await notes(sam)).slice(before)
    expect(told.map((n) => n.title)).toEqual(['Not posted on Facebook (RTI Recycling)'])
    expect(told[0].body).toMatch(/too small/)
    const detail = await get(sam, `/api/social/posts/${id}`).expect(200)
    expect(detail.body.post.sendFailed).toBe(true)
    expect(detail.body.post.targets.find((x2: { platform: string }) => x2.platform === 'FACEBOOK')).toMatchObject({ state: 'FAILED', error: 'Your photo could not be uploaded: it is too small.' })
    // Nothing tries again by itself.
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)

    await post(cora, `/api/social/targets/${t.FACEBOOK.id}/send`).expect(404)
    await post(sam, `/api/social/targets/${t.INSTAGRAM.id}/send`).expect(409)
    await post(sam, `/api/social/targets/${t.FACEBOOK.id}/send`).expect(200)
    expect((await targetsOf(id)).FACEBOOK).toMatchObject({ publishState: 'WAITING', publishError: null, attempts: 0 })
    expect(await tick()).toBe(1)
    t = await targetsOf(id)
    expect(t.FACEBOOK.publishState).toBe('SENT')
    expect(net.posted('/ig-1/media_publish')).toHaveLength(0)
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).stage).toBe('PUBLISHED')
  })

  it('a busy network is tried again a little later; a file Instagram is still working on is waited for, and published once', async () => {
    const id = await scheduled('Busy network', [fb])
    await due(id)
    net.fail.set('/page-1/photos', { status: 400, body: { error: { message: 'Application request limit reached', code: 4 } } })
    expect(await tick()).toBe(0)
    let t = await targetsOf(id)
    expect(t.FACEBOOK).toMatchObject({ publishState: 'WAITING', attempts: 1, publishError: null })
    expect(await tick()).toBe(0) // too soon
    expect(await tick(new Date(Date.now() + 5 * 60000))).toBe(1)
    expect((await targetsOf(id)).FACEBOOK.publishState).toBe('SENT')

    const slow = await scheduled('Slow file', [insta])
    await due(slow)
    net.reset()
    net.igBusy = 9 // a send looks four times, then comes back later
    expect(await tick()).toBe(0)
    t = await targetsOf(slow)
    expect(t.INSTAGRAM).toMatchObject({ publishState: 'WAITING', attempts: 0 })
    expect((t.INSTAGRAM.step as { data: { container: string } }).data.container).toMatch(/^container-/)
    expect(await tick(new Date(Date.now() + 10000))).toBe(0) // too soon to look again
    expect(net.calls.filter((c) => c.path.startsWith('/container-'))).toHaveLength(4)
    expect(await tick(new Date(Date.now() + 60000))).toBe(0)
    expect((await targetsOf(slow)).INSTAGRAM).toMatchObject({ publishState: 'WAITING', attempts: 0 })
    expect(await tick(new Date(Date.now() + 120000))).toBe(1)
    // The file was handed over once, and published once.
    expect(net.posted('/ig-1/media')).toHaveLength(1)
    expect(net.posted('/ig-1/media_publish')).toHaveLength(1)
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id: slow } })).stage).toBe('PUBLISHED')
  })

  it('two senders at once post it once; a send cut off in the middle is not sent again', async () => {
    const id = await scheduled('Only once', [fb])
    await due(id)
    const t = await targetsOf(id)
    const both = await runAsCompany(HOME_COMPANY_ID, () => Promise.all([sendTarget(t.FACEBOOK.id), sendTarget(t.FACEBOOK.id)]))
    expect([...both].sort()).toEqual(['SENT', 'SKIPPED'])
    expect(net.posted('/page-1/photos')).toHaveLength(1)

    const cut = await scheduled('Cut off', [fb])
    await due(cut)
    const c = await targetsOf(cut)
    await prisma.socialPostTarget.update({ where: { id: c.FACEBOOK.id }, data: { publishState: 'SENDING', claimedAt: new Date(Date.now() - 45 * 60000), attempts: 1 } })
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)
    const after = (await targetsOf(cut)).FACEBOOK
    expect(after.publishState).toBe('FAILED')
    expect(after.publishError).toMatch(/Look at the account first/)

    // Facebook's own side broke half way: nobody knows whether it took the post, so there is no second try by itself.
    const maybe = await scheduled('Maybe out', [fb])
    await due(maybe)
    net.reset()
    net.fail.set('/page-1/photos', { status: 500, body: { error: { message: 'An unknown error occurred.', code: 1 } } })
    expect(await tick()).toBe(0)
    const m = (await targetsOf(maybe)).FACEBOOK
    expect(m).toMatchObject({ publishState: 'FAILED', publishError: 'An unknown error occurred. The post may be out all the same: look at the account before sending it again.' })
    expect(await tick(new Date(Date.now() + 30 * 60000))).toBe(0)
    expect(net.posted('/page-1/photos')).toHaveLength(1)
  })

  it('accounts a person posts get a reminder at the time, once; the post is published when they mark it', async () => {
    const id = await scheduled('Half by hand', [fb, x])
    await due(id)
    const before = (await notes(sam)).length
    expect(await tick()).toBe(1)
    let told = (await notes(sam)).slice(before).map((n) => n.title).sort()
    expect(told).toEqual(['Post is out, some accounts are yours', 'Time to post'])
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).stage).toBe('SCHEDULED')
    await tick()
    told = (await notes(sam)).slice(before).map((n) => n.title)
    expect(told).toHaveLength(2)
    await step(sam, id, { step: 'PUBLISH', links: [{ accountId: x, url: 'https://x.com/rti/status/1' }] }).expect(200)
    const t = await targetsOf(id)
    expect(t.FACEBOOK.publishState).toBe('SENT')
    expect(t.X).toMatchObject({ publishState: null, publishedUrl: 'https://x.com/rti/status/1' })
  })

  it('marked published by a person, or taken back, nothing is left to go out by itself', async () => {
    const id = await scheduled('Posted by hand after all', [insta, fb])
    await step(sam, id, { step: 'PUBLISH' }).expect(200)
    let t = await targetsOf(id)
    expect([t.INSTAGRAM.publishState, t.FACEBOOK.publishState]).toEqual([null, null])
    await prisma.socialPost.update({ where: { id }, data: { scheduledAt: new Date(Date.now() - 60000) } })
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)

    // A post archived while it waits does not go out either.
    const gone = await scheduled('Archived while waiting', [fb])
    await del(lead, `/api/social/posts/${gone}`).expect(200)
    await due(gone)
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)

    // An account disconnected while a post waits: that post goes back to "a person posts it".
    const waits = await scheduled('Waits for a page', [fb])
    await post(sam, `/api/social/accounts/${fb}/unlink`).expect(200)
    t = await targetsOf(waits)
    expect(t.FACEBOOK).toMatchObject({ auto: false, publishState: null })
    expect(await prisma.socialAccountStat.count({ where: { profileId: fb } })).toBeGreaterThan(0)
    expect(await prisma.socialNetPost.count({ where: { profileId: fb } })).toBeGreaterThan(0)
  })
})

describe('the files of a post', () => {
  it('a large video comes in pieces with its size and length; a cover, alt text, a crop and the way back', async () => {
    const made = await post(sam, `/api/social/projects/${S}/posts`, { title: 'A reel', format: 'REEL', caption: 'Watch', accountIds: [insta], options: { [insta]: { kind: 'REEL', shareToFeed: false } } }).expect(201)
    const id = made.body.post.id as string
    expect(made.body.post.targets[0]).toMatchObject({ kind: 'REEL', options: { kind: 'REEL', shareToFeed: false } })
    await post(sam, `/api/social/projects/${S}/posts`, { title: 'Bad option', accountIds: [insta], options: { [insta]: { nonsense: true } } }).expect(422)

    const bytes = Buffer.alloc(7 * 1024 * 1024, 7)
    await post(cora, `/api/social/posts/${id}/uploads`, { name: 'reel.mp4', size: bytes.length }).expect(404)
    await post(sam, `/api/social/posts/${id}/uploads`, { name: 'virus.exe', size: 10 }).expect(415)
    await post(sam, `/api/social/posts/${id}/uploads`, { name: 'huge.mp4', size: 300 * 1024 * 1024 }).expect(413)
    const start = await post(sam, `/api/social/posts/${id}/uploads`, { name: 'reel.mp4', mime: 'video/mp4', size: bytes.length, w: 1080, h: 1920, ms: 21000 }).expect(201)
    const { uploadId, pieceSize } = start.body as { uploadId: string; pieceSize: number }
    const piece = (who: Who, to: string, index: number, part: Buffer) => request(app).post(`/api/social/uploads/${to}/piece?index=${index}`).set(...auth(who)).set('Content-Type', 'application/octet-stream').send(part)
    await piece(dana, uploadId, 0, bytes.subarray(0, pieceSize)).expect(404) // not theirs
    await piece(sam, uploadId, 1, bytes.subarray(pieceSize)).expect(409) // out of order
    await piece(sam, uploadId, 0, bytes.subarray(0, pieceSize)).expect(200)
    await post(sam, `/api/social/uploads/${uploadId}/finish`).expect(409) // not all of it yet
    await del(sam, `/api/social/uploads/${uploadId}`).expect(204)
    const second = await post(sam, `/api/social/posts/${id}/uploads`, { name: 'reel.mp4', size: bytes.length, w: 1080, h: 1920, ms: 21000 }).expect(201)
    const id2 = second.body.uploadId as string
    await piece(sam, id2, 0, bytes.subarray(0, pieceSize)).expect(200)
    await piece(sam, id2, 0, bytes.subarray(0, pieceSize)).expect(200) // the same piece sent again is not added twice
    await piece(sam, id2, 1, bytes.subarray(pieceSize)).expect(200)
    const done = await post(sam, `/api/social/uploads/${id2}/finish`).expect(201)
    expect(done.body.post.assets).toHaveLength(1)
    expect(done.body.post.assets[0]).toMatchObject({ name: 'reel.mp4', size: bytes.length, mimeType: 'video/mp4', width: 1080, height: 1920, durationMs: 21000, role: 'MEDIA' })
    expect(done.body.post.problems.filter((p: { stops: boolean }) => p.stops)).toEqual([])

    // A picture sent in pieces is measured from the file itself, not from what the browser said (it said 10 by 10).
    const pic = png(1200, 630)
    const third = await post(sam, `/api/social/posts/${id}/uploads`, { name: 'banner.png', mime: 'image/png', size: pic.length, w: 10, h: 10 }).expect(201)
    await request(app).post(`/api/social/uploads/${third.body.uploadId}/piece?index=0&at=0`).set(...auth(sam)).set('Content-Type', 'application/octet-stream').send(pic).expect(200)
    const banner = await post(sam, `/api/social/uploads/${third.body.uploadId}/finish`).expect(201)
    expect(banner.body.post.assets.find((a: { name: string }) => a.name === 'banner.png')).toMatchObject({ width: 1200, height: 630 })
    await del(sam, `/api/social/assets/${banner.body.post.assets.find((a: { name: string }) => a.name === 'banner.png').id}`).expect(200)

    // A cover is a picture, there is one at a time, and it is not one of the files that go out.
    await upload(sam, id, 'cover.mp4', Buffer.from('x'), '&role=COVER').expect(415)
    await upload(sam, id, 'cover-1.jpg', jpeg(1080, 1920), '&role=COVER').expect(201)
    const covered = await upload(sam, id, 'cover-2.jpg', jpeg(1080, 1920), '&role=COVER').expect(201)
    const covers = covered.body.post.assets.filter((a: { role: string }) => a.role === 'COVER')
    expect(covers.map((a: { name: string }) => a.name)).toEqual(['cover-2.jpg'])
    expect(covered.body.post.assetCount).toBe(1)
    expect(covered.body.post.cover).toBe(covers[0].id)

    const alt = await patch(sam, `/api/social/assets/${covers[0].id}`, { altText: 'A forklift in the warehouse' }).expect(200)
    expect(alt.body.post.assets.find((a: { id: string }) => a.id === covers[0].id).altText).toBe('A forklift in the warehouse')
    await patch(cora, `/api/social/assets/${covers[0].id}`, { altText: 'x' }).expect(404)

    // A crop takes the file's place and the file as it was uploaded is kept, to go back to.
    const cropped = await upload(sam, id, 'cover-2.jpg', jpeg(1080, 1080), `&replaces=${covers[0].id}&crop=1:1`).expect(201)
    expect(cropped.body.post.assets.find((a: { id: string }) => a.id === covers[0].id)).toMatchObject({ width: 1080, height: 1080, crop: '1:1', cropped: true, altText: 'A forklift in the warehouse' })
    await upload(sam, id, 'x.jpg', jpeg(10, 10), '&replaces=nothing').expect(404)
    const back = await post(sam, `/api/social/assets/${covers[0].id}/original`).expect(200)
    expect(back.body.post.assets.find((a: { id: string }) => a.id === covers[0].id)).toMatchObject({ width: 1080, height: 1920, crop: null, cropped: false })
    await post(sam, `/api/social/assets/${covers[0].id}/original`).expect(409)

    // The reel goes out with its cover and without sharing to the feed.
    await step(lead, id, { step: 'APPROVE' }).expect(200)
    await step(sam, id, { step: 'SCHEDULE', scheduledAt: inAnHour() }).expect(200)
    await due(id)
    expect(await tick()).toBe(1)
    const reel = net.posted('/ig-1/media')[0].params
    expect(reel).toMatchObject({ media_type: 'REELS', share_to_feed: 'false', caption: 'Watch' })
    expect(reel.video_url).toMatch(/media\.mp4$/)
    expect(reel.cover_url).toMatch(/media\.jpg$/)
    const video = await request(app).get(new URL(reel.video_url).pathname).expect(200)
    expect(video.headers['content-type']).toBe('video/mp4')
  })

  it('a file that is not a picture or a video is never served from the open address', async () => {
    const made = await post(sam, `/api/social/projects/${S}/posts`, { title: 'A brief', accountIds: [] }).expect(201)
    await upload(sam, made.body.post.id, 'notes.html', Buffer.from('<script>alert(1)</script>')).expect(415)
    const up = await upload(sam, made.body.post.id, 'brief.pdf', Buffer.from('%PDF-1.4 a brief')).expect(201)
    const asset = up.body.post.assets[0] as { id: string; name: string }
    await request(app).get(new URL(mediaUrl(asset)).pathname).expect(404)
  })
})

// ---------- the edges of posting and reading ----------

describe('posting and reading, the edges', () => {
  it('"Post now" is the server\'s now, and "Send again" pressed twice sends once', async () => {
    await (await signIn(sam)).back().expect(302) // the Facebook page was disconnected above: tie it again
    const made = await post(sam, `/api/social/projects/${S}/posts`, { title: 'Out at once', format: 'IMAGE', caption: 'Out at once, in words.', accountIds: [fb] }).expect(201)
    const id = made.body.post.id as string
    await upload(sam, id, 'square.jpg', jpeg(1080, 1080)).expect(201)
    await step(lead, id, { step: 'APPROVE' }).expect(200)
    // The clock of the browser may be off by a day: "now" is the server's.
    await step(sam, id, { step: 'SCHEDULE', now: true, scheduledAt: new Date(Date.now() + 86400000).toISOString() }).expect(200)
    const at = (await prisma.socialPost.findUniqueOrThrow({ where: { id } })).scheduledAt!
    expect(Math.abs(at.getTime() - Date.now())).toBeLessThan(60000)

    net.fail.set('/page-1/photos', { status: 400, body: { error: { message: 'Invalid parameter', code: 100 } } })
    expect(await tick()).toBe(0)
    const t = (await targetsOf(id)).FACEBOOK
    expect(t.publishState).toBe('FAILED')
    const both = await Promise.all([post(sam, `/api/social/targets/${t.id}/send`), post(sam, `/api/social/targets/${t.id}/send`)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    net.reset()
    expect(await tick()).toBe(1)
    expect(net.posted('/page-1/photos')).toHaveLength(1)
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).stage).toBe('PUBLISHED')
  })

  it('a scheduled post changed after it was approved is held until the changes are approved', async () => {
    const id = await scheduled('Changed while it waits', [fb])
    await patch(sam, `/api/social/posts/${id}`, { caption: 'Other words than the ones approved.' }).expect(200)
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).changedAfterApproval).toBe(true)
    await due(id)
    const before = (await notes(sam)).length
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)
    const t = (await targetsOf(id)).FACEBOOK
    expect(t.publishState).toBe('WAITING')
    expect((await notes(sam)).slice(before).map((n) => n.title)).toEqual(['Not posted yet: changed after approval'])
    await tick()
    expect((await notes(sam)).slice(before)).toHaveLength(1) // said once
    // Not sent by a person either, before the changes are approved.
    await prisma.socialPostTarget.update({ where: { id: t.id }, data: { publishState: 'FAILED' } })
    expect((await post(sam, `/api/social/targets/${t.id}/send`).expect(409)).body.error).toMatch(/approve the changes first/i)
    await prisma.socialPostTarget.update({ where: { id: t.id }, data: { publishState: 'WAITING' } })

    await step(lead, id, { step: 'APPROVE' }).expect(200)
    expect(await tick()).toBe(1)
    expect(JSON.stringify(net.calls.filter((c) => c.method === 'POST').map((c) => c.params))).toMatch(/Other words than the ones approved/)
  })

  it('a post whose time passed more than three hours ago is not sent late: it says so and a person decides', async () => {
    const id = await scheduled('Stopped over the weekend', [fb])
    await prisma.socialPost.update({ where: { id }, data: { scheduledAt: new Date(Date.now() - 4 * 3600000) } })
    const before = (await notes(sam)).length
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)
    const t = (await targetsOf(id)).FACEBOOK
    expect(t.publishState).toBe('FAILED')
    expect(t.publishError).toMatch(/Its time passed 4 hours ago/)
    expect((await notes(sam)).slice(before).map((n) => n.title)).toEqual(['Not posted on Facebook (RTI Recycling)'])
    // In the archive it is left alone, however late.
    const gone = await scheduled('Late and archived', [fb])
    await del(lead, `/api/social/posts/${gone}`).expect(200)
    await prisma.socialPost.update({ where: { id: gone }, data: { scheduledAt: new Date(Date.now() - 9 * 3600000) } })
    await tick()
    expect((await targetsOf(gone)).FACEBOOK.publishState).toBe('WAITING')
    // Sent again by a person, it goes out now.
    await post(sam, `/api/social/targets/${t.id}/send`).expect(200)
    expect(await tick()).toBe(1)
    expect((await targetsOf(id)).FACEBOOK.publishState).toBe('SENT')
    // Asked for by a person and then left for hours (it was changed and nobody approved it): the three hours count from the asking.
    const stale = await scheduled('Asked for, then left', [fb])
    await prisma.socialPost.update({ where: { id: stale }, data: { scheduledAt: new Date(Date.now() - 9 * 3600000) } })
    await prisma.socialPostTarget.update({ where: { id: (await targetsOf(stale)).FACEBOOK.id }, data: { step: { notBefore: Date.now() - 4 * 3600000 } } })
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)
    expect((await targetsOf(stale)).FACEBOOK.publishState).toBe('FAILED')
  })

  it('when nobody knows whether the network took it, it is not sent again by itself, also not by moving its time', async () => {
    const id = await scheduled('Perhaps out', [fb])
    await due(id)
    net.reset()
    net.fail.set('/page-1/photos', { status: 500, body: { error: { message: 'An unknown error occurred', code: 1 } } })
    expect(await tick()).toBe(0)
    const t = (await targetsOf(id)).FACEBOOK
    expect(t.publishState).toBe('FAILED')
    expect(t.publishError).toMatch(/An unknown error occurred\. The post may be out all the same: look at the account before sending it again/)
    // Moved to another time: an account that plainly failed would wait again; this one stays until a person has looked.
    await step(sam, id, { step: 'SCHEDULE', scheduledAt: inAnHour() }).expect(200)
    expect((await targetsOf(id)).FACEBOOK).toMatchObject({ publishState: 'FAILED', publishError: t.publishError })
    await due(id)
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.posted('/page-1/photos')).toHaveLength(0)
    // A person looked, and it is not there: sent again, it goes out.
    await post(sam, `/api/social/targets/${t.id}/send`).expect(200)
    expect(await tick()).toBe(1)
    expect(net.posted('/page-1/photos')).toHaveLength(1)
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).stage).toBe('PUBLISHED')
  })

  it('a question the network did not answer in the middle of a send is asked again: nothing was posted, so nothing is said to be out', async () => {
    const id = await scheduled('Asked twice', [insta])
    await due(id)
    net.reset()
    net.fail.set('/container-', { status: 500, body: { error: { message: 'An unexpected error has occurred', code: 2 } } })
    expect(await tick()).toBe(0)
    expect((await targetsOf(id)).INSTAGRAM).toMatchObject({ publishState: 'WAITING', publishError: null })
    expect(net.posted('/ig-1/media_publish')).toHaveLength(0)
    expect(await tick(new Date(Date.now() + 10 * 60000))).toBe(1)
    expect(net.posted('/ig-1/media_publish')).toHaveLength(1)
    expect((await targetsOf(id)).INSTAGRAM.publishState).toBe('SENT')
  })

  it('an account Metriq was to post, posted by a person after all: its link takes it off the list and the post is published', async () => {
    const id = await scheduled('One by Metriq, one by hand after all', [insta, fb])
    await due(id)
    net.fail.set('/page-1/photos', { status: 400, body: { error: { message: 'Invalid parameter', code: 100 } } })
    expect(await tick()).toBe(1)
    let t = await targetsOf(id)
    expect([t.INSTAGRAM.publishState, t.FACEBOOK.publishState]).toEqual(['SENT', 'FAILED'])
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).stage).toBe('SCHEDULED')
    await put(sam, `/api/social/targets/${t.FACEBOOK.id}`, { publishedUrl: 'https://www.facebook.com/rti/posts/777' }).expect(200)
    t = await targetsOf(id)
    expect(t.FACEBOOK).toMatchObject({ publishState: null, publishError: null, publishedUrl: 'https://www.facebook.com/rti/posts/777' })
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id } })).stage).toBe('PUBLISHED')
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.posted('/page-1/photos')).toHaveLength(0)
  })

  it('a post Metriq is in the middle of posting is not changed under it: not its words, its files, its time or its stage', async () => {
    const id = await scheduled('Half way out', [insta])
    const t = (await targetsOf(id)).INSTAGRAM
    await prisma.socialPostTarget.update({ where: { id: t.id }, data: { step: { data: { container: 'container-9' }, notBefore: Date.now() + 30000 } } })
    const busy = /Metriq is posting this right now/
    expect((await patch(sam, `/api/social/posts/${id}`, { caption: 'Other words' }).expect(409)).body.error).toMatch(busy)
    // The file the network is working on is the one that comes out: it is not swapped, cut or taken away under it.
    const file = await prisma.socialAsset.findFirstOrThrow({ where: { postId: id } })
    expect((await upload(sam, id, 'another.jpg', jpeg(1080, 1080)).expect(409)).body.error).toMatch(busy)
    expect((await upload(sam, id, 'cut.jpg', jpeg(1080, 1350), `&replaces=${file.id}&crop=4:5`).expect(409)).body.error).toMatch(busy)
    expect((await del(sam, `/api/social/assets/${file.id}`).expect(409)).body.error).toMatch(busy)
    expect((await prisma.socialAsset.findUniqueOrThrow({ where: { id: file.id } })).storedName).toBe(file.storedName)
    expect((await step(sam, id, { step: 'SCHEDULE', scheduledAt: inAnHour() }).expect(409)).body.error).toMatch(/move its time once it is out/)
    expect((await step(lead, id, { step: 'REOPEN' }).expect(409)).body.error).toMatch(/take it back once it is out/)
    expect((await del(lead, `/api/social/posts/${id}`).expect(409)).body.error).toMatch(/archive it once it is out/)
    // A post that only waits for its time is changed as before.
    await prisma.socialPostTarget.update({ where: { id: t.id }, data: { step: { notBefore: Date.now() + 30000 } } })
    await del(lead, `/api/social/posts/${id}`).expect(200)
  })

  it('a reel Facebook has taken comes out whatever happens to the post meanwhile, so it is written down as out', async () => {
    const id = await scheduled('Taken by Facebook', [fb])
    await due(id)
    const t = (await targetsOf(id)).FACEBOOK
    // As it stands between two looks at a reel Facebook is still working on: the file is there, the post is on its way.
    await prisma.socialPostTarget.update({ where: { id: t.id }, data: { options: { kind: 'REEL' }, step: { data: { videoId: 'vid-77', postId: '', tries: 1, accepted: true } } } })
    // The project is closed in that minute.
    await prisma.brand.updateMany({ where: { slug: S }, data: { isActive: false } })
    net.reset()
    let went = ''
    try { went = await runAsCompany(HOME_COMPANY_ID, () => sendTarget(t.id)) } finally { await prisma.brand.updateMany({ where: { slug: S }, data: { isActive: true } }) }
    expect(went).toBe('SENT')
    const after = (await targetsOf(id)).FACEBOOK
    expect(after).toMatchObject({ publishState: 'SENT', externalId: 'vid-77' })
    expect(net.posted('/page-1/video_reels')).toHaveLength(0) // nothing is uploaded a second time
    expect(net.calls.some((c) => c.method === 'GET' && c.path === '/vid-77')).toBe(true)
    // Without that mark the same post, in a closed project, is taken off the list and nothing is asked of the network.
    const plain = await scheduled('Not taken yet', [fb])
    await due(plain)
    await prisma.brand.updateMany({ where: { slug: S }, data: { isActive: false } })
    net.reset()
    const plainId = (await targetsOf(plain)).FACEBOOK.id
    try { went = await runAsCompany(HOME_COMPANY_ID, () => sendTarget(plainId)) } finally { await prisma.brand.updateMany({ where: { slug: S }, data: { isActive: true } }) }
    expect(went).toBe('SKIPPED')
    expect(net.calls).toHaveLength(0)
    await prisma.socialPost.update({ where: { id: plain }, data: { archivedAt: new Date() } })
  })

  it('a kind only a person can post is posted by hand, whatever was chosen before', async () => {
    const made = await post(sam, `/api/social/projects/${S}/posts`, { title: 'A story for the page', format: 'IMAGE', accountIds: [fb] }).expect(201)
    const id = made.body.post.id as string
    const auto = async () => (await targetsOf(id)).FACEBOOK.auto
    expect(await auto()).toBe(true)
    await patch(sam, `/api/social/posts/${id}`, { options: { [fb]: { kind: 'STORY' } } }).expect(200)
    expect(await auto()).toBe(false)
    expect((await patch(sam, `/api/social/posts/${id}`, { autos: { [fb]: true } }).expect(422)).body.error).toMatch(/does not let Metriq post this kind of post/)
    await patch(sam, `/api/social/posts/${id}`, { options: { [fb]: { kind: 'POST' } }, autos: { [fb]: true } }).expect(200)
    expect(await auto()).toBe(true)
  })

  it('reading again finds a post made by hand by its link or its words, counts it once, and never wipes a number', async () => {
    const count = async () => (await get(sam, `/api/social/analytics?project=${S}&account=${insta}`).expect(200)).body.posts.posts as number
    const start = await count()
    // Posted from the phone, then marked published with the link as the phone copied it.
    const byLink = await scheduled('Posted from the phone', [insta], inAnHour(), { caption: 'Filmed and posted from the phone.', autos: { [insta]: false } })
    await step(sam, byLink, { step: 'PUBLISH', links: [{ accountId: insta, url: 'https://instagram.com/reel/old1?igsh=abc' }] }).expect(200)
    // Posted by hand with no link given: its words and its day say which post of the network it is.
    const words = 'Twelve tonnes of laptops left the warehouse this week. Here is where they went.'
    const byWords = await scheduled('Twelve tonnes', [insta], inAnHour(), { caption: words, autos: { [insta]: false } })
    await step(sam, byWords, { step: 'PUBLISH' }).expect(200)
    expect(await count()).toBe(start + 2)
    // The same words again, scheduled for the day after tomorrow and not out yet: it is not one of the network's posts.
    const later = await scheduled('Twelve tonnes, once more', [insta], new Date(Date.now() + 2 * 86400000).toISOString(), { caption: words, autos: { [insta]: false } })

    const more = [{ id: 'ig-hand-1', caption: `${words}\n\n#rti`, media_type: 'IMAGE', media_product_type: 'FEED', permalink: 'https://www.instagram.com/p/hand1/', timestamp: new Date().toISOString(), like_count: 7, comments_count: 1 }]
    net.more = more
    await post(sam, `/api/social/accounts/${insta}/sync`).expect(200)
    expect((await targetsOf(byLink)).INSTAGRAM).toMatchObject({ externalId: 'ig-old-1', reach: 4000, views: 9000, likes: 100, saves: 30, metricsById: null })
    expect((await targetsOf(byWords)).INSTAGRAM).toMatchObject({ externalId: 'ig-hand-1', likes: 7, comments: 1, reach: null })
    expect((await targetsOf(later)).INSTAGRAM.externalId).toBeNull()
    // The reel was there before (counted as the network's), the picture is new: one more than at the start, not three.
    expect(await count()).toBe(start + 1)

    // The network gives no numbers for the reel this time: what was read before stays, on the network's post and on Metriq's.
    net.more = more
    net.fail.set('/ig-old-1/insights', { status: 400, body: { error: { message: 'Insights are not there for this media', code: 100 } } })
    await post(sam, `/api/social/accounts/${insta}/sync`).expect(200)
    expect(await prisma.socialNetPost.findFirstOrThrow({ where: { profileId: insta, externalId: 'ig-old-1' } })).toMatchObject({ reach: 4000, views: 9000, saves: 30, likes: 90 })
    expect((await targetsOf(byLink)).INSTAGRAM).toMatchObject({ reach: 4000, views: 9000, saves: 30, likes: 90 })
    // A count typed for a day says it was typed, also over one Metriq read.
    const today = companyToday()
    await post(sam, `/api/social/projects/${S}/stats`, { date: today, rows: [{ accountId: insta, followers: 5001 }] }).expect(201)
    expect((await prisma.socialAccountStat.findFirstOrThrow({ where: { profileId: insta, date: new Date(`${today}T00:00:00Z`) } })).source).toBe('MANUAL')
  })

  it('a video put on the Page before Facebook had made its post is found under the post\'s id at the next read', async () => {
    const id = await scheduled('The warehouse in ninety seconds', [fb])
    const t = (await targetsOf(id)).FACEBOOK
    // As it is left when Facebook does not name the post yet: out, under the video's own id.
    await prisma.socialPostTarget.update({ where: { id: t.id }, data: { publishState: 'SENT', externalId: '998877', publishedAt: new Date(), publishedUrl: 'https://www.facebook.com/page-1/videos/998877' } })
    net.reset()
    net.moreFb = [{ id: 'page-1_998900', message: 'The warehouse in ninety seconds, in words.\n\n#rti', created_time: new Date().toISOString(), permalink_url: 'https://www.facebook.com/rti/videos/998877/', attachments: { data: [{ media_type: 'video' }] }, reactions: { summary: { total_count: 5 } }, comments: { summary: { total_count: 1 } } }]
    await post(sam, `/api/social/accounts/${fb}/sync`).expect(200)
    expect((await targetsOf(id)).FACEBOOK).toMatchObject({ externalId: 'page-1_998900', likes: 5, comments: 1 })
    await prisma.socialPost.update({ where: { id }, data: { archivedAt: new Date() } })
  })

  it('one page is one account: a second account cannot take it, and an account does not change pages without a word', async () => {
    const added = await post(sam, `/api/social/projects/${S}/accounts`, { platform: 'FACEBOOK', handle: 'RTI second page' }).expect(201)
    const second = (added.body.project.accounts as { id: string; handle: string | null }[]).find((a) => a.handle === 'RTI second page')!.id
    expect((await post(sam, `/api/social/projects/${S}/link`, { connectionId, platform: 'FACEBOOK', externalId: 'page-1', accountId: second }).expect(409)).body.error).toMatch(/already connected to another account of this project/)
    expect((await post(sam, `/api/social/projects/${S}/link`, { connectionId, platform: 'FACEBOOK', externalId: 'page-2', accountId: fb }).expect(409)).body.error).toMatch(/disconnect it first/)
    // The database refuses it as well, should two people tie the same page in the same second.
    await expect(prisma.brandProfile.update({ where: { id: second }, data: { externalId: 'page-1' } })).rejects.toMatchObject({ code: 'P2002' })
    expect((await prisma.brandProfile.findUniqueOrThrow({ where: { id: fb } })).externalId).toBe('page-1')
    // Someone who does not see the project a page is tied in is not told its name.
    const other = await post(lead, '/api/social/projects', { name: 'Kept Apart' }).expect(201)
    const slug = other.body.project.slug as string
    await post(lead, `/api/social/projects/${slug}/members`, { userId: cora.id, role: 'MANAGER' }).expect(201)
    await prisma.socialConnection.update({ where: { id: connectionId }, data: { connectedById: cora.id } })
    const pages = await get(cora, `/api/social/connections/${connectionId}/accounts?project=${slug}`).expect(200)
    expect(pages.body.accounts.find((p: { externalId: string }) => p.externalId === 'page-1').linkedTo).toMatchObject({ here: false, project: null })
    expect((await post(cora, `/api/social/projects/${slug}/link`, { connectionId, platform: 'FACEBOOK', externalId: 'page-1' }).expect(409)).body.error).toMatch(/already connected in another project of the company/)
    expect((await get(lead, `/api/social/connections/${connectionId}/accounts?project=${slug}`).expect(200)).body.accounts.find((p: { externalId: string }) => p.externalId === 'page-1').linkedTo.project).toBe('RTI')
    await prisma.socialConnection.update({ where: { id: connectionId }, data: { connectedById: sam.id } })
  })
})

describe('the switches', () => {
  it('with posting off nothing goes out and nothing is queued; with connecting off nobody signs in', async () => {
    await (await signIn(sam)).back().expect(302) // the Facebook page was disconnected above: tie it again
    const id = await scheduled('Queued before the switch', [insta])
    // Approved while posting was on, scheduled after it was switched off.
    const ready = (await post(sam, `/api/social/projects/${S}/posts`, { title: 'Approved before the switch', format: 'IMAGE', caption: 'Words.', accountIds: [insta] }).expect(201)).body.post.id as string
    await upload(sam, ready, 'square.jpg', jpeg(1080, 1080)).expect(201)
    await step(lead, ready, { step: 'APPROVE' }).expect(200)
    await setCompanyFlag('social-publish', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    await step(sam, ready, { step: 'SCHEDULE', now: true }).expect(200)
    expect((await targetsOf(ready)).INSTAGRAM.publishState).toBeNull()
    await due(id)
    // Whoever posts by hand is still told when it is time: that needs no posting from Metriq.
    const hand = await scheduled('By hand while it is off', [x])
    await due(hand)
    const before = (await notes(sam)).length
    net.reset()
    expect(await tick()).toBe(0)
    expect(net.calls).toHaveLength(0)
    expect((await notes(sam)).slice(before).map((n) => n.title)).toEqual(['Time to post'])
    expect((await targetsOf(id)).INSTAGRAM.publishState).toBe('WAITING') // not given up either: it waits for the switch
    const made = await post(sam, `/api/social/projects/${S}/posts`, { title: 'While off', accountIds: [insta] }).expect(201)
    expect(made.body.post.targets[0].auto).toBe(false)
    await patch(sam, `/api/social/posts/${made.body.post.id}`, { autos: { [insta]: true } }).expect(409)
    const t = await targetsOf(id)
    await prisma.socialPostTarget.update({ where: { id: t.INSTAGRAM.id }, data: { publishState: 'FAILED' } })
    await post(sam, `/api/social/targets/${t.INSTAGRAM.id}/send`).expect(409)
    await setCompanyFlag('social-publish', HOME_COMPANY_ID, true, 'test')

    await setCompanyFlag('social-connect', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    await post(sam, `/api/social/projects/${S}/connect/meta`).expect(404)
    await post(sam, `/api/social/accounts/${insta}/sync`).expect(404)
    expect((await get(sam, '/api/social/connect/setup').expect(200)).body).toMatchObject({ on: false, connections: [] })
    expect(await runAsCompany(HOME_COMPANY_ID, () => syncTick(new Date(Date.now() + 9 * 3600000)))).toBe(0)
    await setCompanyFlag('social-connect', HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
  })

  it('a sign-in taken out disconnects every account that went through it', async () => {
    await del(dana, `/api/social/connections/${connectionId}`).expect(404)
    const r = await del(sam, `/api/social/connections/${connectionId}`).expect(200)
    expect(r.body.disconnected).toBeGreaterThanOrEqual(2)
    expect(await prisma.brandProfile.count({ where: { externalId: { not: null } } })).toBe(0)
    expect(await prisma.socialConnection.count()).toBe(0)
    expect(await prisma.socialAccountStat.count({ where: { profileId: insta } })).toBeGreaterThan(0)
  })
})

describe('the keys of a network, entered in Metriq', () => {
  const setupOf = async (who: Who, key: string) => (await get(who, '/api/social/connect/setup').expect(200)).body.networks.find((n: { key: string }) => n.key === key)
  const keys = (who: Who, network: string, body: object) => put(who, `/api/social/projects/${S}/connect/${network}/app`, body)

  it('whoever runs a project sets a network up from there; the secret is sealed and never comes back', async () => {
    for (const k of FLAGS) await setCompanyFlag(k, HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
    const before = await setupOf(sam, 'LINKEDIN')
    expect(before).toMatchObject({ ready: false, keys: null, app: null, names: { id: 'Client ID', secret: 'Primary Client Secret' }, scopes: ['r_organization_social', 'w_organization_social', 'rw_organization_admin'] })
    expect(before.redirect).toMatch(/\/api\/social\/connect\/linkedin\/callback$/)

    // Someone who works in the project but does not run it, someone outside it, a network Metriq does not sign in to.
    await keys(dana, 'linkedin', { appId: '86abcd12efgh34', secret: 'li-secret-abcdefgh' }).expect(403)
    await keys(cora, 'linkedin', { appId: '86abcd12efgh34', secret: 'li-secret-abcdefgh' }).expect(404)
    await keys(sam, 'tiktok', { appId: '86abcd12efgh34', secret: 'li-secret-abcdefgh' }).expect(404)
    // What does not look like the keys is said before anything is kept.
    expect((await keys(sam, 'linkedin', { appId: 'two words', secret: 'li-secret-abcdefgh' }).expect(422)).body.error).toMatch(/A LinkedIn Client ID is about 14 letters and digits/)
    expect((await keys(sam, 'linkedin', { appId: '86abcd12efgh34' }).expect(422)).body.error).toMatch(/Enter the primary client secret too/)
    expect((await keys(sam, 'linkedin', { appId: '86abcd12efgh34', secret: '86abcd12efgh34' }).expect(422)).body.error).toMatch(/That is the Client ID twice/)
    expect((await keys(sam, 'linkedin', { appId: '86abcd12efgh34', secret: 'short' }).expect(422)).body.error).toMatch(/does not look like the primary client secret/)
    expect(await prisma.socialNetApp.count()).toBe(0)

    // LinkedIn has no way to ask whether it knows the keys: they are kept, and the sign-in will tell.
    expect((await keys(sam, 'linkedin', { appId: ' 86abcd12efgh34 ', secret: ' li-secret-abcdefgh ' }).expect(200)).body).toEqual({ ok: true, checked: false })
    const row = await prisma.socialNetApp.findFirstOrThrow({ where: { network: 'LINKEDIN' } })
    expect(row).toMatchObject({ companyId: HOME_COMPANY_ID, appId: '86abcd12efgh34', configId: null, setById: sam.id })
    expect(row.secretBox).not.toContain('li-secret-abcdefgh')

    const after = await get(sam, '/api/social/connect/setup').expect(200)
    expect(after.body.networks.find((n: { key: string }) => n.key === 'LINKEDIN')).toMatchObject({ ready: true, keys: 'COMPANY', app: { id: '86abcd12efgh34', configId: null, by: { name: 'Sam Social' }, canChange: true } })
    expect(JSON.stringify(after.body)).not.toContain('li-secret')
    expect(JSON.stringify((await get(sam, `/api/social/projects/${S}`).expect(200)).body)).not.toContain('li-secret')
    // What is written down about it names the app, never the secret.
    const logged = await prisma.auditLog.findMany({ where: { action: 'social.app.set' } })
    expect(logged).toHaveLength(1)
    expect(JSON.stringify(logged)).toContain('86abcd12efgh34')
    expect(JSON.stringify(logged)).not.toContain('li-secret')

    // From now on "Connect" opens LinkedIn's sign-in with the company's own app.
    const start = await post(sam, `/api/social/projects/${S}/connect/linkedin`).expect(200)
    expect(start.body.url).toMatch(/^https:\/\/www\.linkedin\.com\/oauth\/v2\/authorization\?/)
    expect(start.body.url).toContain('client_id=86abcd12efgh34')
    expect(start.body.url).not.toContain('li-secret')
  })

  it('keys in place are changed by whoever entered them or by a lead, and taken out again', async () => {
    // Cora runs the project too now, but the keys are Sam's.
    await post(sam, `/api/social/projects/${S}/members`, { userId: cora.id, role: 'MANAGER' }).expect(201)
    expect((await setupOf(cora, 'LINKEDIN')).app).toMatchObject({ canChange: false })
    expect((await keys(cora, 'linkedin', { appId: '86abcd12efgh34', secret: 'another-secret-1234' }).expect(403)).body.error).toMatch(/entered by Sam Social/)
    expect((await del(cora, `/api/social/projects/${S}/connect/linkedin/app`).expect(403)).body.error).toMatch(/entered by Sam Social/)
    // A lead changes the secret; the id stays, so the secret may be left out when only something else changes.
    const sealed = (await prisma.socialNetApp.findFirstOrThrow({ where: { network: 'LINKEDIN' } })).secretBox
    await keys(lead, 'linkedin', { appId: '86abcd12efgh34', secret: 'a-new-secret-98765' }).expect(200)
    const changed = await prisma.socialNetApp.findFirstOrThrow({ where: { network: 'LINKEDIN' } })
    expect(changed.secretBox).not.toBe(sealed)
    // Sam entered them first and still may change them.
    expect(changed.setById).toBe(sam.id)
    await keys(sam, 'linkedin', { appId: '86abcd12efgh34' }).expect(200)
    expect((await prisma.socialNetApp.findFirstOrThrow({ where: { network: 'LINKEDIN' } })).secretBox).toBe(changed.secretBox)
    // Another app needs its own secret.
    expect((await keys(sam, 'linkedin', { appId: '77zzzz99yyyy11' }).expect(422)).body.error).toMatch(/Enter the primary client secret too/)

    expect((await del(sam, `/api/social/projects/${S}/connect/linkedin/app`).expect(200)).body).toEqual({ ok: true, ready: false })
    expect(await setupOf(sam, 'LINKEDIN')).toMatchObject({ ready: false, keys: null, app: null })
    expect((await post(sam, `/api/social/projects/${S}/connect/linkedin`).expect(409)).body.error).toMatch(/not set up yet/)
    await del(sam, `/api/social/projects/${S}/connect/linkedin/app`).expect(404)
  })

  it('Meta is asked whether it knows the keys; the company\'s own app is used from then on, and a sign-in made with it is not left without it', async () => {
    expect(await prisma.socialConnection.count()).toBe(0)
    const good = { appId: '123456789012345', secret: 'meta-secret-of-the-company' }
    expect((await keys(sam, 'meta', { appId: 'pretend-app', secret: good.secret }).expect(422)).body.error).toMatch(/A Meta App ID is a number/)
    // Meta says no: nothing is kept, and what Meta said is told.
    net.fail.set('/oauth/access_token', { status: 400, body: { error: { message: 'Error validating client secret.', type: 'OAuthException', code: 1 } } })
    const no = await keys(sam, 'meta', good).expect(422)
    expect(no.body.error).toBe('Facebook and Instagram did not take these keys: Error validating client secret.')
    expect(no.body.error).not.toContain(good.secret)
    expect(await prisma.socialNetApp.count({ where: { network: 'META' } })).toBe(0)
    // The app the server signs in with already is not entered a second time with a secret of one's own.
    process.env.META_APP_ID = '424242424242424'
    expect((await keys(sam, 'meta', { appId: '424242424242424', secret: 'a-guess-at-the-secret' }).expect(409)).body.error).toMatch(/set up with this app already/)
    process.env.META_APP_ID = 'pretend-app'
    // Meta is busy, or cannot be reached just now: that is no refusal, the keys are kept unchecked.
    net.fail.set('/oauth/access_token', { status: 400, body: { error: { message: 'Application request limit reached', type: 'OAuthException', code: 4 } } })
    expect((await keys(sam, 'meta', good).expect(200)).body).toEqual({ ok: true, checked: false })
    net.fail.set('/oauth/access_token', { status: 503, body: {} })
    expect((await keys(sam, 'meta', good).expect(200)).body).toEqual({ ok: true, checked: false })
    // Meta knows them.
    net.reset()
    expect((await keys(sam, 'meta', good).expect(200)).body).toEqual({ ok: true, checked: true })
    expect(net.calls.filter((c) => c.path === '/oauth/access_token')).toEqual([expect.objectContaining({ params: expect.objectContaining({ client_id: '123456789012345', client_secret: good.secret, grant_type: 'client_credentials' }) })])
    expect(await setupOf(sam, 'META')).toMatchObject({ ready: true, keys: 'COMPANY', app: { id: '123456789012345', configId: null } })

    // A configuration of "Facebook Login for Business": a number, kept with the keys, named in the sign-in.
    expect((await keys(sam, 'meta', { appId: good.appId, configId: 'my-config' }).expect(422)).body.error).toMatch(/A configuration ID is a number/)
    await keys(sam, 'meta', { appId: good.appId, configId: '998877665544' }).expect(200)
    const a = await signIn(sam)
    const url = new URL(a.start.body.url)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: '123456789012345', config_id: '998877665544', response_type: 'code' })
    expect(url.searchParams.has('scope')).toBe(false)
    expect(a.start.body.url).not.toContain(good.secret)
    expect(a.start.body.url).not.toContain('pretend-app')

    // Coming back, Metriq swaps the code for a key with the company's own id and secret (the sealed one, opened).
    net.reset()
    const back = await a.back().expect(302)
    expect(back.headers.location).toMatch(/connect=ok/)
    const swaps = net.calls.filter((c) => c.path === '/oauth/access_token')
    expect(swaps).toHaveLength(2)
    for (const c of swaps) expect(c.params).toMatchObject({ client_id: '123456789012345', client_secret: good.secret })
    expect(await prisma.socialConnection.count({ where: { network: 'META' } })).toBe(1)

    // The sign-in belongs to that app: the keys are not swapped for another app's, or taken out, under it.
    expect((await keys(sam, 'meta', { appId: '555555555555555', secret: 'secret-of-another-app' }).expect(409)).body.error).toMatch(/1 sign-in was made with the Facebook and Instagram app in use now/)
    expect((await del(sam, `/api/social/projects/${S}/connect/meta/app`).expect(409)).body.error).toMatch(/1 sign-in was made with these keys and would stop working without them: take it out first/)
    // A sign-in someone else made is one Sam cannot take out: the words send him to a lead.
    const made = await prisma.socialConnection.findFirstOrThrow({ where: { network: 'META' } })
    await prisma.socialConnection.update({ where: { id: made.id }, data: { connectedById: cora.id } })
    expect((await del(sam, `/api/social/projects/${S}/connect/meta/app`).expect(409)).body.error).toMatch(/it is a colleague's: a Marketing lead takes it out first/)
    await prisma.socialConnection.update({ where: { id: made.id }, data: { connectedById: sam.id } })
    // The same app with a new secret is fine.
    await keys(sam, 'meta', { appId: good.appId, secret: 'meta-secret-made-again', configId: '998877665544' }).expect(200)

    // With the sign-in gone the keys come out, and the server's are in use again.
    const c = await prisma.socialConnection.findFirstOrThrow({ where: { network: 'META' } })
    await del(sam, `/api/social/connections/${c.id}`).expect(200)
    expect((await del(sam, `/api/social/projects/${S}/connect/meta/app`).expect(200)).body).toEqual({ ok: true, ready: true })
    expect(await setupOf(sam, 'META')).toMatchObject({ ready: true, keys: 'SERVER', app: null })
    expect((await signIn(sam)).start.body.url).toContain('client_id=pretend-app')
    expect(await prisma.socialNetApp.count()).toBe(0)
  })

  it('with connecting switched off nobody enters keys', async () => {
    await setCompanyFlag('social-connect', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    await keys(sam, 'linkedin', { appId: '86abcd12efgh34', secret: 'li-secret-abcdefgh' }).expect(404)
    expect(await prisma.socialNetApp.count()).toBe(0)
    await setCompanyFlag('social-connect', HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
  })
})
