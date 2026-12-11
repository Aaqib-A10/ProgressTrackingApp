import { describe, it, expect } from 'vitest'
import { stepsFor, stageAfter, stepTo, mayEdit, beforeApproval, type FlowPost, type FlowActor } from '../lib/social/flow'
import { growthOf, gainsOf, totalOf, bucketFor, bucketStart, gainSeries, periodBefore, type StatRow } from '../lib/social/growth'
import { workOf, type WorkEvent } from '../lib/social/work'

// The Social workspace's rules that need no database: who may take which step with a post,
// how much an account grew between two counts, and who did how much from the posts' events.

const post = (over: Partial<FlowPost> = {}): FlowPost => ({ stage: 'DRAFT', designerId: null, reviewerId: null, approvedById: null, changedAfterApproval: false, archived: false, active: true, ...over })
const manager: FlowActor = { id: 'm', role: 'MANAGER' }
const member: FlowActor = { id: 'a', role: 'MEMBER' }
const viewer: FlowActor = { id: 'v', role: 'VIEWER' }

describe('the steps of a social post', () => {
  it('a draft is handed to a designer or sent for approval; whoever runs the project may approve it straight away', () => {
    expect(stepsFor(member, post())).toEqual(['BRIEF', 'SUBMIT'])
    expect(stepsFor(manager, post())).toEqual(['BRIEF', 'SUBMIT', 'APPROVE'])
    expect(stepsFor(viewer, post())).toEqual([])
  })

  it('in design: the creative is said ready only once there is a designer, and the post can be taken back', () => {
    expect(stepsFor(member, post({ stage: 'DESIGN' }))).toEqual(['BRIEF', 'SUBMIT', 'REOPEN'])
    expect(stepsFor(member, post({ stage: 'DESIGN', designerId: 'd' }))).toEqual(['BRIEF', 'READY', 'SUBMIT', 'REOPEN'])
    // Said once for a round: after that the step is not offered again.
    expect(stepsFor(member, post({ stage: 'DESIGN', designerId: 'd', designReady: true }))).toEqual(['BRIEF', 'SUBMIT', 'REOPEN'])
    expect(stepsFor(member, post({ stage: 'CHANGES', designerId: 'd' }))).toEqual(['BRIEF', 'READY', 'SUBMIT', 'REOPEN'])
  })

  it('in review: only the person it was sent to, or whoever runs the project, approves or sends it back', () => {
    const waiting = post({ stage: 'REVIEW', reviewerId: 'r' })
    // Someone else who works in the project: may send it to another person or take it back, never approve.
    expect(stepsFor(member, waiting)).toEqual(['SUBMIT', 'REOPEN'])
    expect(stepsFor({ id: 'r', role: 'MEMBER' }, waiting)).toEqual(['SUBMIT', 'APPROVE', 'CHANGES', 'REOPEN'])
    // A viewer who was asked answers, and does nothing else.
    expect(stepsFor({ id: 'r', role: 'VIEWER' }, waiting)).toEqual(['APPROVE', 'CHANGES'])
    expect(stepsFor(viewer, waiting)).toEqual([])
    expect(stepsFor(manager, waiting)).toEqual(['SUBMIT', 'APPROVE', 'CHANGES', 'REOPEN'])
    // Sent without a person: nobody but whoever runs the project answers.
    expect(stepsFor(member, post({ stage: 'REVIEW' }))).toEqual(['SUBMIT', 'REOPEN'])
  })

  it('approved: scheduled or published by the team; only whoever runs it takes it back', () => {
    expect(stepsFor(member, post({ stage: 'APPROVED', approvedById: 'r' }))).toEqual(['SCHEDULE', 'PUBLISH'])
    expect(stepsFor(manager, post({ stage: 'APPROVED', approvedById: 'r' }))).toEqual(['SCHEDULE', 'PUBLISH', 'REOPEN'])
    expect(stepsFor(member, post({ stage: 'SCHEDULED', approvedById: 'r' }))).toEqual(['SCHEDULE', 'PUBLISH'])
    expect(stepsFor(member, post({ stage: 'PUBLISHED' }))).toEqual([])
    expect(stepsFor(manager, post({ stage: 'PUBLISHED' }))).toEqual(['REOPEN'])
  })

  it('changed after approval: whoever approved it, or whoever runs the project, approves it again', () => {
    const changed = post({ stage: 'SCHEDULED', approvedById: 'r', changedAfterApproval: true })
    expect(stepsFor({ id: 'r', role: 'MEMBER' }, changed)).toEqual(['APPROVE', 'SCHEDULE', 'PUBLISH'])
    expect(stepsFor({ id: 'r', role: 'VIEWER' }, changed)).toEqual(['APPROVE'])
    expect(stepsFor(member, changed)).toEqual(['SCHEDULE', 'PUBLISH'])
    expect(stepsFor(manager, changed)).toEqual(['APPROVE', 'SCHEDULE', 'PUBLISH', 'REOPEN'])
    expect(stepsFor({ id: 'r', role: 'MEMBER' }, { ...changed, changedAfterApproval: false })).toEqual(['SCHEDULE', 'PUBLISH'])
  })

  it('nothing can be done with an archived post, in an archived project, or by someone who is not in it', () => {
    expect(stepsFor(manager, post({ archived: true }))).toEqual([])
    expect(stepsFor(manager, post({ active: false }))).toEqual([])
    expect(stepsFor({ id: 'x', role: null }, post({ stage: 'REVIEW', reviewerId: 'x' }))).toEqual([])
    expect(mayEdit(member, post())).toBe(true)
    expect(mayEdit(viewer, post())).toBe(false)
    expect(mayEdit(manager, post({ archived: true }))).toBe(false)
  })

  it('each step leaves the post in its stage; a card dropped on a column takes the step that leads there', () => {
    expect(stageAfter('BRIEF', { stage: 'DRAFT' })).toBe('DESIGN')
    expect(stageAfter('READY', { stage: 'CHANGES' })).toBe('CHANGES')
    expect(stageAfter('SUBMIT', { stage: 'DESIGN' })).toBe('REVIEW')
    expect(stageAfter('APPROVE', { stage: 'REVIEW' })).toBe('APPROVED')
    // Approving what changed on a scheduled post keeps its time.
    expect(stageAfter('APPROVE', { stage: 'SCHEDULED' })).toBe('SCHEDULED')
    expect(stageAfter('CHANGES', { stage: 'REVIEW' })).toBe('CHANGES')
    expect(stageAfter('PUBLISH', { stage: 'APPROVED' })).toBe('PUBLISHED')
    expect(stageAfter('REOPEN', { stage: 'PUBLISHED' })).toBe('DRAFT')
    expect(stepTo('REVIEW', { stage: 'DRAFT' })).toBe('SUBMIT')
    expect(stepTo('DRAFT', { stage: 'REVIEW' })).toBe('REOPEN')
    expect(stepTo('SCHEDULED', { stage: 'APPROVED' })).toBe('SCHEDULE')
    expect(stepTo('DESIGN', { stage: 'DESIGN' })).toBeNull()
    expect(['DRAFT', 'DESIGN', 'REVIEW', 'CHANGES'].every((s) => beforeApproval(s as FlowPost['stage']))).toBe(true)
    expect(beforeApproval('APPROVED')).toBe(false)
  })
})

describe('the growth of a social account', () => {
  const rows: StatRow[] = [
    { date: '2026-12-09', followers: 1100, reach: 700, engagements: 35 },
    { date: '2026-11-25', followers: 1000 },
    { date: '2026-12-16', followers: 1090 },
    { date: '2026-12-02', followers: 1040, reach: 500, engagements: 50, views: 900, clicks: 12 },
  ]

  it('is the last count of the period minus the last count before it, and says which two counts', () => {
    const g = growthOf(rows, '2026-12-01', '2026-12-10')
    expect(g).toMatchObject({
      net: 100, rate: 0.1, sinceFirst: false, entries: 2,
      start: { date: '2026-11-25', followers: 1000 }, end: { date: '2026-12-09', followers: 1100 }, latest: { date: '2026-12-09', followers: 1100 },
      reach: 1200, engagements: 85, views: 900, clicks: 12,
    })
    expect(g.engagementRate).toBeCloseTo(85 / 1200, 10)
  })

  it('a loss is a negative number', () => {
    const g = growthOf(rows, '2026-12-10', '2026-12-20')
    expect(g.net).toBe(-10)
    expect(g.rate).toBeCloseTo(-10 / 1100, 10)
    expect(g.start).toEqual({ date: '2026-12-09', followers: 1100 })
  })

  it('with no count before the period, it is measured from the first count inside it', () => {
    const g = growthOf(rows, '2026-11-20', '2026-12-05')
    expect(g).toMatchObject({ net: 40, rate: 0.04, sinceFirst: true, start: { date: '2026-11-25', followers: 1000 }, end: { date: '2026-12-02', followers: 1040 } })
  })

  it('says nothing when there are not two counts to compare, and never guesses', () => {
    // One count, inside the period.
    expect(growthOf(rows, '2026-11-20', '2026-11-30')).toMatchObject({ net: null, rate: null, start: null, end: null, entries: 1, latest: { date: '2026-11-25', followers: 1000 } })
    // No count inside the period: the size is the last one known, the growth is unknown.
    expect(growthOf(rows, '2026-12-10', '2026-12-12')).toMatchObject({ net: null, entries: 0, reach: null, latest: { date: '2026-12-09', followers: 1100 } })
    // Never counted.
    expect(growthOf([], '2026-12-01', '2026-12-31')).toMatchObject({ net: null, latest: null, entries: 0, engagementRate: null })
    // Started from nothing: a gain, but no percentage.
    expect(growthOf([{ date: '2026-12-01', followers: 0 }, { date: '2026-12-08', followers: 50 }], '2026-12-02', '2026-12-31')).toMatchObject({ net: 50, rate: null })
  })

  it('several accounts add up, and the total says how many could be compared', () => {
    const a = growthOf(rows, '2026-12-01', '2026-12-10')
    const single = growthOf([{ date: '2026-12-05', followers: 300 }], '2026-12-01', '2026-12-10')
    const never = growthOf([], '2026-12-01', '2026-12-10')
    expect(totalOf([a, single, never])).toMatchObject({ net: 100, startFollowers: 1000, rate: 0.1, followers: 1400, accounts: 3, compared: 1, uncounted: 1, reach: 1200, engagements: 85 })
    expect(totalOf([single, never])).toMatchObject({ net: null, rate: null, followers: 300, compared: 0 })
    expect(totalOf([])).toMatchObject({ net: null, followers: 0, accounts: 0, reach: null })
  })

  it('the chart adds up to the same gain as the number above it', () => {
    expect(gainsOf(rows)).toEqual([{ date: '2026-12-02', gained: 40 }, { date: '2026-12-09', gained: 60 }, { date: '2026-12-16', gained: -10 }])
    const days = gainSeries([rows], '2026-12-01', '2026-12-10')
    expect(days.bucket).toBe('day')
    expect(days.points).toHaveLength(10)
    expect(days.points.find((p) => p.start === '2026-12-02')).toMatchObject({ gained: 40, label: '2 Dec' })
    expect(days.points.reduce((n, p) => n + p.gained, 0)).toBe(growthOf(rows, '2026-12-01', '2026-12-10').net)
    // Four weeks, starting on Mondays; two accounts in the same week add up.
    const weeks = gainSeries([rows, [{ date: '2026-12-01', followers: 10 }, { date: '2026-12-08', followers: 25 }]], '2026-11-23', '2026-12-20')
    expect(weeks.bucket).toBe('week')
    expect(weeks.points.map((p) => [p.start, p.label, p.gained])).toEqual([['2026-11-23', '23 Nov', 0], ['2026-11-30', '30 Nov', 40], ['2026-12-07', '7 Dec', 75], ['2026-12-14', '14 Dec', -10]])
  })

  it('days for two weeks, weeks for four months, months beyond; the period before is as long as this one', () => {
    expect(bucketFor('2026-12-01', '2026-12-14')).toBe('day')
    expect(bucketFor('2026-12-01', '2026-12-15')).toBe('week')
    expect(bucketFor('2026-01-01', '2026-05-04')).toBe('week')
    expect(bucketFor('2026-01-01', '2026-05-05')).toBe('month')
    expect(bucketStart('2026-12-09', 'week')).toBe('2026-12-07')
    expect(bucketStart('2026-12-13', 'week')).toBe('2026-12-07')
    expect(bucketStart('2026-12-09', 'month')).toBe('2026-12-01')
    expect(periodBefore('2026-12-01', '2026-12-07')).toEqual({ from: '2026-11-24', to: '2026-11-30' })
    expect(periodBefore('2026-12-11', '2026-12-11')).toEqual({ from: '2026-12-10', to: '2026-12-10' })
    expect(gainSeries([], '2026-01-01', '2026-12-31').points.map((p) => p.label)).toEqual(['Jan 26', 'Feb 26', 'Mar 26', 'Apr 26', 'May 26', 'Jun 26', 'Jul 26', 'Aug 26', 'Sep 26', 'Oct 26', 'Nov 26', 'Dec 26'])
  })
})

describe('who did how much on the social posts', () => {
  const t0 = Date.parse('2026-12-01T08:00:00Z')
  const at = (hours: number) => new Date(t0 + hours * 3600000)
  const ev = (hours: number, type: string, actorId: string, subjectId: string | null = null, data: WorkEvent['data'] = null, postId = 'p1'): WorkEvent => ({ postId, type, actorId, subjectId, at: at(hours), data })
  // A writes, D designs, R approves: one post, sent back once with the creative to make again.
  const story: WorkEvent[] = [
    ev(0, 'CREATED', 'A'),
    ev(1, 'BRIEFED', 'A', 'D', { dueAt: at(49).toISOString() }),
    ev(25, 'DELIVERED', 'D'),
    ev(26, 'SUBMITTED', 'A', 'R'),
    ev(28, 'CHANGES', 'R', 'A'),
    ev(28, 'BRIEFED', 'R', 'D', { dueAt: null, redo: true }),
    ev(40, 'DELIVERED', 'D'),
    ev(41, 'SUBMITTED', 'A', 'R'),
    ev(45, 'APPROVED', 'R', 'A'),
    ev(46, 'SCHEDULED', 'A'),
    ev(50, 'PUBLISHED', 'A'),
  ]
  const from = new Date('2026-12-01T00:00:00Z')
  const to = new Date('2026-12-08T00:00:00Z')
  const of = (r: ReturnType<typeof workOf>, id: string) => r.people.find((p) => p.userId === id)!

  it('counts each person\'s part, the time a design took and the time an approval took', () => {
    const r = workOf(story, from, to)
    expect(of(r, 'A')).toMatchObject({ created: 1, briefed: 1, submitted: 2, sentBack: 1, approved: 1, published: 1, delivered: 0, reviews: 0 })
    // Two deliveries: 24 h after the brief (due in 48 h: on time), then 12 h after being asked again (no due date).
    expect(of(r, 'D')).toMatchObject({ delivered: 2, sentBack: 1, designHours: 18, dueCount: 1, onTime: 1, onTimeRate: 1, briefed: 0 })
    // Two answers: after 2 h and after 4 h. Asking the designer again is not "a brief given".
    expect(of(r, 'R')).toMatchObject({ reviews: 2, reviewHours: 3, briefed: 0, approved: 0 })
    expect(r.totals).toEqual({ created: 1, briefed: 1, delivered: 2, submitted: 2, reviews: 2, sentBack: 2, approved: 1, published: 1, designHours: 18, reviewHours: 3, onTimeRate: 1 })
  })

  it('counts only what happened in the period, and measures times from what came before it', () => {
    const late = workOf(story, new Date('2026-12-02T12:00:00Z'), to)
    // The first brief, delivery and request are before the period; the answer to the request is inside it.
    expect(of(late, 'A')).toMatchObject({ created: 0, briefed: 0, submitted: 1, sentBack: 1, approved: 1, published: 1 })
    expect(of(late, 'D')).toMatchObject({ delivered: 1, designHours: 12, dueCount: 0, onTimeRate: null })
    expect(of(late, 'R')).toMatchObject({ reviews: 2, reviewHours: 3 })
    expect(workOf(story, new Date('2027-01-01T00:00:00Z'), new Date('2027-01-08T00:00:00Z'))).toMatchObject({ people: [], totals: { created: 0, published: 0, designHours: null, onTimeRate: null } })
  })

  it('a late design is not on time; approving without a request is not a review', () => {
    const r = workOf([
      ev(0, 'BRIEFED', 'A', 'D', { dueAt: at(10).toISOString() }, 'p2'),
      ev(12, 'DELIVERED', 'D', null, null, 'p2'),
      ev(13, 'APPROVED', 'M', 'A', { direct: true }, 'p2'),
      // The words changed after approval and were approved again: the same post, not a second approval.
      ev(14, 'APPROVED', 'M', 'A', { direct: true, again: true }, 'p2'),
      // Delivered by someone other than the designer who was asked: a delivery, with no time to measure.
      ev(1, 'BRIEFED', 'A', 'D', { dueAt: at(5).toISOString() }, 'p3'),
      ev(3, 'DELIVERED', 'A', null, null, 'p3'),
    ], from, to)
    expect(of(r, 'D')).toMatchObject({ delivered: 1, designHours: 12, dueCount: 1, onTime: 0, onTimeRate: 0 })
    expect(r.people.find((p) => p.userId === 'M')).toBeUndefined()
    expect(of(r, 'A')).toMatchObject({ approved: 1, delivered: 1, designHours: null, dueCount: 0, briefed: 2 })
    expect(r.totals).toMatchObject({ reviews: 0, onTimeRate: 0 })
  })

  it('a design made in minutes and an answer given in minutes keep their minutes', () => {
    const r = workOf([
      ev(0, 'BRIEFED', 'A', 'D', null, 'p6'),
      ev(0.025, 'DELIVERED', 'D', null, null, 'p6'), // a minute and a half later
      ev(1, 'SUBMITTED', 'A', 'R', null, 'p6'),
      ev(1 + 3.5 / 60, 'APPROVED', 'R', 'A', null, 'p6'), // three and a half minutes later
    ], from, to)
    expect(of(r, 'D').designHours).toBe(0.025)
    expect(of(r, 'R').reviewHours).toBe(0.058)
    expect(r.totals).toMatchObject({ designHours: 0.025, reviewHours: 0.058 })
  })

  it('a post approved by its own writer, who runs the project, is an approved post, once', () => {
    const r = workOf([
      ev(0, 'CREATED', 'M', null, null, 'p7'),
      ev(1, 'APPROVED', 'M', null, { direct: true }, 'p7'),
      ev(2, 'APPROVED', 'M', null, { direct: true, again: true }, 'p7'),
      // Sending one's own post back is not "work that was sent back".
      ev(3, 'CREATED', 'M', null, null, 'p8'),
      ev(4, 'CHANGES', 'M', null, null, 'p8'),
    ], from, to)
    expect(of(r, 'M')).toMatchObject({ created: 2, approved: 1, reviews: 0, sentBack: 0 })
    expect(r.totals).toMatchObject({ approved: 1, reviews: 0, sentBack: 0 })
  })

  it('a designer who sent the post themselves is counted "sent back" once, not twice', () => {
    const r = workOf([
      ev(0, 'BRIEFED', 'A', 'D', null, 'p4'),
      ev(2, 'DELIVERED', 'D', null, null, 'p4'),
      ev(3, 'SUBMITTED', 'D', 'R', null, 'p4'),
      ev(4, 'CHANGES', 'R', 'D', null, 'p4'),
      ev(4, 'BRIEFED', 'R', 'D', { redo: true }, 'p4'),
    ], from, to)
    expect(of(r, 'D')).toMatchObject({ sentBack: 1, submitted: 1, delivered: 1 })
  })

  it('in a project where the reader sees only their own work, other people\'s rows are left out', () => {
    const own = workOf(story.map((e) => ({ ...e, ownOnly: true })), from, to, 'D')
    expect(own.people.map((p) => p.userId)).toEqual(['D'])
    expect(own.totals).toMatchObject({ created: 0, delivered: 2, sentBack: 1, submitted: 0, reviews: 0, designHours: 18 })
    // Mixed: everyone in one project, own work only in another.
    const mixed = workOf([...story, ev(5, 'CREATED', 'A', null, null, 'p9'), { ...ev(6, 'CREATED', 'Z', null, null, 'q1'), ownOnly: true }, { ...ev(7, 'CREATED', 'D', null, null, 'q2'), ownOnly: true }], from, to, 'D')
    expect(of(mixed, 'A').created).toBe(2)
    expect(of(mixed, 'D').created).toBe(1)
    expect(mixed.people.find((p) => p.userId === 'Z')).toBeUndefined()
  })
})
