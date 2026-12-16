import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { DateTime } from 'luxon'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { companyTz } from '../lib/time'
import { buckets, bucketOf } from '../lib/pm/progress'
import { setAuditBaseUrl } from '../lib/health/audit'
import { askerOf, forgetAsker } from '../lib/metra/access'
import { readData } from '../lib/metra/catalog'

// The progress report: what one person or one project got done in a period (tasks finished, pages
// started, approved and published), read from what happened. Who may see whose.
//
// Roles:  itadLead = project ADMIN (approves)  ·  itadMember = MEMBER (writes, does the tasks)
//         inventoryMember = MEMBER (builds the page)  ·  leadgenLead = in no project

let w: SeededWorld
let server: Server
const K = 'PRG'
type Who = SeededWorld['itadMember']
const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const para = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const today = () => DateTime.now().setZone(companyTz()).toISODate()!
const R = '/api/projects/reports/progress'

beforeAll(async () => {
  w = await seedWorld()
  // Metra reads the screens through the API, as the person asking.
  server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  setAuditBaseUrl(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  await setCompanyFlag('project-files', HOME_COMPANY_ID, true, 'test')
  await setCompanyFlag('project-docs', HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  await post(w.superAdmin, '/api/projects', { name: 'Progress site', key: K, members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'MEMBER' }] }).expect(201)
})
afterAll(async () => {
  await setCompanyFlag('project-files', HOME_COMPANY_ID, null, 'test')
  await setCompanyFlag('project-docs', HOME_COMPANY_ID, null, 'test')
  server.close()
  await prisma.$disconnect()
})

describe('the pieces of the chart', () => {
  const at = (s: string) => DateTime.fromISO(s, { zone: 'Asia/Karachi' }).toJSDate()
  it('days for a fortnight, weeks (from Monday) up to four months, then months', () => {
    expect(buckets(at('2026-12-01'), at('2026-12-07T23:59:59'), 'Asia/Karachi')).toMatchObject({ bucket: 'day', points: { length: 7 } })
    const weeks = buckets(at('2026-11-12'), at('2026-12-11T23:59:59'), 'Asia/Karachi')
    expect(weeks.bucket).toBe('week')
    expect(weeks.points.map((p) => p.start.toISODate())).toEqual(['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07'])
    expect(buckets(at('2026-01-01'), at('2026-12-31T23:59:59'), 'Asia/Karachi')).toMatchObject({ bucket: 'month', points: { length: 12 } })
  })
  it('a moment late in the evening falls in the company day, not the UTC one', () => {
    // 23:30 on Sunday 6 Dec in Karachi is 18:30 UTC: still the week of 30 Nov.
    expect(bucketOf(at('2026-12-06T23:30:00'), 'week', 'Asia/Karachi')).toBe('2026-11-30')
    expect(bucketOf(at('2026-12-07T00:30:00'), 'week', 'Asia/Karachi')).toBe('2026-12-07')
    expect(bucketOf(at('2026-12-07T00:30:00'), 'day', 'Asia/Karachi')).toBe('2026-12-07')
  })
})

describe('progress report', () => {
  let blogs = ''
  let pageId = ''

  it('counts what happened: tasks finished, time, and each step a page went through', async () => {
    const board = (await get(w.itadLead, `/api/projects/${K}/board`).expect(200)).body as { columns: { id: string; name: string }[] }
    const done = board.columns.find((c) => c.name === 'Done')!.id
    // The writer finishes one task (on time), leaves another open, and logs 90 minutes.
    const t1 = (await post(w.itadMember, `/api/projects/${K}/tasks`, { title: 'Write the home page', assigneeIds: [w.itadMember.id], dueAt: new Date(Date.now() + 86400000).toISOString() }).expect(201)).body.task
    await post(w.itadMember, `/api/projects/${K}/tasks`, { title: 'Write the about page', assigneeIds: [w.itadMember.id] }).expect(201)
    await request(app).patch(`/api/projects/tasks/${t1.code}/move`).set(...auth(w.itadMember)).send({ columnId: done }).expect(200)
    await prisma.pmTimeEntry.create({ data: { taskId: t1.id, userId: w.itadMember.id, startedAt: new Date(Date.now() - 3600000), endedAt: new Date(), minutes: 90 } })

    // A page in the Blogs section: written, sent, sent back, sent again, approved (twice: once after a change), put live.
    blogs = (await post(w.itadLead, `/api/projects/${K}/files/categories`, { name: 'Blogs' }).expect(201)).body.category.id
    pageId = (await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'How to recycle a laptop', categoryId: blogs }).expect(201)).body.file.id
    const save = async (who: Who, text: string) => {
      const etag = (await get(who, `/api/projects/files/${pageId}/doc`).expect(200)).body.doc.etag
      await request(app).put(`/api/projects/files/${pageId}/doc`).set(...auth(who)).send({ content: para(text), base: etag, force: true }).expect(200)
    }
    const status = (who: Who, s: string) => post(who, `/api/projects/files/${pageId}/status`, { status: s }).expect(200)
    await save(w.itadMember, 'Old laptops hold metals worth keeping. Bring yours to us and we recycle every part of it.')
    await status(w.itadMember, 'IN_REVIEW')
    await status(w.itadLead, 'CHANGES')
    await status(w.itadMember, 'IN_REVIEW')
    await status(w.itadLead, 'APPROVED')
    await save(w.itadMember, 'Old laptops hold metals worth keeping. Bring yours to us and we recycle every part of it for free.')
    await status(w.itadLead, 'APPROVED')
    await status(w.itadLead, 'LIVE')
    // A page brought in from an old file is not "started" by anyone, and one with no steps does not show.
    await post(w.itadLead, `/api/projects/${K}/docs`, { name: 'Old services page', imported: true }).expect(201)

    const r = (await get(w.itadLead, `${R}?project=${K}&from=${today()}&to=${today()}`).expect(200)).body
    expect(r).toMatchObject({ own: false, person: null, from: today(), to: today(), bucket: 'day' })
    expect(r.totals).toMatchObject({ tasksDone: 1, tasksCreated: 2, minutes: 90, docsStarted: 1, docsSent: 1, docsApproved: 1, docsSentBack: 1, docsLive: 1 })
    expect(r.totals.words).toBeGreaterThan(15)
    expect(r.onTimeRate).toBe(100)
    expect(r.prev).toMatchObject({ tasksDone: 0, docsLive: 0, docsApproved: 0, minutes: 0 })
    expect(r.series).toEqual([{ start: today(), label: expect.any(String), tasksDone: 1, docsApproved: 1, docsLive: 1 }])

    const writer = r.byPerson.find((p: { userId: string }) => p.userId === w.itadMember.id)
    expect(writer).toMatchObject({ tasksDone: 1, tasksCreated: 2, open: 1, minutes: 90, docsStarted: 1, docsSent: 1, docsApproved: 1, docsSentBack: 1, docsLive: 1, reviews: 0 })
    // The one who checks pages is credited with the reviews (two approvals and one sent back), not with the page.
    expect(r.byPerson.find((p: { userId: string }) => p.userId === w.itadLead.id)).toMatchObject({ reviews: 3, docsApproved: 0, docsLive: 0, tasksDone: 0 })
    expect(r.byProject).toEqual([expect.objectContaining({ key: K, tasksDone: 1, minutes: 90, docsStarted: 1, docsApproved: 1, docsLive: 1 })])
    expect(r.bySection).toEqual([{ project: K, projectName: 'Progress site', section: 'Blogs', started: 1, approved: 1, live: 1 }])
    expect(r.published).toHaveLength(1)
    expect(r.published[0]).toMatchObject({ fileId: pageId, name: 'How to recycle a laptop', section: 'Blogs', project: { key: K }, writer: { id: w.itadMember.id }, by: { id: w.itadLead.id } })
    // Every number can be opened: the pages begun, sent for approval, sent back and written in are listed with who and when.
    expect(r.started).toEqual([expect.objectContaining({ fileId: pageId, name: 'How to recycle a laptop', section: 'Blogs', gone: false, by: expect.objectContaining({ id: w.itadMember.id }) })])
    expect(r.sent).toHaveLength(r.totals.docsSent)
    expect(r.sent[0]).toMatchObject({ fileId: pageId, name: 'How to recycle a laptop', gone: false, by: { id: w.itadMember.id }, project: { key: K } })
    expect(r.sentBack).toEqual([expect.objectContaining({ fileId: pageId, gone: false, by: expect.objectContaining({ id: w.itadLead.id }), writer: expect.objectContaining({ id: w.itadMember.id }) })])
    expect(r.written).toEqual([expect.objectContaining({ fileId: pageId, name: 'How to recycle a laptop', section: 'Blogs', words: r.totals.words, gone: false, by: [expect.objectContaining({ id: w.itadMember.id })] })])
    expect(r.tasks).toEqual([expect.objectContaining({ code: t1.code, title: 'Write the home page', onTime: true, assignees: [expect.objectContaining({ id: w.itadMember.id })] })])
    expect(r.people.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([w.itadLead.id, w.itadMember.id, w.inventoryMember.id]))
  })

  it('one person, another period, and the period before for comparison', async () => {
    const one = (await get(w.itadLead, `${R}?project=${K}&person=${w.inventoryMember.id}&from=${today()}&to=${today()}`).expect(200)).body
    expect(one.person).toBe(w.inventoryMember.id)
    expect(one.totals).toMatchObject({ tasksDone: 0, docsLive: 0, docsStarted: 0, minutes: 0 })
    expect(one.published).toEqual([])
    // Tomorrow's report has today as "the period before".
    const next = DateTime.now().setZone(companyTz()).plus({ days: 1 }).toISODate()!
    const later = (await get(w.itadLead, `${R}?project=${K}&from=${next}&to=${next}`).expect(200)).body
    expect(later.totals).toMatchObject({ tasksDone: 0, docsLive: 0 })
    expect(later).toMatchObject({ prevFrom: today(), prevTo: today() })
    expect(later.prev).toMatchObject({ tasksDone: 1, docsLive: 1, docsApproved: 1, minutes: 90 })
    await get(w.itadLead, `${R}?from=2026-12-10&to=2026-12-01`).expect(422)
    await get(w.itadLead, `${R}?from=2020-01-01&to=2026-12-01`).expect(422)
  })

  it('a member sees only their own progress; someone in no project sees nothing', async () => {
    const mine = (await get(w.itadMember, `${R}?from=${today()}&to=${today()}&person=${w.itadLead.id}`).expect(200)).body
    expect(mine).toMatchObject({ own: true, person: w.itadMember.id })
    expect(mine.byPerson.map((p: { userId: string }) => p.userId)).toEqual([w.itadMember.id])
    expect(mine.people).toEqual([expect.objectContaining({ id: w.itadMember.id })])
    expect(mine.totals).toMatchObject({ tasksDone: 1, docsLive: 1 })
    const builder = (await get(w.inventoryMember, `${R}?from=${today()}&to=${today()}`).expect(200)).body
    expect(builder.totals).toMatchObject({ tasksDone: 0, docsLive: 0, docsStarted: 0 })
    expect(builder.published).toEqual([])
    const outsider = (await get(w.leadgenLead, `${R}?project=${K}&from=${today()}&to=${today()}`).expect(200)).body
    expect(outsider.totals).toMatchObject({ tasksDone: 0, tasksCreated: 0, docsLive: 0, docsStarted: 0, minutes: 0 })
    expect(outsider.tasks).toEqual([])
    expect(outsider.projects).toEqual([])
    await request(app).get(R).expect(401)
  })

  it('someone who runs another project but is only a member of this one sees their own work in it', async () => {
    await post(w.superAdmin, '/api/projects', { name: 'Side project', key: 'SIDE', members: [{ userId: w.itadMember.id, role: 'ADMIN' }] }).expect(201)
    const mine = (await get(w.itadMember, `${R}?project=${K}&from=${today()}&to=${today()}&person=${w.itadLead.id}`).expect(200)).body
    expect(mine).toMatchObject({ own: true, person: w.itadMember.id })
    expect(mine.projects.map((p: { key: string }) => p.key)).toEqual([K])
    expect(mine.byPerson.map((p: { userId: string }) => p.userId)).toEqual([w.itadMember.id])
    expect(mine.totals).toMatchObject({ tasksDone: 1, docsLive: 1 })
    // In the project they run they see everyone, and a project they are not in stays closed.
    expect((await get(w.itadMember, `${R}?project=SIDE&from=${today()}&to=${today()}`).expect(200)).body.own).toBe(false)
    await prisma.pmProject.deleteMany({ where: { key: 'SIDE' } })
  })

  it('downloads as CSV', async () => {
    const csv = async (type: string) => (await get(w.itadLead, `${R}.csv?type=${type}&project=${K}&from=${today()}&to=${today()}`).expect(200)).text.trim().split(/\r?\n/)
    const people = await csv('people')
    expect(people[0]).toContain('Person,Tasks finished')
    expect(people.some((l) => l.includes('1.5'))).toBe(true)
    expect((await csv('published'))[1]).toContain('How to recycle a laptop')
    expect((await csv('sections'))[1]).toBe('Progress site,Blogs,1,1,1')
    expect((await csv('tasks'))[1]).toContain('Write the home page')
    expect((await csv('projects'))).toHaveLength(2)
  })

  it('Metra reads it: an admin gets everyone, a member their own numbers, and the on time rate is a real percentage', async () => {
    const read = async (who: Who, what: string) => {
      forgetAsker(who.id)
      const me = await prisma.user.findUniqueOrThrow({ where: { id: who.id }, select: { id: true, role: true, name: true } })
      return readData(await askerOf(who.id), me, { what, from: today(), to: today() })
    }
    const lead = await read(w.itadLead, 'projects.progress')
    expect(lead.ok, lead.text).toBe(true)
    expect(lead.text).toContain(`From ${today()} to ${today()}`)
    expect(lead.text).toMatch(/In total: tasks finished 1, tasks made 2, time logged 1 h 30 min, pages started 1, sent for approval 1, approved 1, sent back for changes 1, published 1/)
    expect(lead.text).toContain('tasks finished on time 100%')
    expect(lead.text).toContain('Blogs (Progress site): started 1, approved 1, published 1')
    expect(lead.text).toMatch(/Published \(1\): "How to recycle a laptop"/)
    const mine = await read(w.itadMember, 'projects.progress')
    expect(mine.ok, mine.text).toBe(true)
    expect(mine.text).toContain('their own numbers only')
    expect(mine.text).toContain('published 1')
    // The dashboard of all projects said "10000%" for a rate that is already a percentage.
    const overview = await read(w.itadLead, 'projects.overview')
    expect(overview.ok, overview.text).toBe(true)
    expect(overview.text).toContain('100%')
    expect(overview.text).not.toMatch(/\d{4,}%/)
  })
})
