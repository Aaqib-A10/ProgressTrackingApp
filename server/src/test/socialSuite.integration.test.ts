import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import request from 'supertest'
import type { Role } from '@prisma/client'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { hashPassword } from '../lib/auth'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { setNetFetch } from '../lib/social/net'
import { startWebhooks, webhookLog, sign } from '../lib/webhooks'
import { setStockFetch } from '../controllers/socialSuiteController'
import { clearUnsentFiles, commentsTick } from '../lib/social/sync'
import { runAsCompany } from '../lib/tenancy'

// What a social project keeps beside its posts, so the whole of it is managed from Metriq: files in a comment,
// time tracking on a post, a post that waits for someone as a task of that person, the media library (and free
// stock photos), templates, the posting schedule and its queue, hashtag groups and variables, the webhooks of a
// project, several posts at once, and the comments people leave under the posts on the networks.
// The networks here are a pretend Meta and a pretend stock photo site: nothing leaves this computer.
//
// Roles:  lead = Marketing team lead (runs every project)   sam = social team, starts the project and runs it
//         dana = ITAD member, works in the project           vic = Lead Gen member, only reads it
//         cora = Marketing content, not in it

type Who = { id: string; role: Role }
let w: SeededWorld
let lead: Who, sam: Who, cora: Who, dana: Who, vic: Who
const S = 'rti'
const FLAGS = ['social-studio', 'social-connect', 'social-publish'] as const
const STOCK_KEY = 'pretend-stock-key'

const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const patch = (who: Who, url: string, body: object) => request(app).patch(url).set(...auth(who)).send(body)
const put = (who: Who, url: string, body: object) => request(app).put(url).set(...auth(who)).send(body)
const del = (who: Who, url: string) => request(app).delete(url).set(...auth(who))
const step = (who: Who, id: string, body: object) => post(who, `/api/social/posts/${id}/step`, body)
const bytes = (who: Who, url: string, body: Buffer) => request(app).post(url).set(...auth(who)).set('Content-Type', 'application/octet-stream').send(body)
async function until(ok: () => Promise<boolean> | boolean, ms = 15000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await ok()) return; await new Promise((r) => setTimeout(r, 50)) }
  throw new Error('It did not happen in time')
}
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(40)
  b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20)
  return b
}
function jpeg(width: number, height: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00])
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01])
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.alloc(64), Buffer.from([0xff, 0xd9])])
}
const draft = async (who: Who, title: string, more: object = {}): Promise<string> => (await post(who, `/api/social/projects/${S}/posts`, { title, format: 'IMAGE', caption: `${title}, in words.`, ...more }).expect(201)).body.post.id

// ---------- the pretend network ----------

interface Call { method: string; path: string; params: Record<string, string> }
const net = { calls: [] as Call[], replies: 0 }
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString()

async function pretend(url: string, init?: RequestInit): Promise<Response> {
  const u = new URL(url)
  const path = u.pathname.replace(/^\/v[\d.]+/, '')
  const params: Record<string, string> = Object.fromEntries(u.searchParams)
  if (init?.body instanceof URLSearchParams) for (const [k, v] of init.body) params[k] = v
  const method = (init?.method ?? 'GET').toUpperCase()
  net.calls.push({ method, path, params })
  if (path === '/oauth/access_token') return json(params.grant_type ? { access_token: 'long-key', expires_in: 5184000 } : { access_token: 'short-key' })
  if (path === '/me') return json({ id: 'user-1', name: 'Sam at Facebook' })
  if (path === '/me/permissions') return json({ data: [{ permission: 'pages_show_list', status: 'granted' }] })
  if (path === '/me/accounts') return json({ data: [{ id: 'page-1', name: 'RTI Recycling', link: 'https://www.facebook.com/rti', username: 'rti', access_token: 'page-key', followers_count: 2000, instagram_business_account: { id: 'ig-1', username: 'rti', name: 'RTI', followers_count: 5000 } }] })
  if (path === '/ig-1' && method === 'GET') return json({ followers_count: 5000 })
  if (path === '/page-1' && method === 'GET') return json({ followers_count: 2000, fan_count: 2000 })
  if (path.endsWith('/insights')) return json({ data: [] })
  if (path === '/ig-1/media' && method === 'GET') return json({ data: [
    { id: 'ig-old-1', caption: 'A reel about bottles', media_type: 'VIDEO', media_product_type: 'REELS', permalink: 'https://www.instagram.com/reel/old1/', timestamp: ago(3), like_count: 90, comments_count: 3,
      comments: { data: [
        { id: 'igc-1', text: 'Love this', timestamp: ago(2), username: 'fan_one', like_count: 1, replies: { data: [{ id: 'igc-2', text: 'Thank you!', timestamp: ago(1), username: 'rti' }] } },
        { id: 'igc-3', text: 'What does a pickup cost?', timestamp: ago(1), username: 'buyer', like_count: 0, from: { id: 'ig-user-7', username: 'buyer' } },
      ] } },
    { id: 'ig-ancient', caption: 'Long ago', media_type: 'IMAGE', permalink: 'https://www.instagram.com/p/ancient/', timestamp: ago(400), like_count: 1, comments_count: 1, comments: { data: [{ id: 'igc-old', text: 'First!', timestamp: ago(399), username: 'early' }] } },
  ] })
  if (path === '/page-1/published_posts') return json({ data: [
    { id: 'page-1_500', message: 'A link we shared', created_time: ago(2), permalink_url: 'https://www.facebook.com/rti/posts/500', shares: { count: 3 }, reactions: { summary: { total_count: 20 } },
      comments: { summary: { total_count: 3 }, data: [
        { id: 'page-1_500_1', message: 'How much is a pickup?', created_time: ago(1), from: { id: 'u-9', name: 'Ali Customer' }, like_count: 2 },
        { id: 'page-1_500_2', message: 'Yes, any make.', created_time: ago(1), from: { id: 'page-1', name: 'RTI Recycling' }, like_count: 0, parent: { id: 'page-1_500_3' } },
        { id: 'page-1_500_3', message: 'Do you take laptops?', created_time: ago(2), from: { id: 'u-8', name: 'Sara Buyer' }, like_count: 0 },
      ] } },
  ] })
  if (path === '/page-1_500_1/comments' && method === 'POST') { if (params.message === 'refuse this') return json({ error: { message: 'This comment was removed', code: 100 } }, 400); return json({ id: `page-1_500_r${++net.replies}` }) }
  if (path === '/igc-3/replies' && method === 'POST') return json({ id: `igc-r${++net.replies}` })
  return json({ error: { message: `The pretend network has no answer for ${method} ${path}`, code: 100 } }, 400)
}

// ---------- the pretend stock photo site ----------

const stock = { calls: [] as { url: string; key: string | null }[] }
const photo = (id: number, host = 'images.pexels.com') => ({
  id, width: 800, height: 600, url: `https://www.pexels.com/photo/${id}/`, photographer: 'Pat Photo', photographer_url: 'https://www.pexels.com/@pat', alt: 'Glass bottles',
  src: { medium: `https://${host}/photos/${id}/m.png`, large: `https://${host}/photos/${id}/l.png`, large2x: `https://${host}/photos/${id}/l2.png`, original: `https://${host}/photos/${id}/o.png` },
})
async function pretendStock(url: string, init?: RequestInit): Promise<Response> {
  const key = (init?.headers as Record<string, string> | undefined)?.Authorization ?? null
  stock.calls.push({ url, key })
  const u = new URL(url)
  if (u.hostname === 'api.pexels.com' && key !== STOCK_KEY) return json({ error: 'no key' }, 401)
  if (u.hostname === 'api.pexels.com' && (u.pathname === '/v1/search' || u.pathname === '/v1/curated')) return json({ photos: [photo(77)], next_page: 'more' })
  if (u.hostname === 'api.pexels.com' && u.pathname === '/v1/photos/77') return json(photo(77))
  if (u.hostname === 'api.pexels.com' && u.pathname === '/v1/photos/78') return json(photo(78, 'elsewhere.example'))
  if (u.hostname === 'api.pexels.com') return json({ error: 'Not Found' }, 404)
  if (u.hostname === 'images.pexels.com') return new Response(new Uint8Array(png(1600, 1200)), { status: 200, headers: { 'Content-Type': 'image/png' } })
  return json({ error: 'nothing here' }, 404)
}

let insta = ''
let fb = ''
const KEYS = ['META_APP_ID', 'META_APP_SECRET', 'META_LOGIN_CONFIG_ID', 'LINKEDIN_CLIENT_ID', 'PEXELS_API_KEY'] as const
const keysBefore = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))

beforeAll(async () => {
  w = await seedWorld()
  for (const k of FLAGS) await setCompanyFlag(k, HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  process.env.META_APP_ID = 'pretend-app'
  process.env.META_APP_SECRET = 'pretend-app-secret'
  delete process.env.LINKEDIN_CLIENT_ID
  delete process.env.META_LOGIN_CONFIG_ID
  delete process.env.PEXELS_API_KEY
  setNetFetch(pretend as never)
  setStockFetch(pretendStock)
  startWebhooks()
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
  vic = w.leadgenMember
  await post(sam, '/api/social/projects', { name: 'RTI', accounts: [{ platform: 'INSTAGRAM', handle: '@rti' }, { platform: 'FACEBOOK', handle: 'RTI Recycling', url: 'https://facebook.com/rti/' }] }).expect(201)
  const accounts = (await get(sam, `/api/social/projects/${S}`).expect(200)).body.project.accounts as { id: string; platform: string }[]
  insta = accounts.find((a) => a.platform === 'INSTAGRAM')!.id
  fb = accounts.find((a) => a.platform === 'FACEBOOK')!.id
  await post(sam, `/api/social/projects/${S}/members`, { userId: dana.id, role: 'MEMBER', job: 'DESIGN' }).expect(201)
  await post(sam, `/api/social/projects/${S}/members`, { userId: vic.id, role: 'VIEWER', job: 'REVIEW' }).expect(201)
})
afterAll(async () => {
  setNetFetch(null)
  setStockFetch(null)
  for (const k of KEYS) { if (keysBefore[k] === undefined) delete process.env[k]; else process.env[k] = keysBefore[k] }
  for (const k of FLAGS) await setCompanyFlag(k, HOME_COMPANY_ID, null, 'test')
  await prisma.$disconnect()
})
beforeEach(() => { net.calls = []; stock.calls = [] })

describe('files in a comment', () => {
  let id = ''
  let shot = ''

  it('a file is uploaded while the comment is written, and is its uploader\'s until the comment is sent', async () => {
    id = await draft(sam, 'Winter offer')
    const up = await bytes(sam, `/api/social/posts/${id}/comment-files?name=${encodeURIComponent('screen shot.png')}`, png(1280, 720)).expect(201)
    expect(up.body.file).toMatchObject({ name: 'screen shot.png', mimeType: 'image/png', width: 1280, height: 720, size: 40 })
    shot = up.body.file.id
    // Not sent yet: nobody else opens it, and it is not in the thread.
    await get(dana, `/api/social/comment-files/${shot}/file`).expect(404)
    await get(sam, `/api/social/comment-files/${shot}/file`).expect(200)
    expect((await get(sam, `/api/social/posts/${id}`).expect(200)).body.post.thread).toEqual([])
    // What a browser would run is refused; so is nothing at all, and a post of a project one is not in.
    await bytes(sam, `/api/social/posts/${id}/comment-files?name=run.exe`, Buffer.from('MZ')).expect(415)
    await bytes(sam, `/api/social/posts/${id}/comment-files?name=page.html`, Buffer.from('<b>')).expect(415)
    await bytes(sam, `/api/social/posts/${id}/comment-files?name=empty.png`, Buffer.alloc(0)).expect(400)
    await bytes(cora, `/api/social/posts/${id}/comment-files?name=a.png`, png(10, 10)).expect(404)
    // Someone who only reads the project may still say something with a picture.
    await bytes(vic, `/api/social/posts/${id}/comment-files?name=v.png`, png(10, 10)).expect(201)
  })

  it('a comment goes out with its files, with or without words, and names the files of the creative it is about', async () => {
    await post(sam, `/api/social/posts/${id}/comments`, { body: '   ' }).expect(422)
    // Somebody else's file, or one that is not there, sends nothing.
    await post(dana, `/api/social/posts/${id}/comments`, { body: 'Mine now', fileIds: [shot] }).expect(409)
    await post(sam, `/api/social/posts/${id}/comments`, { body: 'Two files', fileIds: [shot, 'not-a-file'] }).expect(409)
    expect(await prisma.socialPostComment.count({ where: { postId: id } })).toBe(0)

    const asset = (await bytes(sam, `/api/social/posts/${id}/assets?name=slide.png`, png(1080, 1080)).expect(201)).body.post.assets[0].id
    const pdf = (await bytes(sam, `/api/social/posts/${id}/comment-files?name=brief.pdf`, Buffer.from('%PDF-1.4 pretend')).expect(201)).body.file.id
    const sent = await post(sam, `/api/social/posts/${id}/comments`, { fileIds: [shot, pdf], assetIds: [asset, 'not-an-asset'], mentions: [dana.id] }).expect(201)
    const thread = sent.body.post.thread
    expect(thread).toHaveLength(1)
    expect(thread[0]).toMatchObject({ body: '', assetIds: [asset], mentions: [dana.id] })
    expect(thread[0].files.map((f: { name: string }) => f.name).sort()).toEqual(['brief.pdf', 'screen shot.png'])
    // Whoever was mentioned is told, in words that say there are files.
    const told = await prisma.notification.findMany({ where: { userId: dana.id, type: 'SOCIAL_COMMENT' as never } })
    expect(told).toHaveLength(1)
    expect(told[0].body).toMatch(/2 files attached/)

    // Sent: everyone in the project opens it; a picture is shown in the page, a download keeps its name.
    const seen = await get(dana, `/api/social/comment-files/${shot}/file?inline=1`).expect(200)
    expect(seen.headers['content-type']).toMatch(/image\/png/)
    expect(seen.headers['content-disposition']).toMatch(/^inline/)
    const down = await get(vic, `/api/social/comment-files/${pdf}/file`).expect(200)
    expect(down.headers['content-disposition']).toMatch(/^attachment/)
    expect(down.headers['content-disposition']).toContain('brief.pdf')
    await get(cora, `/api/social/comment-files/${shot}/file`).expect(404)
    // The same file is not sent twice, and a sent file is not taken off its comment.
    await post(sam, `/api/social/posts/${id}/comments`, { body: 'Again', fileIds: [shot] }).expect(409)
    await del(sam, `/api/social/comment-files/${shot}`).expect(409)
  })

  it('a file is taken off before sending; taking a comment out takes its files with it', async () => {
    const extra = (await bytes(dana, `/api/social/posts/${id}/comment-files?name=extra.png`, png(5, 5)).expect(201)).body.file.id
    await del(sam, `/api/social/comment-files/${extra}`).expect(404) // not sent: only its uploader knows it
    await del(dana, `/api/social/comment-files/${extra}`).expect(204)
    await get(dana, `/api/social/comment-files/${extra}/file`).expect(404)

    const words = await post(dana, `/api/social/posts/${id}/comments`, { body: 'Words only, as before' }).expect(201)
    expect(words.body.post.thread).toHaveLength(2)
    const first = words.body.post.thread.find((c: { files: unknown[] }) => c.files.length === 2)
    await del(sam, `/api/social/comments/${first.id}`).expect(200)
    expect(await prisma.socialCommentFile.count({ where: { id: shot } })).toBe(0)
    await get(sam, `/api/social/comment-files/${shot}/file`).expect(404)
  })

  it('a file uploaded for a comment that was never sent is cleared after a day, and a sent one is kept', async () => {
    const post2 = await draft(sam, 'Never sent')
    const left = (await bytes(sam, `/api/social/posts/${post2}/comment-files?name=left.png`, png(20, 20)).expect(201)).body.file.id as string
    const fresh = (await bytes(sam, `/api/social/posts/${post2}/comment-files?name=fresh.png`, png(20, 20)).expect(201)).body.file.id as string
    const sent = (await bytes(sam, `/api/social/posts/${post2}/comment-files?name=sent.png`, png(20, 20)).expect(201)).body.file.id as string
    await post(sam, `/api/social/posts/${post2}/comments`, { body: 'With a file', fileIds: [sent] }).expect(201)
    const old = new Date(Date.now() - 2 * 86400000)
    await prisma.socialCommentFile.updateMany({ where: { id: { in: [left, sent] } }, data: { createdAt: old } })
    expect(await runAsCompany(HOME_COMPANY_ID, () => clearUnsentFiles())).toBe(1)
    expect((await prisma.socialCommentFile.findMany({ where: { id: { in: [left, fresh, sent] } }, select: { id: true } })).map((f) => f.id).sort()).toEqual([fresh, sent].sort())
    await get(sam, `/api/social/comment-files/${sent}/file`).expect(200)
    await get(sam, `/api/social/comment-files/${left}/file`).expect(404)
    expect(await runAsCompany(HOME_COMPANY_ID, () => clearUnsentFiles())).toBe(0)
    await del(sam, `/api/social/posts/${post2}`).expect(200)
  })

  it('a comment carries ten files at most', async () => {
    const other = await draft(sam, 'Many files')
    for (let i = 0; i < 10; i++) await bytes(sam, `/api/social/posts/${other}/comment-files?name=f${i}.png`, png(2, 2)).expect(201)
    expect((await bytes(sam, `/api/social/posts/${other}/comment-files?name=f10.png`, png(2, 2)).expect(422)).body.error).toMatch(/10 files at most/)
    // What was uploaded for a comment that was never written is cleared the next day.
    await prisma.socialCommentFile.updateMany({ where: { postId: other }, data: { createdAt: new Date(Date.now() - 2 * 86400000) } })
    await bytes(sam, `/api/social/posts/${other}/comment-files?name=fresh.png`, png(2, 2)).expect(201)
    expect(await prisma.socialCommentFile.count({ where: { postId: other } })).toBe(1)
  })
})

describe('time tracking on a post', () => {
  it('an estimate, the time spent, what is left; an entry is its owner\'s, or of whoever runs the project', async () => {
    const id = await draft(sam, 'Timed post')
    const T = `/api/social/posts/${id}/time`
    expect((await get(dana, T).expect(200)).body).toMatchObject({ entries: [], loggedMinutes: 0, estimateMinutes: null, remainingMinutes: null, remainingSaid: false, running: null, canLog: true })
    expect((await get(vic, T).expect(200)).body.canLog).toBe(false)
    await get(cora, T).expect(404)

    expect((await put(sam, `${T}/plan`, { estimateMinutes: 120 }).expect(200)).body).toMatchObject({ estimateMinutes: 120, remainingMinutes: 120 })
    await put(vic, `${T}/plan`, { estimateMinutes: 60 }).expect(403)
    await post(vic, T, { minutes: 30 }).expect(403)
    await post(dana, T, { minutes: 0 }).expect(422)
    await post(dana, T, { minutes: 30, startedAt: new Date(Date.now() + 3600000).toISOString() }).expect(422)

    const began = new Date(Date.now() - 7200000).toISOString()
    const logged = (await post(dana, T, { minutes: 45, note: 'Drew the slides', startedAt: began }).expect(201)).body
    expect(logged).toMatchObject({ loggedMinutes: 45, remainingMinutes: 75, remainingSaid: false })
    expect(logged.entries[0]).toMatchObject({ minutes: 45, note: 'Drew the slides', startedAt: began, mine: true, canChange: true })
    const entry = logged.entries[0].id
    // The post itself says the same in short.
    expect((await get(sam, `/api/social/posts/${id}`).expect(200)).body.post).toMatchObject({ estimateMinutes: 120, remainingMinutes: null })

    // Said with the log, then taken down by what is logged after it.
    expect((await post(sam, T, { minutes: 15, remainingMinutes: 200 }).expect(201)).body).toMatchObject({ remainingMinutes: 200, remainingSaid: true })
    expect((await post(sam, T, { minutes: 20 }).expect(201)).body.remainingMinutes).toBe(180)

    // Somebody else's entry: a colleague may not change it, whoever runs the project may.
    const forSam = (await get(sam, T).expect(200)).body.entries.find((e: { id: string }) => e.id === entry)
    expect(forSam).toMatchObject({ mine: false, canChange: true }) // sam runs the project
    const samOwn = (await get(dana, T).expect(200)).body.entries.find((e: { mine: boolean }) => !e.mine)
    expect(samOwn.canChange).toBe(false)
    await patch(dana, `/api/social/post-time/${samOwn.id}`, { minutes: 5 }).expect(403)
    await del(dana, `/api/social/post-time/${samOwn.id}`).expect(403)
    await patch(cora, `/api/social/post-time/${entry}`, { minutes: 5 }).expect(404)
    expect((await patch(dana, `/api/social/post-time/${entry}`, { minutes: 60, note: 'Drew and exported the slides' }).expect(200)).body.remainingMinutes).toBe(165)
    expect((await del(lead, `/api/social/post-time/${entry}`).expect(200)).body).toMatchObject({ remainingMinutes: 225, loggedMinutes: 35 })

    // What is left, worked out again from the estimate; and no estimate at all.
    expect((await put(sam, `${T}/plan`, { remainingMinutes: null }).expect(200)).body).toMatchObject({ remainingSaid: false, remainingMinutes: 85 })
    expect((await put(sam, `${T}/plan`, { estimateMinutes: null }).expect(200)).body).toMatchObject({ estimateMinutes: null, remainingMinutes: null })
    // An archived post takes no more time.
    await del(sam, `/api/social/posts/${id}`).expect(200)
    await post(sam, T, { minutes: 10 }).expect(409)
  })
})

describe('a post that waits for someone is a task of that person', () => {
  const mine = async (who: Who) => (await get(who, '/api/tasks/mine').expect(200)).body as { pending: { id: string; source: string; title: string; status: string; link: string; dueDate: string | null; projectName: string }[]; stats: { completedThisMonth: number } }
  const social = async (who: Who) => (await mine(who)).pending.filter((t) => t.source === 'social')

  it('sent for approval, handed to a designer, sent back: each is in My Tasks of the person it went to, until they act', async () => {
    const id = await draft(sam, 'Bottle myths')
    expect(await social(lead)).toEqual([])
    const before = (await mine(lead)).stats.completedThisMonth

    // Handed to the designer.
    await step(sam, id, { step: 'BRIEF', designerId: dana.id, brief: 'Five slides.', designDueAt: new Date(Date.now() + 2 * 86400000).toISOString() }).expect(200)
    const forDana = await social(dana)
    expect(forDana).toHaveLength(1)
    expect(forDana[0]).toMatchObject({ title: 'Design: Bottle myths', status: 'Design asked', projectName: 'RTI', link: `/app/social/p/${S}?post=${id}` })
    expect(forDana[0].dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(await social(sam)).toEqual([])
    // The designer says it is ready: it leaves their list.
    await bytes(dana, `/api/social/posts/${id}/assets?name=slide.png`, png(1080, 1080)).expect(201)
    await step(dana, id, { step: 'READY' }).expect(200)
    expect(await social(dana)).toEqual([])

    // Sent to the lead for approval.
    await step(sam, id, { step: 'SUBMIT', reviewerId: lead.id, note: 'Goes out Friday.' }).expect(200)
    const forLead = await social(lead)
    expect(forLead).toEqual([expect.objectContaining({ title: 'Approve: Bottle myths', status: 'Waiting for your approval', link: `/app/social/p/${S}?post=${id}` })])
    expect(await social(dana)).toEqual([])
    // Nobody else's list has it: not the owner's, not someone outside the project.
    expect(await social(sam)).toEqual([])
    expect(await social(cora)).toEqual([])

    // The lead asks for changes: it is the owner's task now, and one more thing the lead got done.
    await step(lead, id, { step: 'CHANGES', note: 'Slide 3 has a typo.' }).expect(200)
    expect(await social(lead)).toEqual([])
    expect((await mine(lead)).stats.completedThisMonth).toBe(before + 1)
    expect(await social(sam)).toEqual([expect.objectContaining({ title: 'Make the changes: Bottle myths', status: 'Changes asked' })])

    // Sent again and approved: nothing waits for anyone.
    await step(sam, id, { step: 'SUBMIT', reviewerId: lead.id }).expect(200)
    expect(await social(sam)).toEqual([])
    await step(lead, id, { step: 'APPROVE' }).expect(200)
    expect(await social(lead)).toEqual([])
    expect((await mine(lead)).stats.completedThisMonth).toBe(before + 2)
  })

  it('a post sent to whoever runs the project is a task of its managers, not of everyone who could open it', async () => {
    const id = await draft(dana, 'For whoever runs it')
    await step(dana, id, { step: 'SUBMIT' }).expect(200)
    expect((await social(sam)).map((t) => t.title)).toEqual(['Approve: For whoever runs it'])
    // The Marketing lead and the Super Admin may approve it too, but the project has its own manager: it does not
    // fill their lists (they are not told about it either).
    expect(await social(lead)).toEqual([])
    expect(await social(w.superAdmin)).toEqual([])
    // Named as the one to approve it, it is the lead's.
    await step(sam, id, { step: 'SUBMIT', reviewerId: lead.id }).expect(200)
    expect((await social(lead)).map((t) => t.title)).toEqual(['Approve: For whoever runs it'])
    expect(await social(sam)).toEqual([])
    await del(sam, `/api/social/posts/${id}`).expect(200)
  })

  it('an archived post waits for nobody, and with the workspace switched off the list is as it was', async () => {
    const id = await draft(sam, 'Dropped idea')
    await step(sam, id, { step: 'SUBMIT', reviewerId: lead.id }).expect(200)
    expect((await social(lead)).map((t) => t.title)).toEqual(['Approve: Dropped idea'])
    await setCompanyFlag('social-studio', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    expect(await social(lead)).toEqual([])
    await setCompanyFlag('social-studio', HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
    await del(sam, `/api/social/posts/${id}`).expect(200)
    expect(await social(lead)).toEqual([])
  })
})

describe('the media library', () => {
  let banner = ''
  const M = `/api/social/projects/${S}/media`

  it('files are kept for the project by whoever works in it, searched, renamed and taken out', async () => {
    expect((await get(vic, M).expect(200)).body).toMatchObject({ media: [], canAdd: false, stock: false })
    await get(cora, M).expect(404)
    await bytes(vic, `${M}?name=a.png`, png(10, 10)).expect(403)
    await bytes(sam, `${M}?name=run.exe`, Buffer.from('MZ')).expect(415)
    const up = await bytes(sam, `${M}?name=banner.png`, png(1200, 800)).expect(201)
    expect(up.body.item).toMatchObject({ name: 'banner.png', kind: 'image', width: 1200, height: 800, source: 'UPLOAD', canChange: true, uploadedBy: { id: sam.id } })
    banner = up.body.item.id
    await bytes(dana, `${M}?name=clip.mp4&durationMs=12000&width=1080&height=1920`, Buffer.from('not really a video')).expect(201)
    await bytes(dana, `${M}?name=guide.pdf`, Buffer.from('%PDF-1.4 pretend')).expect(201)

    const all = (await get(dana, M).expect(200)).body
    expect(all.canAdd).toBe(true)
    expect(all.media.map((m: { name: string; kind: string }) => [m.name, m.kind]).sort()).toEqual([['banner.png', 'image'], ['clip.mp4', 'video'], ['guide.pdf', 'document']])
    expect(all.media.find((m: { name: string }) => m.name === 'clip.mp4')).toMatchObject({ durationMs: 12000, width: 1080, height: 1920 })
    // The designer changes their own files, not sam's.
    expect(all.media.find((m: { name: string }) => m.name === 'banner.png').canChange).toBe(false)
    expect((await get(sam, `${M}?kind=video`).expect(200)).body.media.map((m: { name: string }) => m.name)).toEqual(['clip.mp4'])
    expect((await get(sam, `${M}?q=BANN`).expect(200)).body.media.map((m: { name: string }) => m.name)).toEqual(['banner.png'])

    // A new name keeps what the file is.
    await patch(dana, `/api/social/library/${banner}`, { name: 'Mine' }).expect(403)
    expect((await patch(sam, `/api/social/library/${banner}`, { name: 'Winter banner.exe' }).expect(200)).body.item.name).toBe('Winter banner.png')
    await patch(sam, `/api/social/library/${banner}`, { name: '  ' }).expect(422)
    const seen = await get(vic, `/api/social/library/${banner}/file?inline=1`).expect(200)
    expect(seen.headers['content-type']).toMatch(/image\/png/)
    await get(cora, `/api/social/library/${banner}/file`).expect(404)
  })

  it('a file of the library goes onto a post as the post\'s own copy, and a file of a post is kept in the library', async () => {
    const id = await draft(sam, 'From the library')
    await post(sam, `/api/social/posts/${id}/assets/library`, { mediaIds: [] }).expect(422)
    await post(sam, `/api/social/posts/${id}/assets/library`, { mediaIds: ['not-a-file'] }).expect(404)
    await post(vic, `/api/social/posts/${id}/assets/library`, { mediaIds: [banner] }).expect(403)
    const r = await post(sam, `/api/social/posts/${id}/assets/library`, { mediaIds: [banner, banner] }).expect(201)
    expect(r.body.post.assets).toHaveLength(1)
    expect(r.body.post.assets[0]).toMatchObject({ name: 'Winter banner.png', file: true, width: 1200, height: 800, role: 'MEDIA' })

    const own = (await bytes(sam, `/api/social/posts/${id}/assets?name=square.jpg`, jpeg(1080, 1080)).expect(201)).body.post.assets.find((a: { name: string }) => a.name === 'square.jpg').id
    await post(vic, `/api/social/assets/${own}/library`).expect(403)
    const kept = await post(dana, `/api/social/assets/${own}/library`).expect(201)
    expect(kept.body.item).toMatchObject({ name: 'square.jpg', kind: 'image', width: 1080, height: 1080, uploadedBy: { id: dana.id } })

    // Out of the library: the post keeps its copy.
    await del(dana, `/api/social/library/${banner}`).expect(403)
    const spare = (await bytes(sam, `${M}?name=spare.png`, png(3, 3)).expect(201)).body.item.id
    await del(sam, `/api/social/library/${spare}`).expect(204)
    await get(sam, `/api/social/library/${spare}/file`).expect(404)
    expect((await get(sam, `/api/social/posts/${id}`).expect(200)).body.post.assets).toHaveLength(2)
  })

  it('free stock photos: searched and saved with who made them, only when the server has a key', async () => {
    expect((await get(sam, '/api/social/stock?q=bottles').expect(200)).body).toEqual({ on: false, photos: [], more: false })
    expect((await post(sam, `${M}/stock`, { id: 77 }).expect(409)).body.error).toMatch(/not set up/)
    expect(stock.calls).toEqual([])

    process.env.PEXELS_API_KEY = STOCK_KEY
    expect((await get(sam, M).expect(200)).body.stock).toBe(true)
    const found = (await get(sam, '/api/social/stock?q=glass%20bottles').expect(200)).body
    expect(found).toMatchObject({ on: true, more: true })
    expect(found.photos).toEqual([{ id: 77, width: 800, height: 600, thumb: 'https://images.pexels.com/photos/77/m.png', preview: 'https://images.pexels.com/photos/77/l.png', credit: 'Pat Photo', creditUrl: 'https://www.pexels.com/@pat', page: 'https://www.pexels.com/photo/77/', alt: 'Glass bottles' }])
    // Only the words typed went out, and the key is nowhere in the answer.
    expect(stock.calls).toHaveLength(1)
    expect(stock.calls[0].url).toBe('https://api.pexels.com/v1/search?query=glass%20bottles&per_page=30&page=1')
    expect(JSON.stringify(found)).not.toContain(STOCK_KEY)
    await get(cora, '/api/social/stock?q=x').expect(200) // anyone in the workspace may look; saving needs a project

    stock.calls = []
    await post(vic, `${M}/stock`, { id: 77 }).expect(403)
    const saved = await post(dana, `${M}/stock`, { id: 77 }).expect(201)
    expect(saved.body.item).toMatchObject({ name: 'pexels-77.png', kind: 'image', source: 'STOCK', credit: 'Pat Photo', creditUrl: 'https://www.pexels.com/@pat', width: 1600, height: 1200 })
    // The key goes to the stock site's API and never to where the picture is fetched from.
    expect(stock.calls.map((c) => [new URL(c.url).hostname, c.key])).toEqual([['api.pexels.com', STOCK_KEY], ['images.pexels.com', null]])
    // A picture that would come from anywhere else is not fetched.
    stock.calls = []
    await post(dana, `${M}/stock`, { id: 78 }).expect(502)
    expect(stock.calls.map((c) => new URL(c.url).hostname)).toEqual(['api.pexels.com'])
    await post(dana, `${M}/stock`, { id: 99 }).expect(404)
    delete process.env.PEXELS_API_KEY
  })
})

describe('templates', () => {
  const T = `/api/social/projects/${S}/templates`
  let tpl = ''

  it('a template keeps words and library files under a name; its maker and whoever runs the project change it', async () => {
    const lib = (await get(sam, `/api/social/projects/${S}/media?q=Winter`).expect(200)).body.media[0].id
    await post(vic, T, { name: 'Offer' }).expect(403)
    await post(dana, T, { name: '' }).expect(422)
    await post(dana, T, { name: 'Offer', link: 'not a link' }).expect(422)
    const made = await post(dana, T, { name: 'Weekly offer', format: 'IMAGE', caption: 'This week: {{offer}}', hashtags: '#rti #offer', firstComment: 'Link in bio', link: 'https://rti.example/offer', mediaIds: [lib, 'not-a-file'] }).expect(201)
    expect(made.body.template).toMatchObject({ name: 'Weekly offer', format: 'IMAGE', caption: 'This week: {{offer}}', hashtags: '#rti #offer', firstComment: 'Link in bio', link: 'https://rti.example/offer', canChange: true, createdBy: { id: dana.id } })
    expect(made.body.template.media.map((m: { id: string }) => m.id)).toEqual([lib])
    tpl = made.body.template.id

    expect((await get(vic, T).expect(200)).body).toMatchObject({ canAdd: false, templates: [expect.objectContaining({ id: tpl, canChange: false })] })
    await get(cora, T).expect(404)
    const other = (await post(sam, T, { name: 'Sam\'s' }).expect(201)).body.template.id
    await patch(dana, `/api/social/templates/${other}`, { name: 'Dana\'s' }).expect(403)
    await del(dana, `/api/social/templates/${other}`).expect(403)
    expect((await patch(sam, `/api/social/templates/${tpl}`, { caption: 'This week only: {{offer}}', firstComment: '' }).expect(200)).body.template).toMatchObject({ caption: 'This week only: {{offer}}', firstComment: null, name: 'Weekly offer' })
    await del(sam, `/api/social/templates/${other}`).expect(204)
    await del(cora, `/api/social/templates/${tpl}`).expect(404)
  })

  it('"Use" starts a new draft with the template\'s words and its files', async () => {
    await post(vic, `/api/social/templates/${tpl}/use`).expect(403)
    const r = await post(dana, `/api/social/templates/${tpl}/use`, { title: 'Offer, week 51' }).expect(201)
    expect(r.body.post).toMatchObject({ title: 'Offer, week 51', stage: 'DRAFT', format: 'IMAGE', caption: 'This week only: {{offer}}', hashtags: '#rti #offer', link: 'https://rti.example/offer' })
    expect(r.body.post.assets.map((a: { name: string }) => a.name)).toEqual(['Winter banner.png'])
    expect(r.body.post.history[0]).toMatchObject({ type: 'CREATED', note: 'From the template "Weekly offer"' })
    // Without a title it takes the template's name.
    expect((await post(sam, `/api/social/templates/${tpl}/use`).expect(201)).body.post.title).toBe('Weekly offer')
  })

  it('a post is kept as a template, with its files put in the library; a library file taken out leaves the template', async () => {
    const id = await draft(sam, 'Good one', { caption: 'Worth repeating', hashtags: '#again' })
    await bytes(sam, `/api/social/posts/${id}/assets?name=good.png`, png(1080, 1350)).expect(201)
    await post(vic, `/api/social/posts/${id}/template`, { name: 'Repeat' }).expect(403)
    const kept = await post(sam, `/api/social/posts/${id}/template`, { name: 'Repeat' }).expect(201)
    expect(kept.body.template).toMatchObject({ name: 'Repeat', caption: 'Worth repeating', hashtags: '#again' })
    expect(kept.body.template.media).toEqual([expect.objectContaining({ name: 'good.png', width: 1080, height: 1350 })])
    const file = kept.body.template.media[0].id
    expect((await get(sam, `/api/social/projects/${S}/media?q=good`).expect(200)).body.media[0]).toMatchObject({ id: file, templates: 1 })
    await del(sam, `/api/social/library/${file}`).expect(204)
    expect((await get(sam, T).expect(200)).body.templates.find((t: { name: string }) => t.name === 'Repeat').media).toEqual([])
  })
})

describe('hashtag groups and variables', () => {
  const N = `/api/social/projects/${S}/snippets`

  it('a group of hashtags and a named piece of text are kept by whoever works in the project', async () => {
    await post(vic, N, { kind: 'HASHTAGS', name: 'Core', body: '#rti' }).expect(403)
    await post(sam, N, { kind: 'OTHER', name: 'Core', body: '#rti' }).expect(422)
    await post(sam, N, { kind: 'HASHTAGS', name: 'Core', body: ' ,  ' }).expect(422)
    const tags = await post(sam, N, { kind: 'HASHTAGS', name: 'Core', body: 'rti, #recycling  #rti\n#Karachi' }).expect(201)
    expect(tags.body.snippet).toMatchObject({ kind: 'HASHTAGS', name: 'Core', body: '#rti #recycling #Karachi' })
    await post(dana, N, { kind: 'HASHTAGS', name: 'core', body: '#x' }).expect(409)

    await post(sam, N, { kind: 'VARIABLE', name: 'my site', body: 'https://rti.example' }).expect(422)
    await post(sam, N, { kind: 'VARIABLE', name: 'site', body: '   ' }).expect(422)
    const site = await post(sam, N, { kind: 'VARIABLE', name: 'Site', body: ' https://rti.example ' }).expect(201)
    expect(site.body.snippet).toMatchObject({ kind: 'VARIABLE', name: 'Site', body: 'https://rti.example' })
    await post(dana, N, { kind: 'VARIABLE', name: 'SITE', body: 'x' }).expect(409)
    // A group and a variable may share a name.
    await post(dana, N, { kind: 'VARIABLE', name: 'Core', body: 'the core team' }).expect(201)

    const all = (await get(vic, N).expect(200)).body
    expect(all.canEdit).toBe(false)
    expect(all.hashtags.map((h: { name: string }) => h.name)).toEqual(['Core'])
    expect(all.variables.map((v: { name: string }) => v.name)).toEqual(['Core', 'Site'])
    await get(cora, N).expect(404)
    expect((await patch(dana, `/api/social/snippets/${tags.body.snippet.id}`, { body: '#rti #reuse' }).expect(200)).body.snippet.body).toBe('#rti #reuse')
    await patch(dana, `/api/social/snippets/${site.body.snippet.id}`, { name: 'Core' }).expect(409)
    await patch(vic, `/api/social/snippets/${site.body.snippet.id}`, { body: 'x' }).expect(403)
  })

  it('a caption that names a variable is checked, and shown, as it goes out', async () => {
    const id = await draft(sam, 'With a variable', { caption: 'Book at {{site}} or ask for {{offer}}', hashtags: '#rti', accountIds: [fb] })
    const p = (await get(sam, `/api/social/posts/${id}`).expect(200)).body.post
    expect(p.vars).toMatchObject({ site: 'https://rti.example', core: 'the core team' })
    const said = p.problems.filter((x: { field: string }) => x.field === 'caption')
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ stops: false })
    expect(said[0].message).toMatch(/\{\{offer\}\}, which is not a variable of this project/)
    // The variable is made: nothing is left to say.
    const offer = (await post(sam, N, { kind: 'VARIABLE', name: 'offer', body: '10% off' }).expect(201)).body.snippet.id
    expect((await get(sam, `/api/social/posts/${id}`).expect(200)).body.post.problems.filter((x: { field: string }) => x.field === 'caption')).toEqual([])
    expect((await del(sam, `/api/social/snippets/${offer}`).expect(200)).body).toEqual({ held: 0 })
    await del(vic, `/api/social/snippets/${offer}`).expect(404)
  })

  it('a variable that changes holds the approved posts that use it, until they are approved again', async () => {
    const approved = async (title: string, caption: string): Promise<string> => {
      const id = await draft(sam, title, { caption, accountIds: [fb] })
      await bytes(sam, `/api/social/posts/${id}/assets?name=square.jpg`, jpeg(1080, 1080)).expect(201)
      await step(lead, id, { step: 'APPROVE' }).expect(200)
      return id
    }
    const flag = async (id: string): Promise<boolean> => (await get(sam, `/api/social/posts/${id}`).expect(200)).body.post.changedAfterApproval
    // Made while the post is still a draft: nothing is approved yet, nothing is held.
    const waiting = await draft(sam, 'Still a draft', { caption: 'Soon: {{deal}}', accountIds: [fb] })
    const made = (await post(sam, N, { kind: 'VARIABLE', name: 'deal', body: 'free pickup' }).expect(201)).body
    expect(made.held).toBe(0)
    const uses = await approved('Uses the variable', 'This week: {{ Deal }}')
    const plain = await approved('Uses none', 'No variable here')
    // Its text changes: the approved post that names it is marked and its approver told; the others are left alone.
    expect((await patch(dana, `/api/social/snippets/${made.snippet.id}`, { body: 'half price' }).expect(200)).body.held).toBe(1)
    expect(await flag(uses)).toBe(true)
    expect(await flag(plain)).toBe(false)
    expect(await flag(waiting)).toBe(false)
    expect(await prisma.notification.count({ where: { userId: lead.id, title: 'Changed after you approved it', body: { contains: 'Uses the variable' } } })).toBe(1)
    // The same text saved again changes nothing; a post that is held already is not counted (or told) twice.
    expect((await patch(dana, `/api/social/snippets/${made.snippet.id}`, { body: 'half price' }).expect(200)).body.held).toBe(0)
    expect((await patch(dana, `/api/social/snippets/${made.snippet.id}`, { body: 'two for one' }).expect(200)).body.held).toBe(0)
    expect(await prisma.notification.count({ where: { userId: lead.id, title: 'Changed after you approved it', body: { contains: 'Uses the variable' } } })).toBe(1)
    // Approved again, and the variable gets another name: the post would go out as typed, so it is held.
    await step(lead, uses, { step: 'APPROVE' }).expect(200)
    expect(await flag(uses)).toBe(false)
    expect((await patch(sam, `/api/social/snippets/${made.snippet.id}`, { name: 'bargain' }).expect(200)).body.held).toBe(1)
    // Approved again, and a variable is made under the name the post uses: held. Taken away again: held.
    await step(lead, uses, { step: 'APPROVE' }).expect(200)
    const again = (await post(sam, N, { kind: 'VARIABLE', name: 'DEAL', body: 'back again' }).expect(201)).body
    expect(again.held).toBe(1)
    await step(lead, uses, { step: 'APPROVE' }).expect(200)
    expect((await del(sam, `/api/social/snippets/${again.snippet.id}`).expect(200)).body).toEqual({ held: 1 })
    // A hashtag group is put into a post as words when it is picked: changing it later holds nothing.
    const group = (await post(sam, N, { kind: 'HASHTAGS', name: 'deal', body: 'one two' }).expect(201)).body
    expect(group.held).toBe(0)
    expect((await del(sam, `/api/social/snippets/${group.snippet.id}`).expect(200)).body).toEqual({ held: 0 })
    for (const id of [waiting, uses, plain]) await del(sam, `/api/social/posts/${id}`).expect(200)
  })
})

describe('the posting schedule and the queue', () => {
  const Q = `/api/social/projects/${S}/schedule`
  const ready = async (title: string): Promise<string> => {
    const id = await draft(sam, title, { accountIds: [fb] })
    await bytes(sam, `/api/social/posts/${id}/assets?name=square.jpg`, jpeg(1080, 1080)).expect(201)
    await step(lead, id, { step: 'APPROVE' }).expect(200)
    return id
  }

  it('whoever runs the project sets the times of the week; everyone in it reads them', async () => {
    const empty = (await get(vic, Q).expect(200)).body
    expect(empty).toMatchObject({ slots: [], next: null, canEdit: false })
    expect(empty.timezone).toBeTruthy()
    await get(cora, Q).expect(404)
    // No posting times: nothing to queue into.
    const id = await ready('Too early')
    expect((await post(sam, `/api/social/posts/${id}/queue`).expect(422)).body.error).toMatch(/no posting times yet/)

    await put(dana, Q, { slots: [{ weekday: 1, minute: 540 }] }).expect(403)
    await put(sam, Q, { slots: [{ weekday: 8, minute: 540 }] }).expect(422)
    await put(sam, Q, { slots: [{ weekday: 1, minute: 1440 }] }).expect(422)
    // Every day at 10:00 and 15:00; a time given twice is one time.
    const slots = [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) => [{ weekday, minute: 600 }, { weekday, minute: 900 }, { weekday, minute: 600 }])
    const saved = (await put(sam, Q, { slots }).expect(200)).body
    expect(saved.slots).toHaveLength(14)
    expect(saved.canEdit).toBe(true)
    // Two weeks of posting times, all free, in order (28, less today's times that have passed: 26 after 15:00).
    expect(saved.queue.length).toBeGreaterThanOrEqual(26)
    expect(saved.queue.every((q: { slot: boolean; post: unknown }) => q.slot && q.post === null)).toBe(true)
    expect(saved.queue.map((q: { at: string }) => q.at)).toEqual([...saved.queue.map((q: { at: string }) => q.at)].sort())
    expect(saved.next).toBe(saved.queue.find((q: { at: string }) => Date.parse(q.at) > Date.now() + 5 * 60000).at)
  })

  it('"Add to queue" schedules a post at the next free posting time, with the same checks as picking a time', async () => {
    const first = await ready('Queued first')
    const second = await ready('Queued second')
    const next = (await get(sam, Q).expect(200)).body.next as string
    await post(vic, `/api/social/posts/${first}/queue`).expect(403)
    const a = await post(sam, `/api/social/posts/${first}/queue`).expect(200)
    expect(a.body.post).toMatchObject({ stage: 'SCHEDULED', scheduledAt: next })
    const b = await post(dana, `/api/social/posts/${second}/queue`).expect(200)
    expect(b.body.post.stage).toBe('SCHEDULED')
    expect(Date.parse(b.body.post.scheduledAt)).toBeGreaterThan(Date.parse(next))
    // A post that is not approved is not queued, exactly as it is not scheduled.
    const raw = await draft(sam, 'Not approved', { accountIds: [fb] })
    await post(dana, `/api/social/posts/${raw}/queue`).expect(403)

    // The queue shows what sits in each time, and a post scheduled at a time of its own beside them.
    const own = await ready('At its own time')
    const at = new Date(Date.parse(b.body.post.scheduledAt) + 17 * 60000).toISOString()
    await step(sam, own, { step: 'SCHEDULE', scheduledAt: at }).expect(200)
    const q = (await get(vic, Q).expect(200)).body
    const held = q.queue.filter((x: { post: unknown }) => x.post)
    expect(held.map((x: { slot: boolean; post: { title: string } }) => [x.post.title, x.slot])).toEqual([['Queued first', true], ['Queued second', true], ['At its own time', false]])
    expect(Date.parse(q.next)).toBeGreaterThan(Date.parse(b.body.post.scheduledAt))
    // Queued again, a post keeps to the free times: it does not take the place it already has twice.
    const again = await post(sam, `/api/social/posts/${first}/queue`).expect(200)
    expect(again.body.post.scheduledAt).toBe(next)

    // Two people press "Add to queue" in the same moment: each post gets a posting time of its own.
    const one = await ready('Together one')
    const two = await ready('Together two')
    const [x, y] = await Promise.all([post(sam, `/api/social/posts/${one}/queue`), post(dana, `/api/social/posts/${two}/queue`)])
    expect([x.status, y.status]).toEqual([200, 200])
    expect(x.body.post.scheduledAt).not.toBe(y.body.post.scheduledAt)
    // A post given, by hand, the minute another post already has: the queue shows both, each on its own line.
    const twin = await ready('Same minute by hand')
    await step(sam, twin, { step: 'SCHEDULE', scheduledAt: next }).expect(200)
    const lines = (await get(vic, Q).expect(200)).body.queue.filter((l: { at: string }) => l.at === next)
    expect(lines.map((l: { slot: boolean; post: { title: string } }) => [l.post.title, l.slot]).sort()).toEqual([['Queued first', true], ['Same minute by hand', true]])
  })
})

describe('webhooks of a project', () => {
  const H = `/api/social/projects/${S}/webhooks`
  let hook = ''
  let secret = ''

  it('whoever runs the project adds an address and picks the events; the secret is shown once', async () => {
    await get(dana, H).expect(403)
    await get(cora, H).expect(404)
    const none = (await get(sam, H).expect(200)).body
    expect(none.webhooks).toEqual([])
    expect(none.events.map((e: { key: string }) => e.key)).toContain('post.published')
    await post(dana, H, { name: 'Zap', url: 'https://example.test/social', events: ['post.scheduled'] }).expect(403)
    await post(sam, H, { name: 'Zap', url: 'ftp://example.test/social', events: ['post.scheduled'] }).expect(400)
    await post(sam, H, { name: 'Zap', url: 'https://example.test/social', events: [] }).expect(422)
    await post(sam, H, { name: 'Zap', url: 'https://example.test/social', events: ['lead.created'] }).expect(422) // a company event, not a project's
    await post(sam, H, { name: '', url: 'https://example.test/social', events: ['post.scheduled'] }).expect(422)
    const made = await post(sam, H, { name: 'Zap', url: 'https://example.test/social', events: ['post.sent_for_approval', 'post.deleted', 'post.sent_for_approval'] }).expect(201)
    expect(made.body.webhook).toMatchObject({ name: 'Zap', url: 'https://example.test/social', events: ['post.sent_for_approval', 'post.deleted'], active: true, failCount: 0 })
    expect(made.body.secret).toMatch(/^whsec_/)
    hook = made.body.webhook.id
    secret = made.body.secret
    const listed = (await get(lead, H).expect(200)).body
    expect(listed.webhooks).toHaveLength(1)
    expect(JSON.stringify(listed)).not.toContain(secret)
    // It is the project's: the company's own list of webhooks does not show it, and cannot change or remove it.
    const company = (await get(w.superAdmin, '/api/company/api').expect(200)).body
    expect(company.webhooks).toEqual([])
    await del(w.superAdmin, `/api/company/api/webhooks/${hook}`).expect(404)
    expect(await prisma.webhook.count({ where: { id: hook } })).toBe(1)
  })

  it('it is told what it asked for, signed with its secret, and nothing else', async () => {
    webhookLog.length = 0
    const id = await draft(sam, 'Told to the hook') // post.created: not asked for
    await step(sam, id, { step: 'SUBMIT', reviewerId: lead.id, note: 'Please look' }).expect(200)
    await until(() => webhookLog.some((l) => l.event === 'post.sent_for_approval'))
    await del(sam, `/api/social/posts/${id}`).expect(200)
    await until(() => webhookLog.some((l) => l.event === 'post.deleted'))
    expect(webhookLog.map((l) => l.event)).toEqual(['post.sent_for_approval', 'post.deleted'])
    const sent = webhookLog[0]
    expect(sent.url).toBe('https://example.test/social')
    expect(sent.signature).toBe(sign(sent.body, secret))
    const body = JSON.parse(sent.body)
    expect(body).toMatchObject({ event: 'post.sent_for_approval', data: { postId: id, title: 'Told to the hook', byId: sam.id, toId: lead.id, note: 'Please look' } })
    expect(body.id).toMatch(/^evt_/)
    // A webhook of the company is not told about a project's posts.
    expect(webhookLog.every((l) => l.url === 'https://example.test/social')).toBe(true)
  })

  it('what was sent is listed and can be sent again; a test says whether the address answers', async () => {
    await until(async () => (await prisma.webhookDelivery.count({ where: { webhookId: hook } })) === 2)
    await get(dana, `/api/social/webhooks/${hook}/deliveries`).expect(403)
    const list = (await get(sam, `/api/social/webhooks/${hook}/deliveries`).expect(200)).body.deliveries
    expect(list.map((d: { event: string }) => d.event).sort()).toEqual(['post.deleted', 'post.sent_for_approval'])
    expect(list.every((d: { ok: boolean; status: number; canResend: boolean }) => d.ok && d.status === 200 && d.canResend)).toBe(true)
    const one = list.find((d: { event: string }) => d.event === 'post.sent_for_approval')
    expect(JSON.parse(one.body).data.title).toBe('Told to the hook')

    webhookLog.length = 0
    await post(dana, `/api/social/webhook-deliveries/${one.id}/resend`).expect(403)
    expect((await post(sam, `/api/social/webhook-deliveries/${one.id}/resend`).expect(200)).body).toMatchObject({ ok: true, status: 200 })
    expect(webhookLog).toEqual([expect.objectContaining({ event: 'post.sent_for_approval', body: one.body, signature: sign(one.body, secret) })])
    expect((await post(sam, `/api/social/webhooks/${hook}/test`).expect(200)).body).toMatchObject({ ok: true, status: 200 })
    expect(webhookLog[1]).toMatchObject({ event: 'test' })
    expect((await get(sam, `/api/social/webhooks/${hook}/deliveries?state=failed`).expect(200)).body.deliveries).toEqual([])
    expect((await get(sam, `/api/social/webhooks/${hook}/deliveries?state=ok`).expect(200)).body.deliveries).toHaveLength(4)
  })

  it('an address that fails is said so; the secret can be changed; a project has ten at most', async () => {
    const bad = (await post(sam, H, { name: 'Broken', url: 'https://example.test/fail', events: ['post.created'] }).expect(201)).body.webhook.id
    expect((await post(sam, `/api/social/webhooks/${bad}/test`).expect(200)).body).toMatchObject({ ok: false, status: 500 })
    expect((await get(sam, `/api/social/webhooks/${bad}/deliveries?state=failed`).expect(200)).body.deliveries).toHaveLength(1)
    // Switched off, changed, switched on again.
    expect((await patch(sam, `/api/social/webhooks/${bad}`, { active: false, name: 'Broken (off)' }).expect(200)).body.webhook).toMatchObject({ active: false, name: 'Broken (off)' })
    await patch(sam, `/api/social/webhooks/${bad}`, { url: 'not an address' }).expect(400)
    await patch(dana, `/api/social/webhooks/${bad}`, { active: true }).expect(403)

    const changed = await post(sam, `/api/social/webhooks/${hook}/secret`).expect(200)
    expect(changed.body.secret).toMatch(/^whsec_/)
    expect(changed.body.secret).not.toBe(secret)
    webhookLog.length = 0
    await post(sam, `/api/social/webhooks/${hook}/test`).expect(200)
    expect(webhookLog[0].signature).toBe(sign(webhookLog[0].body, changed.body.secret))

    for (let i = 0; i < 8; i++) await post(sam, H, { name: `More ${i}`, url: 'https://example.test/more', events: ['account.added'] }).expect(201)
    expect((await post(sam, H, { name: 'Eleventh', url: 'https://example.test/more', events: ['account.added'] }).expect(409)).body.error).toMatch(/10 webhooks/)
    await del(dana, `/api/social/webhooks/${bad}`).expect(403)
    await del(sam, `/api/social/webhooks/${bad}`).expect(204)
    await get(sam, `/api/social/webhooks/${bad}/deliveries`).expect(404)
    expect((await get(sam, H).expect(200)).body.webhooks).toHaveLength(9)
  })
})

describe('several posts at once', () => {
  it('archives what the person may archive and says what was left, with why; brings them back the same way', async () => {
    const mine = await draft(dana, 'Dana draft')
    const sams = await draft(sam, 'Sam draft')
    const r = (await post(dana, '/api/social/posts/bulk', { ids: [mine, sams, 'not-a-post', mine], action: 'archive' }).expect(200)).body
    expect(r.done).toEqual([mine])
    expect(r.skipped).toEqual([expect.objectContaining({ id: sams, title: 'Sam draft', why: expect.stringMatching(/Only someone who runs the project/) }), { id: 'not-a-post', title: '', why: 'Not found' }])
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id: mine } })).archivedAt).not.toBeNull()
    expect((await prisma.socialPost.findUniqueOrThrow({ where: { id: sams } })).archivedAt).toBeNull()
    // Someone outside the project learns nothing about its posts; someone who only reads it changes nothing.
    expect((await post(cora, '/api/social/posts/bulk', { ids: [sams], action: 'archive' }).expect(200)).body).toEqual({ done: [], skipped: [{ id: sams, title: '', why: 'Not found' }] })
    expect((await post(vic, '/api/social/posts/bulk', { ids: [sams], action: 'archive' }).expect(200)).body.done).toEqual([])
    await post(sam, '/api/social/posts/bulk', { ids: [], action: 'archive' }).expect(422)
    await post(sam, '/api/social/posts/bulk', { ids: [sams], action: 'burn' }).expect(422)

    expect((await post(sam, '/api/social/posts/bulk', { ids: [mine, sams], action: 'archive' }).expect(200)).body.done).toEqual([mine, sams])
    // The archive is the Trash of the Posts page.
    const trash = (await get(sam, `/api/social/posts?project=${S}&archived=1`).expect(200)).body.posts.filter((p: { archived: boolean }) => p.archived).map((p: { id: string }) => p.id)
    expect(trash).toEqual(expect.arrayContaining([mine, sams]))
    expect((await post(dana, '/api/social/posts/bulk', { ids: [mine, sams], action: 'restore' }).expect(200)).body).toMatchObject({ done: [mine], skipped: [expect.objectContaining({ id: sams })] })
    expect((await post(lead, '/api/social/posts/bulk', { ids: [sams], action: 'restore' }).expect(200)).body.done).toEqual([sams])
  })
})

describe('engagement: the comments under the posts', () => {
  const E = '/api/social/engagement'
  type Row = { id: string; author: string; text: string; state: string; mine: boolean; canAnswer: boolean; account: { platform: string }; post: { url: string; text: string }; reply: { text: string; by: string } | null; parent: unknown; doneBy: string | null }
  const inbox = async (who: Who, query = '') => (await get(who, `${E}${query}`).expect(200)).body as { comments: Row[]; counts: { open: number; done: number }; accounts: { id: string; platform: string; connected: boolean; reads: boolean; readAt: string | null }[]; canRead: boolean }

  it('before an account is connected the inbox is empty and says which accounts could be read', async () => {
    const box = await inbox(sam)
    expect(box).toMatchObject({ comments: [], counts: { open: 0, done: 0 }, canRead: true })
    expect(box.accounts.map((a) => [a.platform, a.connected, a.reads]).sort()).toEqual([['FACEBOOK', false, true], ['INSTAGRAM', false, true]])
    expect((await inbox(cora)).accounts).toEqual([])
  })

  it('connecting the accounts reads the comments: what waits is open, what the account answered is done', async () => {
    const start = await post(sam, `/api/social/projects/${S}/connect/meta`).expect(200)
    const state = new URL(start.body.url).searchParams.get('state')!
    const cookie = (start.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ')
    await request(app).get(`/api/social/connect/meta/callback?code=the-code&state=${encodeURIComponent(state)}`).set('Cookie', cookie).expect(302)
    await until(async () => (await prisma.brandProfile.count({ where: { id: { in: [insta, fb] }, commentsAt: { not: null } } })) === 2)

    // Six comments in the last 30 days (the one under a post of long ago is not read); two of them the account's own.
    expect(await prisma.socialNetComment.count()).toBe(6)
    const box = await inbox(vic)
    expect(box.counts).toEqual({ open: 2, done: 0 + 2 })
    expect(box.comments.map((c) => [c.author, c.text, c.state]).sort()).toEqual([['@buyer', 'What does a pickup cost?', 'OPEN'], ['Ali Customer', 'How much is a pickup?', 'OPEN']])
    expect(box.comments.every((c) => !c.mine && c.canAnswer === false)).toBe(true) // vic only reads the project
    const ali = box.comments.find((c) => c.author === 'Ali Customer')!
    expect(ali).toMatchObject({ account: { platform: 'FACEBOOK' }, post: { url: 'https://www.facebook.com/rti/posts/500', text: 'A link we shared' }, reply: null, parent: null })
    expect(box.accounts.every((a) => a.connected && a.reads && a.readAt)).toBe(true)

    const done = await inbox(sam, '?state=done')
    expect(done.comments.map((c) => [c.author, c.state]).sort()).toEqual([['@fan_one', 'DONE'], ['Sara Buyer', 'DONE']])
    expect((await inbox(sam, '?state=all')).comments).toHaveLength(4)
    expect((await inbox(sam, `?account=${insta}`)).comments.map((c) => c.author)).toEqual(['@buyer'])
    expect((await inbox(sam, '?q=PICKUP')).comments).toHaveLength(2)
    expect((await inbox(sam, `?project=${S}`)).comments).toHaveLength(2)
    await get(cora, `${E}?project=${S}`).expect(404)
    expect((await inbox(cora)).comments).toEqual([])
  })

  it('an answer is written on the network as the account, and the comment is done', async () => {
    const open = (await inbox(sam)).comments
    const ali = open.find((c) => c.author === 'Ali Customer')!
    const buyer = open.find((c) => c.author === '@buyer')!
    expect(ali.canAnswer).toBe(true)
    await post(vic, `${E}/${ali.id}/reply`, { text: 'From 500 rupees.' }).expect(403)
    await post(cora, `${E}/${ali.id}/reply`, { text: 'From 500 rupees.' }).expect(404)
    await post(sam, `${E}/${ali.id}/reply`, { text: '  ' }).expect(422)
    // The network says no: nothing changes, and its own words are shown.
    expect((await post(sam, `${E}/${ali.id}/reply`, { text: 'refuse this' }).expect(422)).body.error).toMatch(/This comment was removed/)
    expect((await prisma.socialNetComment.findUniqueOrThrow({ where: { id: ali.id } })).state).toBe('OPEN')

    net.calls = []
    await post(dana, `${E}/${ali.id}/reply`, { text: 'From 500 rupees, any area.' }).expect(200)
    expect(net.calls).toEqual([{ method: 'POST', path: '/page-1_500_1/comments', params: { message: 'From 500 rupees, any area.', access_token: 'page-key' } }])
    await post(sam, `${E}/${buyer.id}/reply`, { text: 'Sent you a message.', done: false }).expect(200)
    expect(net.calls[1]).toMatchObject({ method: 'POST', path: '/igc-3/replies', params: { message: 'Sent you a message.' } })

    const after = await inbox(sam, '?state=all')
    expect(after.counts).toEqual({ open: 1, done: 3 })
    const dannaName = (await prisma.user.findUniqueOrThrow({ where: { id: dana.id } })).name
    expect(after.comments.find((c) => c.id === ali.id)).toMatchObject({ state: 'DONE', reply: { text: 'From 500 rupees, any area.', by: dannaName }, doneBy: dannaName })
    // Answered without closing: it still waits, and that is kept as a person's word (reading the account again,
    // which sees the answer, does not close it).
    expect(after.comments.find((c) => c.id === buyer.id)).toMatchObject({ state: 'OPEN', reply: { text: 'Sent you a message.' } })
    expect((await prisma.socialNetComment.findUniqueOrThrow({ where: { id: buyer.id } })).doneAt).not.toBeNull()
    // The same answer pressed twice is on the network once; other words may follow.
    net.calls = []
    expect((await post(dana, `${E}/${ali.id}/reply`, { text: 'From 500 rupees, any area.' }).expect(409)).body.error).toMatch(/sent a moment ago/)
    expect(net.calls).toEqual([])
    // The answers are the account's own comments: kept, never shown as waiting.
    expect(await prisma.socialNetComment.count({ where: { mine: true } })).toBe(4)
    // The account's own comment is not answered from here.
    const own = await prisma.socialNetComment.findFirstOrThrow({ where: { mine: true } })
    await post(sam, `${E}/${own.id}/reply`, { text: 'Talking to myself' }).expect(422)
  })

  it('a comment is marked done or opened again by hand, and reading the account again leaves that as the person said', async () => {
    const buyer = (await inbox(sam)).comments[0]
    await post(vic, `${E}/${buyer.id}/state`, { state: 'DONE' }).expect(403)
    await post(sam, `${E}/${buyer.id}/state`, { state: 'GONE' }).expect(422)
    await post(sam, `${E}/${buyer.id}/state`, { state: 'DONE' }).expect(200)
    expect((await inbox(sam)).counts).toEqual({ open: 0, done: 4 })
    // Sara's question was answered on Facebook itself; someone opens it again.
    const sara = (await inbox(sam, '?state=done')).comments.find((c) => c.author === 'Sara Buyer')!
    await post(dana, `${E}/${sara.id}/state`, { state: 'OPEN' }).expect(200)

    // "Read now", pressed at once after a read, asks the networks nothing.
    net.calls = []
    expect((await post(sam, `${E}/refresh`).expect(200)).body).toEqual({ read: 2, later: 0, errors: [] })
    expect(net.calls).toEqual([])
    // Later it reads again: no comment is doubled, and Sara's stays open.
    await prisma.brandProfile.updateMany({ where: { id: { in: [insta, fb] } }, data: { commentsAt: new Date(Date.now() - 10 * 60000) } })
    expect((await post(vic, `${E}/refresh`, { project: S }).expect(200)).body).toEqual({ read: 2, later: 0, errors: [] })
    expect(net.calls.map((c) => c.path).sort()).toEqual(['/ig-1/media', '/page-1/published_posts'])
    expect(await prisma.socialNetComment.count()).toBe(8)
    const box = await inbox(sam)
    expect(box.comments.map((c) => c.author)).toEqual(['Sara Buyer'])
    expect(box.counts).toEqual({ open: 1, done: 3 })

    // The hourly job reads the comments of the accounts that were not read for about an hour, and only those.
    net.calls = []
    expect(await runAsCompany(HOME_COMPANY_ID, () => commentsTick())).toBe(0)
    expect(net.calls).toEqual([])
    await prisma.brandProfile.update({ where: { id: fb }, data: { commentsAt: new Date(Date.now() - 70 * 60000) } })
    expect(await runAsCompany(HOME_COMPANY_ID, () => commentsTick())).toBe(1)
    expect(net.calls.map((c) => c.path)).toEqual(['/page-1/published_posts'])
    expect(await prisma.socialNetComment.count()).toBe(8)

    // Everything that waits, done in one go by someone who works in the project.
    await post(vic, `${E}/done`, {}).expect(403)
    expect((await post(dana, `${E}/done`, { project: S }).expect(200)).body).toEqual({ done: 1 })
    expect((await inbox(sam)).counts).toEqual({ open: 0, done: 4 })
  })

  it('with connecting switched off nothing is read or answered, and what was read stays to be looked at', async () => {
    await setCompanyFlag('social-connect', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    const box = await inbox(sam, '?state=all')
    expect(box.canRead).toBe(false)
    expect(box.comments).toHaveLength(4)
    await post(sam, `${E}/refresh`).expect(409)
    await post(sam, `${E}/${box.comments[0].id}/reply`, { text: 'Hello' }).expect(409)
    await setCompanyFlag('social-connect', HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
  })
})
