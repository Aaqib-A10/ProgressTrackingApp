import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app, auth, prisma, seedWorld, type SeededWorld } from './helpers'

// Attendance lock (Dec 2026, asked for the e-commerce team): a department can name the only people who
// change its people's attendance: times, breaks, leave, work from home, shifts and the requests about them.
// Everybody else, a Super Admin included, only looks. Only a Super Admin chooses the names.

type U = SeededWorld['itadMember']
let w: SeededWorld
let lead2: U
let itadId: string

beforeAll(async () => {
  w = await seedWorld()
  itadId = (await prisma.user.findUniqueOrThrow({ where: { id: w.itadMember.id }, select: { departmentId: true } })).departmentId!
  const u = await prisma.user.create({ data: { name: 'itad lead two', email: 'itad.lead.two@test.local', role: 'TEAM_LEAD', status: 'ACTIVE', isActive: true, passwordHash: 'x', departmentId: itadId } })
  lead2 = { id: u.id, role: u.role }
  for (const p of [w.itadMember, w.leadgenMember]) {
    await prisma.attendanceShift.create({ data: { userId: p.id, startTime: '09:00', endTime: '18:00', graceMin: 10, requiredMinutes: 480, workingDays: [1, 2, 3, 4, 5], timeZone: null } })
  }
})
afterAll(async () => { await prisma.$disconnect() })

const setEditors = (by: U, userIds: string[]) => request(app).put(`/api/company/departments/${itadId}/attendance-editors`).set(...auth(by)).send({ userIds })
const markLeave = (by: U, who: U, date: string) => request(app).put(`/api/attendance/${who.id}/leave/${date}`).set(...auth(by)).send({ type: 'ON_LEAVE' })
const dayBreaks = (by: U, who: U, date: string) => request(app).get(`/api/attendance/${who.id}/${date}/breaks`).set(...auth(by))
const adminLeave = (by: U, who: U, date: string) => request(app).post('/api/admin/leave').set(...auth(by)).send({ userId: who.id, date, type: 'ON_LEAVE' })
const team = (by: U) => request(app).get('/api/attendance/team?range=week').set(...auth(by)).expect(200)

describe('attendance lock', () => {
  it('only a Super Admin names the people, and only team leads or Super Admins', async () => {
    expect((await setEditors(w.itadLead, [w.itadLead.id]).expect(403)).body.error).toMatch(/Super Admin/)
    expect((await setEditors(w.superAdmin, [w.itadMember.id]).expect(400)).body.error).toMatch(/not a Team Lead/)
    const r = await setEditors(w.superAdmin, [w.itadLead.id]).expect(200)
    const itad = r.body.departments.find((d: { id: string }) => d.id === itadId)
    expect(itad.attendanceEditors).toEqual([{ id: w.itadLead.id, name: 'itad lead' }])
  })

  it('the named lead changes attendance; another lead and a Super Admin are refused with who can', async () => {
    const refused = await markLeave(lead2, w.itadMember, '2026-12-14').expect(403)
    expect(refused.body.error).toMatch(/only itad lead can change attendance, breaks and leave/)
    await markLeave(w.superAdmin, w.itadMember, '2026-12-14').expect(403)
    await dayBreaks(lead2, w.itadMember, '2026-12-14').expect(403)
    await adminLeave(lead2, w.itadMember, '2026-12-15').expect(403)
    await request(app).put('/api/attendance/shift').set(...auth(lead2)).send({ startTime: '10:00', endTime: '19:00', graceMin: 10, requiredMinutes: 480, brbAllowanceMin: 15, breakAllowanceMin: 60, workingDays: [1, 2, 3, 4, 5] }).expect(403)

    await markLeave(w.itadLead, w.itadMember, '2026-12-14').expect(200)
    await dayBreaks(w.itadLead, w.itadMember, '2026-12-14').expect(200)
    expect([200, 201]).toContain((await adminLeave(w.itadLead, w.itadMember, '2026-12-15')).status)
    // Another department is not touched.
    await markLeave(w.leadgenLead, w.leadgenMember, '2026-12-14').expect(200)
  })

  it('the team screen says who may only look', async () => {
    const other = (await team(lead2)).body
    expect(other.canEditShift).toBe(false)
    expect(other.rows.find((r: { userId: string }) => r.userId === w.itadMember.id).editLock).toMatch(/only itad lead/)
    const named = (await team(w.itadLead)).body
    expect(named.canEditShift).toBe(true)
    expect(named.rows.find((r: { userId: string }) => r.userId === w.itadMember.id).editLock).toBeNull()
  })

  it('a work-from-home request goes to the named lead only', async () => {
    const r = await request(app).post('/api/attendance/wfh-requests').set(...auth(w.itadMember)).send({ startDate: '2027-01-04', reason: 'Internet at home is fixed now' }).expect(201)
    const id = r.body.request.id
    expect((await request(app).get('/api/attendance/wfh-requests/team?status=PENDING').set(...auth(lead2)).expect(200)).body.requests).toEqual([])
    expect((await request(app).get('/api/attendance/wfh-requests/team?status=PENDING').set(...auth(w.itadLead)).expect(200)).body.requests.map((x: { id: string }) => x.id)).toEqual([id])
    await request(app).post(`/api/attendance/wfh-requests/${id}/decision`).set(...auth(lead2)).send({ approve: true }).expect(403)
    await request(app).post(`/api/attendance/wfh-requests/${id}/decision`).set(...auth(w.itadLead)).send({ approve: true }).expect(200)
  })

  it('the lock never leaves a person with nobody: the only named lead, a lead of another department, a switched-off lead', async () => {
    // The only named person's own attendance: the usual people decide (nobody else is named).
    await markLeave(lead2, w.itadLead, '2026-12-18').expect(200)
    // A named lead from another department sees and changes the people they are named for.
    await setEditors(w.superAdmin, [w.leadgenLead.id]).expect(200)
    const board = (await team(w.leadgenLead)).body
    expect(board.rows.some((r: { userId: string }) => r.userId === w.itadMember.id)).toBe(true)
    await markLeave(w.leadgenLead, w.itadMember, '2026-12-21').expect(200)
    await markLeave(lead2, w.itadMember, '2026-12-21').expect(403)
    // Named lead switched off: the lock no longer holds, so nothing is stuck.
    await prisma.user.update({ where: { id: w.leadgenLead.id }, data: { isActive: false } })
    await markLeave(lead2, w.itadMember, '2026-12-22').expect(200)
    expect((await team(lead2)).body.canEditShift).toBe(true)
    await prisma.user.update({ where: { id: w.leadgenLead.id }, data: { isActive: true } })
  })

  it('lifting the lock gives the leads and Super Admins back their say', async () => {
    await setEditors(w.superAdmin, []).expect(200)
    await markLeave(lead2, w.itadMember, '2026-12-16').expect(200)
    await markLeave(w.superAdmin, w.itadMember, '2026-12-17').expect(200)
    expect((await team(lead2)).body.canEditShift).toBe(true)
  })
})
