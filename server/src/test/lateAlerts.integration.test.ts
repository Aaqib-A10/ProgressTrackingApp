import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { DateTime } from 'luxon'
import { prisma, seedWorld, type SeededWorld } from './helpers'
import { runAttendanceViolationTick } from '../lib/attendanceViolations'

// The "Late sign-in" notifications (8 Dec 2026, from the live alerts of a team on nights):
//  - someone who checked in before a 19:00 start was told "late" at 19:10 every day;
//  - at Monday 00:00 everyone on nights was told "late" for Sunday night, a day off;
//  - the late sign-in that crossed the month's limit arrived as two notifications in the same second.
// December 2026: Fri 4, Sun 6, Mon 7, Tue 8.

const pk = (iso: string) => DateTime.fromISO(iso, { zone: 'Asia/Karachi' }).toJSDate()
const day = (d: string) => new Date(`${d}T00:00:00Z`)

let w: SeededWorld
beforeAll(async () => {
  w = await seedWorld()
  // Only this person is on a shift with working days; nobody else can be late here.
  await prisma.attendanceShift.create({ data: { startTime: '09:00', endTime: '18:00', graceMin: 10, requiredMinutes: 480, workingDays: [], timeZone: null } })
  await prisma.attendanceShift.create({ data: { userId: w.itadMember.id, startTime: '19:00', endTime: '04:00', graceMin: 10, requiredMinutes: 480, workingDays: [1, 2, 3, 4, 5], timeZone: null } })
})
beforeEach(async () => {
  await prisma.notification.deleteMany({})
  await prisma.attendanceViolation.deleteMany({})
  await prisma.attendanceDay.deleteMany({})
})
afterAll(async () => { await prisma.$disconnect() })

const told = (userId: string) => prisma.notification.findMany({ where: { userId }, select: { type: true, title: true, body: true }, orderBy: { createdAt: 'asc' } })

describe('late sign-in notifications, night shift', () => {
  it('nobody is told "late" about someone who checked in before the shift began', async () => {
    await prisma.attendanceDay.create({ data: { userId: w.itadMember.id, date: day('2026-12-07'), checkInAt: pk('2026-12-07T13:52') } })
    expect((await runAttendanceViolationTick(pk('2026-12-07T19:10'))).late).toBe(0)
    expect((await runAttendanceViolationTick(pk('2026-12-08T01:00'))).late).toBe(0)
    expect(await told(w.itadLead.id)).toEqual([])
    expect(await told(w.itadMember.id)).toEqual([])
  })

  it('midnight after a day off is not a late sign-in; the real one is told once', async () => {
    // Monday 00:00 is still Sunday night: a day off.
    expect((await runAttendanceViolationTick(pk('2026-12-07T00:00'))).late).toBe(0)
    expect(await told(w.itadLead.id)).toEqual([])
    // Monday evening, not in by 19:10: told once, however often the job runs.
    expect((await runAttendanceViolationTick(pk('2026-12-07T19:10'))).late).toBe(1)
    expect((await runAttendanceViolationTick(pk('2026-12-07T19:15'))).late).toBe(0)
    expect((await runAttendanceViolationTick(pk('2026-12-08T00:05'))).late).toBe(0) // after midnight, same shift
    expect(await told(w.itadLead.id)).toEqual([{ type: 'GRACE_EXCEEDED', title: 'Late sign-in', body: 'itad member exceeded the 10m sign-in grace today.' }])
    expect(await told(w.itadMember.id)).toHaveLength(1)
  })

  it('the late sign-in that crosses the limit of the month is one notification, not two', async () => {
    for (const d of ['2026-12-01', '2026-12-02', '2026-12-03']) await prisma.attendanceViolation.create({ data: { userId: w.itadMember.id, date: day(d), kind: 'LATE_SIGNIN' } })
    const t = await runAttendanceViolationTick(pk('2026-12-04T19:10'))
    expect(t).toMatchObject({ late: 1, limit: 1 })
    expect(await told(w.itadLead.id)).toEqual([{ type: 'GRACE_LIMIT', title: 'Late sign-in limit exceeded', body: 'itad member exceeded the 10m sign-in grace today: 4 late sign-ins this month (limit 3).' }])
    // The next late sign-in of the month is an ordinary one again.
    await runAttendanceViolationTick(pk('2026-12-07T19:10'))
    expect((await told(w.itadLead.id)).map((n) => n.type)).toEqual(['GRACE_LIMIT', 'GRACE_EXCEEDED'])
  })
})
