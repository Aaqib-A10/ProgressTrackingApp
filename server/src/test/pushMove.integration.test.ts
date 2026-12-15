import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import request from 'supertest'

// The real push service is never called: record where a pop-up would go.
const sentTo: string[] = []
vi.mock('web-push', () => ({
  default: {
    generateVAPIDKeys: () => ({ publicKey: 'BPUBLICKEY_test_1234567890', privateKey: 'private_test' }),
    sendNotification: async (sub: { endpoint: string }) => { sentTo.push(sub.endpoint.split('/').pop() ?? ''); return { statusCode: 201 } },
  },
}))

import { app, auth, prisma, seedWorld, type SeededWorld } from './helpers'
import { fillPushSites } from '../lib/push'

// After Metriq moved to another address (lib/site.ts): a browser registers its pop-ups again on the new address.
// Its registration on the old address must go then, or every pop-up comes twice.
let w: SeededWorld
const OLD = 'old.example.test'
const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const CHROME_WIN_NEWER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36'
const FIREFOX_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' }
const ep = (n: string) => `https://push.example.com/move/${n}`

const register = (who: SeededWorld['itadMember'], n: string, ua: string, host?: string) => {
  const r = request(app).post('/api/push/subscribe').set(...auth(who)).set('User-Agent', ua)
  return (host ? r.set('Host', host) : r).send({ endpoint: ep(n), keys }).expect(200)
}
const mine = async (who: SeededWorld['itadMember']) =>
  (await prisma.pushSubscription.findMany({ where: { userId: who.id }, select: { endpoint: true } })).map((s) => s.endpoint.split('/').pop()).sort()

beforeAll(async () => { process.env.PUSH_IN_TESTS = '1'; w = await seedWorld() })
afterAll(async () => { delete process.env.APP_URL_FORMER; delete process.env.PUSH_IN_TESTS; await prisma.$disconnect() })
const popUp = async (who: SeededWorld['itadMember']) => { sentTo.length = 0; await request(app).post('/api/push/test').set(...auth(who)).expect(200); return [...sentTo].sort() }

describe('pop-ups after a move to another address', () => {
  it('a registration says which address it was made on', async () => {
    process.env.APP_URL_FORMER = `https://${OLD}`
    await register(w.itadMember, 'old-chrome', CHROME_WIN, OLD)
    await register(w.itadMember, 'old-firefox', FIREFOX_WIN, OLD)
    await register(w.itadMember, 'old-phone', CHROME_ANDROID, OLD)
    await register(w.itadLead, 'lead-old-chrome', CHROME_WIN, OLD)
    // One made before the column existed: nothing in "site".
    const me = await prisma.user.findUniqueOrThrow({ where: { id: w.itadMember.id }, select: { companyId: true } })
    await prisma.pushSubscription.create({ data: { userId: w.itadMember.id, companyId: me.companyId, endpoint: ep('older-chrome'), p256dh: keys.p256dh, auth: keys.auth, userAgent: CHROME_WIN } })
    const row = await prisma.pushSubscription.findUnique({ where: { endpoint: ep('old-chrome') } })
    expect(row?.site).toBe(`https://${OLD}`)
    expect(await mine(w.itadMember)).toEqual(['old-chrome', 'old-firefox', 'old-phone', 'older-chrome'])
  })

  it('registering on the old address forgets nothing', async () => {
    await register(w.itadMember, 'old-chrome', CHROME_WIN, OLD)
    expect(await mine(w.itadMember)).toEqual(['old-chrome', 'old-firefox', 'old-phone', 'older-chrome'])
  })

  it('the same kind of browser registering on the new address takes the place of its old registrations, and only those', async () => {
    // A newer version of the browser by now: still the same browser.
    await register(w.itadMember, 'new-chrome', CHROME_WIN_NEWER)
    expect(await mine(w.itadMember)).toEqual(['new-chrome', 'old-firefox', 'old-phone'])
    expect((await prisma.pushSubscription.findUnique({ where: { endpoint: ep('new-chrome') } }))?.site).not.toBe(`https://${OLD}`)
    // Someone else's browser of the same kind is theirs.
    expect(await mine(w.itadLead)).toEqual(['lead-old-chrome'])
    // Sent again on every start of the app: nothing more goes, and it does not take itself out.
    await register(w.itadMember, 'new-chrome', CHROME_WIN_NEWER)
    expect(await mine(w.itadMember)).toEqual(['new-chrome', 'old-firefox', 'old-phone'])
    // A second computer with the same browser, already on the new address, is kept.
    await register(w.itadMember, 'new-chrome-home', CHROME_WIN)
    expect(await mine(w.itadMember)).toEqual(['new-chrome', 'new-chrome-home', 'old-firefox', 'old-phone'])
  })

  it('a browser that says nothing about itself forgets nothing', async () => {
    await register(w.itadMember, 'unknown', 'curl/8.0')
    expect(await mine(w.itadMember)).toEqual(['new-chrome', 'new-chrome-home', 'old-firefox', 'old-phone', 'unknown'])
  })

  it('without an address from before, nothing is ever forgotten', async () => {
    delete process.env.APP_URL_FORMER
    await register(w.itadLead, 'lead-new-chrome', CHROME_WIN)
    expect(await mine(w.itadLead)).toEqual(['lead-new-chrome', 'lead-old-chrome'])
  })

  it('once the old address is switched off, its registrations get no pop-ups; they are kept, in case it comes back', async () => {
    // The lead has one registration from the old address and one from the new.
    process.env.APP_URL_FORMER = `https://${OLD}`
    expect(await popUp(w.itadLead)).toEqual(['lead-new-chrome', 'lead-old-chrome'])
    delete process.env.APP_URL_FORMER
    expect(await popUp(w.itadLead)).toEqual(['lead-new-chrome'])
    expect(await mine(w.itadLead)).toEqual(['lead-new-chrome', 'lead-old-chrome'])
    process.env.APP_URL_FORMER = `https://${OLD}`
    expect(await popUp(w.itadLead)).toEqual(['lead-new-chrome', 'lead-old-chrome'])
    delete process.env.APP_URL_FORMER
  })

  it('a registration from before the address was recorded still gets pop-ups, and is given the address when the server starts', async () => {
    const me = await prisma.user.findUniqueOrThrow({ where: { id: w.leadgenMember.id }, select: { companyId: true } })
    await prisma.pushSubscription.create({ data: { userId: w.leadgenMember.id, companyId: me.companyId, endpoint: ep('before-column'), p256dh: keys.p256dh, auth: keys.auth, userAgent: CHROME_WIN } })
    expect(await popUp(w.leadgenMember)).toEqual(['before-column'])
    expect(await fillPushSites()).toBeGreaterThanOrEqual(1)
    const row = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep('before-column') } })
    expect(row.site).toBe((await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: ep('lead-new-chrome') } })).site)
    expect(await fillPushSites()).toBe(0)
    expect(await popUp(w.leadgenMember)).toEqual(['before-column'])
  })
})
