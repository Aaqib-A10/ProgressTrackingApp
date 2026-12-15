import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import request from 'supertest'

// The real push service is never called: record what would be sent.
const sent: { endpoint: string; payload: Record<string, unknown> }[] = []
vi.mock('web-push', () => ({
  default: {
    generateVAPIDKeys: () => ({ publicKey: 'BPUBLICKEY_test_1234567890', privateKey: 'private_test' }),
    sendNotification: async (sub: { endpoint: string }, body: string) => { sent.push({ endpoint: sub.endpoint, payload: JSON.parse(body) }); return { statusCode: 201 } },
  },
}))

import { app, auth, prisma, seedWorld, type SeededWorld } from './helpers'
import { hashPassword } from '../lib/auth'
import { ensureHomeCompany, HOME_COMPANY_ID } from '../lib/company'

// The owner console, Settings, "Send a notice": one notification from Metriq to everyone in one company or in
// every company. It shows in a bar on top of the app until the person closes it, in the bell, and as a pop-up.

const EMAIL = 'owner-notice@test.local'
const PASSWORD = 'Owner2026x'
const OTHER = 'notice-other-co'
const CLOSED = 'notice-closed-co'
let w: SeededWorld
let other = ''
let gone = ''
const flush = () => new Promise((r) => setTimeout(r, 400))
const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' }

async function owner() {
  const a = request.agent(app)
  await a.post('/api/owner/login').send({ email: EMAIL, password: PASSWORD }).expect(200)
  return a
}
const noticesOf = (userId: string) => prisma.notification.findMany({ where: { userId, type: 'ANNOUNCEMENT' }, orderBy: { createdAt: 'asc' } })

beforeAll(async () => {
  process.env.PUSH_IN_TESTS = '1'
  w = await seedWorld()
  await ensureHomeCompany()
  await prisma.ownerAuditLog.deleteMany()
  await prisma.platformOwner.deleteMany()
  await prisma.company.deleteMany({ where: { id: { in: [OTHER, CLOSED] } } })
  await prisma.company.update({ where: { id: HOME_COMPANY_ID }, data: { status: 'ACTIVE', name: '99 Technologies' } })
  await prisma.platformOwner.create({ data: { name: 'Anees', email: EMAIL, passwordHash: await hashPassword(PASSWORD) } })
  const hash = await hashPassword('Password123x')
  await prisma.company.create({ data: { id: OTHER, name: 'Another Co', slug: OTHER, plan: 'business' } })
  await prisma.company.create({ data: { id: CLOSED, name: 'Closed Co', slug: CLOSED, plan: 'business', status: 'SUSPENDED' } })
  other = (await prisma.user.create({ data: { companyId: OTHER, name: 'Olga Other', email: 'olga@other.local.test', role: 'SUPER_ADMIN', status: 'ACTIVE', isActive: true, passwordHash: hash } })).id
  await prisma.user.create({ data: { companyId: CLOSED, name: 'Carl Closed', email: 'carl@closed.local.test', role: 'SUPER_ADMIN', status: 'ACTIVE', isActive: true, passwordHash: hash } })
  // Someone of 99 Technologies who has left: cannot sign in, gets nothing.
  gone = (await prisma.user.create({ data: { companyId: HOME_COMPANY_ID, name: 'Gone Person', email: 'gone.notice@99.local.test', role: 'MEMBER', status: 'ACTIVE', isActive: false, passwordHash: hash } })).id
  await prisma.notification.deleteMany({ where: { type: 'ANNOUNCEMENT' } })
})
afterAll(async () => {
  delete process.env.PUSH_IN_TESTS
  await prisma.user.deleteMany({ where: { id: gone } })
  await prisma.company.deleteMany({ where: { id: { in: [OTHER, CLOSED] } } })
  await prisma.$disconnect()
})
beforeEach(() => { sent.length = 0 })

describe('a notice from Metriq (owner console)', () => {
  it('only the owner sends one', async () => {
    await request(app).get('/api/owner/notice').expect(401)
    await request(app).get('/api/owner/notice').set(...auth(w.superAdmin)).expect(401)
    await request(app).post('/api/owner/notice').set(...auth(w.superAdmin)).send({ title: 'Hello all', body: 'A notice', companyId: null }).expect(401)
    expect(await prisma.notification.count({ where: { type: 'ANNOUNCEMENT' } })).toBe(0)
  })

  it('says who a notice can go to: companies that are open, with the people who can sign in', async () => {
    const a = await owner()
    const info = (await a.get('/api/owner/notice').expect(200)).body
    const home = await prisma.user.count({ where: { companyId: HOME_COMPANY_ID, isActive: true, status: 'ACTIVE' } })
    expect(info.companies.find((c: { id: string }) => c.id === HOME_COMPANY_ID)).toMatchObject({ name: '99 Technologies', people: home })
    expect(info.companies.find((c: { id: string }) => c.id === OTHER)).toMatchObject({ name: 'Another Co', people: 1 })
    expect(info.companies.find((c: { id: string }) => c.id === CLOSED)).toBeUndefined()
    expect(info.people).toBe(info.companies.reduce((n: number, c: { people: number }) => n + c.people, 0))
    expect(info.sent).toEqual([])
  })

  it('a notice with nothing in it, or for a company that is not there, sends nothing', async () => {
    const a = await owner()
    expect((await a.post('/api/owner/notice').send({ title: 'x', body: 'A notice', companyId: HOME_COMPANY_ID }).expect(400)).body.error).toMatch(/title/)
    await a.post('/api/owner/notice').send({ title: 'Hello all', body: '', companyId: HOME_COMPANY_ID }).expect(400)
    await a.post('/api/owner/notice').send({ title: 'Hello all', body: 'A notice', companyId: 'no-such-company' }).expect(404)
    expect((await a.post('/api/owner/notice').send({ title: 'Hello all', body: 'A notice', companyId: CLOSED }).expect(409)).body.error).toMatch(/Nobody in Closed Co/)
    expect(await prisma.notification.count({ where: { type: 'ANNOUNCEMENT' } })).toBe(0)
  })

  it('to one company: everyone there who can sign in gets it, nobody else; also someone who muted System, as a pop-up too', async () => {
    // The member muted "System" and has a browser registered for pop-ups.
    await prisma.user.update({ where: { id: w.itadMember.id }, data: { notifyMuted: ['system'] } })
    await request(app).post('/api/push/subscribe').set(...auth(w.itadMember)).send({ endpoint: 'https://push.example.com/notice/member', keys }).expect(200)
    const a = await owner()
    const home = await prisma.user.count({ where: { companyId: HOME_COMPANY_ID, isActive: true, status: 'ACTIVE' } })
    const r = (await a.post('/api/owner/notice').send({ title: 'Metriq is moving', body: 'From Friday, open metriqofficial.com and sign in with the same email and password.', companyId: HOME_COMPANY_ID }).expect(200)).body
    expect(r.reached).toBe(home)
    expect(r.sent[0]).toMatchObject({ title: 'Metriq is moving', to: '99 Technologies', people: home })
    expect(await prisma.notification.count({ where: { type: 'ANNOUNCEMENT' } })).toBe(home)
    const mine = await noticesOf(w.itadMember.id)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ companyId: HOME_COMPANY_ID, title: 'Metriq is moving', link: '/app/notifications', readAt: null })
    expect(await noticesOf(other)).toHaveLength(0)
    expect(await noticesOf(gone)).toHaveLength(0)
    await flush()
    expect(sent.filter((s) => s.endpoint.endsWith('/notice/member'))).toEqual([expect.objectContaining({ payload: expect.objectContaining({ kind: 'alert', type: 'ANNOUNCEMENT', title: 'Metriq is moving' }) })])
    // The button pressed twice: nothing goes out again.
    expect((await a.post('/api/owner/notice').send({ title: 'Metriq is moving', body: 'From Friday, open metriqofficial.com and sign in with the same email and password.', companyId: HOME_COMPANY_ID }).expect(409)).body.error).toMatch(/a moment ago/)
    expect(await prisma.notification.count({ where: { type: 'ANNOUNCEMENT' } })).toBe(home)
    // It is in the owner's log.
    expect(await prisma.ownerAuditLog.count({ where: { action: 'NOTICE_SENT', companyId: HOME_COMPANY_ID } })).toBe(1)
  })

  it('the person has it on top of the app until they close it; "mark all read" leaves it there', async () => {
    const list = (await request(app).get('/api/notifications').set(...auth(w.itadMember)).expect(200)).body
    expect(list.notices).toEqual([{ id: expect.any(String), title: 'Metriq is moving', body: expect.stringContaining('metriqofficial.com') }])
    // Muted System, and still counted: a notice from Metriq is never muted.
    expect(list.notifications.some((n: { id: string }) => n.id === list.notices[0].id)).toBe(true)
    await request(app).post('/api/notifications/read-all').set(...auth(w.itadMember)).expect(200)
    await request(app).post('/api/notifications/read-all?category=system').set(...auth(w.itadMember)).expect(200)
    expect((await request(app).get('/api/notifications').set(...auth(w.itadMember)).expect(200)).body.notices).toHaveLength(1)
    // "Got it".
    await request(app).post(`/api/notifications/${list.notices[0].id}/read`).set(...auth(w.itadMember)).expect(204)
    expect((await request(app).get('/api/notifications').set(...auth(w.itadMember)).expect(200)).body.notices).toEqual([])
    // Somebody else's is still there, and someone of another company has none.
    expect((await request(app).get('/api/notifications').set(...auth(w.itadLead)).expect(200)).body.notices).toHaveLength(1)
    await prisma.user.update({ where: { id: w.itadMember.id }, data: { notifyMuted: [] } })
  })

  it('to every company: everyone who can sign in, not the closed company', async () => {
    const a = await owner()
    const all = await prisma.user.count({ where: { isActive: true, status: 'ACTIVE', company: { status: { not: 'SUSPENDED' } } } })
    const r = (await a.post('/api/owner/notice').send({ title: 'Planned work on Sunday', body: 'Metriq will be slow for a few minutes on Sunday at 9 pm.', companyId: null }).expect(200)).body
    expect(r.reached).toBe(all)
    expect(r.sent[0]).toMatchObject({ title: 'Planned work on Sunday', to: 'Every company', people: all })
    expect(r.sent).toHaveLength(2)
    expect(await noticesOf(other)).toHaveLength(1)
    expect(await noticesOf(w.itadMember.id)).toHaveLength(2)
    expect(await prisma.notification.count({ where: { type: 'ANNOUNCEMENT', company: { id: CLOSED } } })).toBe(0)
    expect(await noticesOf(gone)).toHaveLength(0)
  })
})
