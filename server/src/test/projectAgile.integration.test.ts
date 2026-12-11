import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { TICKET_READ_TOOLS } from '../lib/mcp'
import { runAsCompany } from '../lib/tenancy'

// Projects that work like Jira: a task's type, story points, parent (subtasks) and sprint.
// A project that does not turn it on keeps the board as it always was.
//
// Roles:  itadLead = project ADMIN  ·  itadMember = MEMBER  ·  inventoryMember = VIEWER  ·  leadgenLead = in no project

let w: SeededWorld
const K = 'AGL'
const PLAIN = 'PLN'
type Who = SeededWorld['itadMember']
const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const patch = (who: Who, url: string, body?: object) => request(app).patch(url).set(...auth(who)).send(body ?? {})
const del = (who: Who, url: string) => request(app).delete(url).set(...auth(who))
const task = async (who: Who, body: object, key = K) => (await post(who, `/api/projects/${key}/tasks`, body).expect(201)).body.task as { id: string; code: string; type: string; points: number | null; parent: { code: string } | null; sprintId: string | null; subtasks: { total: number; done: number } }
type Board = { agile: boolean; columns: { id: string; name: string }[]; tasks: { code: string; sprintId: string | null; type: string }[]; sprints: { id: string; name: string; state: string; counts: { tasks: number; done: number; points: number; pointsDone: number } }[]; backlog: { tasks: number; points: number } | null; project: { agile: boolean } }
const board = async (key = K) => (await get(w.itadLead, `/api/projects/${key}/board`).expect(200)).body as Board

beforeAll(async () => {
  w = await seedWorld()
  await setCompanyFlag('project-agile', HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  const members = [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }]
  await post(w.superAdmin, '/api/projects', { name: 'Agile site', key: K, members }).expect(201)
  await post(w.superAdmin, '/api/projects', { name: 'Plain site', key: PLAIN, members }).expect(201)
})
afterAll(async () => {
  await setCompanyFlag('project-agile', HOME_COMPANY_ID, null, 'test')
  resetFlagCache()
  await prisma.$disconnect()
})

describe('a project that has not turned it on', () => {
  it('keeps its board as it was, and refuses the new fields', async () => {
    const b = await board(PLAIN)
    expect(b.agile).toBe(false)
    expect(b.sprints).toEqual([])
    expect(b.backlog).toBeNull()
    // A plain task still works, and comes out as a TASK with nothing else set.
    const t = await task(w.itadMember, { title: 'Plain work' }, PLAIN)
    expect(t).toMatchObject({ type: 'TASK', points: null, parent: null, sprintId: null, subtasks: { total: 0, done: 0 } })
    await post(w.itadMember, `/api/projects/${PLAIN}/tasks`, { title: 'A story', type: 'STORY' }).expect(422)
    await post(w.itadMember, `/api/projects/${PLAIN}/tasks`, { title: 'Sized', points: 3 }).expect(422)
    await patch(w.itadMember, `/api/projects/tasks/${t.code}`, { points: 5 }).expect(422)
    await get(w.itadLead, `/api/projects/${PLAIN}/sprints`).expect(422)
    await post(w.itadLead, `/api/projects/${PLAIN}/sprints`, {}).expect(422)
  })

  it('only a project admin turns it on, and not when the company switch is off', async () => {
    await patch(w.itadMember, `/api/projects/${K}`, { agile: true }).expect(403)
    await setCompanyFlag('project-agile', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    await patch(w.itadLead, `/api/projects/${K}`, { agile: true }).expect(422)
    await setCompanyFlag('project-agile', HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
    const r = await patch(w.itadLead, `/api/projects/${K}`, { agile: true }).expect(200)
    expect(r.body.project.agile).toBe(true)
    expect((await board()).agile).toBe(true)
  })
})

describe('types, points and subtasks', () => {
  let epic = '', story = '', sub = ''
  let epicId = '', storyId = '', subId = ''

  it('a task carries its type, points, acceptance criteria and parent', async () => {
    const e = await task(w.itadLead, { title: 'New website', type: 'EPIC' })
    epic = e.code; epicId = e.id
    const s = await task(w.itadMember, { title: 'As a visitor I can read the home page', type: 'STORY', points: 5, parentId: e.id, acceptance: 'The page loads in two seconds' })
    story = s.code; storyId = s.id
    expect(s).toMatchObject({ type: 'STORY', points: 5, parent: { code: epic } })
    const st = await task(w.itadMember, { title: 'Write the hero text', parentId: s.id, points: 2 })
    sub = st.code; subId = st.id
    const full = (await get(w.itadMember, `/api/projects/tasks/${story}`).expect(200)).body.task
    expect(full.acceptance).toBe('The page loads in two seconds')
    expect(full.agile).toBe(true)
    expect(full.subtaskList.map((x: { code: string }) => x.code)).toEqual([sub])
    expect(full.subtasks).toEqual({ total: 1, done: 0 })
    // The epic's card counts what is under it.
    const b = await board()
    expect(b.tasks.find((t) => t.code === epic)).toMatchObject({ type: 'EPIC', subtasks: { total: 1, done: 0 } })
  })

  it('finishing a subtask shows on its parent', async () => {
    const done = (await board()).columns.find((c) => c.name === 'Done')!.id
    await patch(w.itadMember, `/api/projects/tasks/${sub}/move`, { columnId: done }).expect(200)
    const full = (await get(w.itadMember, `/api/projects/tasks/${story}`).expect(200)).body.task
    expect(full.subtasks).toEqual({ total: 1, done: 1 })
    expect(full.subtaskList[0].category).toBe('DONE')
  })

  it('refuses a tree that makes no sense', async () => {
    // Itself; a loop; four levels; an epic under something; another project's task.
    await patch(w.itadMember, `/api/projects/tasks/${story}`, { parentId: storyId }).expect(422)
    await patch(w.itadLead, `/api/projects/tasks/${epic}`, { parentId: storyId }).expect(422)
    await post(w.itadMember, `/api/projects/${K}/tasks`, { title: 'Too deep', parentId: subId }).expect(422)
    await post(w.itadMember, `/api/projects/${K}/tasks`, { title: 'Epic under epic', type: 'EPIC', parentId: epicId }).expect(422)
    await patch(w.itadMember, `/api/projects/tasks/${story}`, { type: 'EPIC' }).expect(422)
    const other = await task(w.itadMember, { title: 'Elsewhere' }, PLAIN)
    await post(w.itadMember, `/api/projects/${K}/tasks`, { title: 'Wrong parent', parentId: other.id }).expect(422)
    await post(w.itadMember, `/api/projects/${K}/tasks`, { title: 'Bad type', type: 'CHORE' }).expect(422)
    await post(w.itadMember, `/api/projects/${K}/tasks`, { title: 'Too big', points: 500 }).expect(422)
    // A task that has subtasks cannot become a subtask of a story (that would be four levels).
    const lone = await task(w.itadMember, { title: 'Stands alone' })
    await patch(w.itadMember, `/api/projects/tasks/${story}`, { parentId: lone.id }).expect(200) // epic gone: lone > story > sub is three levels
    await patch(w.itadMember, `/api/projects/tasks/${lone.code}`, { parentId: epicId }).expect(422) // epic > lone > story > sub is four
    await patch(w.itadMember, `/api/projects/tasks/${story}`, { parentId: epicId }).expect(200)
  })

  it('changes are written in the task history, and a viewer cannot make them', async () => {
    await patch(w.inventoryMember, `/api/projects/tasks/${story}`, { points: 8 }).expect(403)
    await patch(w.itadMember, `/api/projects/tasks/${story}`, { points: 8, type: 'BUG', acceptance: 'Fixed on phones too' }).expect(200)
    const acts = await prisma.pmActivity.findMany({ where: { taskId: storyId }, select: { action: true, meta: true } })
    expect(acts.map((a) => a.action)).toEqual(expect.arrayContaining(['points_changed', 'type_changed', 'acceptance_changed', 'parent_changed']))
    expect(acts.find((a) => a.action === 'points_changed')!.meta).toEqual({ from: 5, to: 8 })
    expect(acts.find((a) => a.action === 'type_changed')!.meta).toEqual({ from: 'Story', to: 'Bug' })
  })

  it('deleting a parent leaves what was under it standing on its own', async () => {
    const p = await task(w.itadLead, { title: 'Throwaway parent' })
    const c = await task(w.itadLead, { title: 'Its child', parentId: p.id })
    expect(c.parent?.code).toBe(p.code)
    await del(w.itadLead, `/api/projects/tasks/${p.code}`).expect(204)
    const again = (await get(w.itadLead, `/api/projects/tasks/${c.code}`).expect(200)).body.task
    expect(again.parent).toBeNull()
  })
})

describe('sprints', () => {
  let s1 = '', s2 = ''
  let a = '', b = '', c = ''

  it('a project admin makes a sprint; members and viewers do not', async () => {
    await post(w.itadMember, `/api/projects/${K}/sprints`, {}).expect(403)
    await post(w.leadgenLead, `/api/projects/${K}/sprints`, {}).expect(404)
    const r = await post(w.itadLead, `/api/projects/${K}/sprints`, { goal: 'Home page live' }).expect(201)
    s1 = r.body.sprint.id
    expect(r.body.sprint).toMatchObject({ name: `${K} Sprint 1`, state: 'PLANNED', goal: 'Home page live', counts: { tasks: 0 } })
    s2 = (await post(w.itadLead, `/api/projects/${K}/sprints`, { name: 'Second one', startAt: '2027-01-04', endAt: '2027-01-15' }).expect(201)).body.sprint.id
    await post(w.itadLead, `/api/projects/${K}/sprints`, { name: 'second ONE' }).expect(409)
    await post(w.itadLead, `/api/projects/${K}/sprints`, { name: 'Backwards', startAt: '2027-02-10', endAt: '2027-02-01' }).expect(422)
    await patch(w.itadLead, `/api/projects/sprints/${s2}`, { name: 'Sprint two', goal: '' }).expect(200)
    const list = (await get(w.itadMember, `/api/projects/${K}/sprints`).expect(200)).body
    expect(list.sprints.map((s: { name: string }) => s.name)).toEqual([`${K} Sprint 1`, 'Sprint two'])
    expect(list).toMatchObject({ canManage: false, canPlan: true })
  })

  it('tasks are planned into a sprint, one by one or several at once', async () => {
    a = (await task(w.itadMember, { title: 'Sprint work A', points: 3, sprintId: s1 })).code
    b = (await task(w.itadMember, { title: 'Sprint work B', points: 5 })).code
    c = (await task(w.itadMember, { title: 'Sprint work C', points: 1 })).code
    await patch(w.inventoryMember, `/api/projects/tasks/${b}`, { sprintId: s1 }).expect(403)
    await patch(w.itadMember, `/api/projects/tasks/${b}`, { sprintId: s1 }).expect(200)
    await post(w.inventoryMember, `/api/projects/${K}/sprints/plan`, { codes: [c], sprintId: s1 }).expect(403)
    const r = await post(w.itadMember, `/api/projects/${K}/sprints/plan`, { codes: [c, b.toLowerCase()], sprintId: s1 }).expect(200)
    expect(r.body.moved).toBe(1) // B was already there
    const first = r.body.sprints.find((s: { id: string }) => s.id === s1)
    expect(first.counts).toMatchObject({ tasks: 3, points: 9, done: 0, pointsDone: 0 })
    // A subtask made under a sprint task is planned with it.
    const parent = (await get(w.itadMember, `/api/projects/tasks/${a}`).expect(200)).body.task
    const kid = await task(w.itadMember, { title: 'Part of A', parentId: parent.id })
    expect(kid.sprintId).toBe(s1)
    await post(w.itadMember, `/api/projects/${K}/sprints/plan`, { codes: [kid.code], sprintId: null }).expect(200)
    // A sprint of another project is refused.
    await patch(w.itadLead, `/api/projects/${PLAIN}`, { agile: true }).expect(200)
    const foreign = (await post(w.itadLead, `/api/projects/${PLAIN}/sprints`, {}).expect(201)).body.sprint.id
    await patch(w.itadMember, `/api/projects/tasks/${a}`, { sprintId: foreign }).expect(422)
    await del(w.itadLead, `/api/projects/sprints/${foreign}`).expect(204)
    await patch(w.itadLead, `/api/projects/${PLAIN}`, { agile: false }).expect(200)
  })

  it('one sprint runs at a time; an empty one does not start', async () => {
    await post(w.itadMember, `/api/projects/sprints/${s1}/start`).expect(403)
    await post(w.itadLead, `/api/projects/sprints/${s2}/start`).expect(422) // nothing in it
    const r = await post(w.itadLead, `/api/projects/sprints/${s1}/start`).expect(200)
    expect(r.body.sprint.state).toBe('ACTIVE')
    expect(r.body.sprint.startAt).toBeTruthy()
    expect(new Date(r.body.sprint.endAt).getTime()).toBeGreaterThan(new Date(r.body.sprint.startAt).getTime())
    await post(w.itadMember, `/api/projects/${K}/sprints/plan`, { codes: [c], sprintId: s2 }).expect(200)
    await post(w.itadLead, `/api/projects/sprints/${s2}/start`).expect(409)
    await del(w.itadLead, `/api/projects/sprints/${s1}`).expect(409)
    await patch(w.itadLead, `/api/projects/${K}`, { agile: false }).expect(422) // a sprint is running
    const bd = await board()
    expect(bd.sprints[0]).toMatchObject({ id: s1, state: 'ACTIVE' })
  })

  it('completing a sprint keeps the score and carries over what was not finished', async () => {
    const done = (await board()).columns.find((col) => col.name === 'Done')!.id
    await patch(w.itadMember, `/api/projects/tasks/${a}/move`, { columnId: done }).expect(200)
    await post(w.itadMember, `/api/projects/sprints/${s1}/complete`).expect(403)
    await post(w.itadLead, `/api/projects/sprints/${s1}/complete`, { moveTo: s1 }).expect(422)
    const r = await post(w.itadLead, `/api/projects/sprints/${s1}/complete`, { moveTo: s2 }).expect(200)
    expect(r.body.summary).toEqual({ tasks: 2, done: 1, points: 8, pointsDone: 3, carried: 1, carriedTo: 'Sprint two' })
    expect(r.body.sprint.state).toBe('DONE')
    const bd = await board()
    expect(bd.tasks.find((t) => t.code === b)!.sprintId).toBe(s2)
    expect(bd.tasks.find((t) => t.code === a)!.sprintId).toBe(s1) // finished work stays with its sprint
    // Nothing more goes into a completed sprint, and it is kept as a record.
    await patch(w.itadMember, `/api/projects/tasks/${b}`, { sprintId: s1 }).expect(422)
    await del(w.itadLead, `/api/projects/sprints/${s1}`).expect(409)
    await post(w.itadLead, `/api/projects/sprints/${s1}/complete`).expect(409)
    const hist = await prisma.pmActivity.findFirst({ where: { task: { code: b }, action: 'sprint_changed' }, orderBy: { createdAt: 'desc' } })
    expect(hist!.meta).toMatchObject({ from: `${K} Sprint 1`, to: 'Sprint two', carried: true })
  })

  it('deleting a planned sprint puts its tasks back in the backlog', async () => {
    const before = (await board()).backlog!.tasks
    await del(w.itadMember, `/api/projects/sprints/${s2}`).expect(403)
    await del(w.itadLead, `/api/projects/sprints/${s2}`).expect(204)
    const bd = await board()
    expect(bd.tasks.find((t) => t.code === b)!.sprintId).toBeNull()
    expect(bd.backlog!.tasks).toBe(before + 2) // B and C
    await get(w.itadLead, `/api/projects/sprints/${s2}`).expect(404)
  })

  it('someone who is not in the project never reaches a sprint', async () => {
    const s = (await post(w.itadLead, `/api/projects/${K}/sprints`, { name: 'Private' }).expect(201)).body.sprint.id
    await patch(w.leadgenLead, `/api/projects/sprints/${s}`, { name: 'Mine now' }).expect(404)
    await post(w.leadgenLead, `/api/projects/sprints/${s}/start`).expect(404)
    await del(w.leadgenLead, `/api/projects/sprints/${s}`).expect(404)
  })
})

describe('Metra and the Claude connector', () => {
  const tool = async (who: Who, name: string, args: Record<string, unknown>) => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: who.id }, select: { id: true, role: true, name: true, companyId: true } })
    const t = TICKET_READ_TOOLS.find((x) => x.name === name)!
    const r = (await runAsCompany(u.companyId, () => t.run(u, args))) as { content: { text?: string }[]; isError?: boolean }
    return { text: r.content.map((c) => c.text ?? '').join('\n'), isError: !!r.isError }
  }

  it('a ticket list says each ticket\'s type, points, sprint and parent, and the state of the sprints', async () => {
    const s = (await post(w.itadLead, `/api/projects/${K}/sprints`, { name: 'Launch week', goal: 'Ship it' }).expect(201)).body.sprint.id
    const t = await task(w.itadMember, { title: 'Count me in Metra', type: 'BUG', points: 3, sprintId: s })
    const all = await tool(w.itadMember, 'list_project_tickets', { project: K })
    expect(all.isError).toBe(false)
    expect(all.text).toContain('code | status | priority | due | title | given to, given by | type | story points | sprint | parent')
    const line = all.text.split('\n').find((l) => l.startsWith(`${t.code} |`))!
    expect(line).toMatch(/\| bug \| 3 points \| Launch week \| no parent$/)
    expect(all.text).toMatch(/Launch week \(planned\): 0 of 1 tickets done, 0 of 3 points\. Goal: Ship it/)
    expect(all.text).toMatch(/Backlog \(open, in no sprint\): \d+ tickets, \d+ points\./)
    // Every row has every field, sized or not.
    for (const l of all.text.split('\n').filter((x) => /^AGL-\d+ \|/.test(x))) expect(l.split(' | ')).toHaveLength(10)
    // One sprint, the backlog, and a sprint that is not there.
    const one = await tool(w.itadMember, 'list_project_tickets', { project: K, sprint: 'launch' })
    expect(one.text).toMatch(/^1 ticket in AGL in Launch week/)
    const back = await tool(w.itadMember, 'list_project_tickets', { project: K, sprint: 'backlog' })
    expect(back.text).not.toContain(`${t.code} |`)
    expect((await tool(w.itadMember, 'list_project_tickets', { project: K, sprint: 'current' })).isError).toBe(true) // none is running
    // The full brief of a ticket.
    const brief = await tool(w.itadMember, 'get_ticket', { code: t.code })
    expect(brief.text).toContain('Type: Bug  |  Story points: 3  |  Sprint: Launch week (planned)')
  })

  it('a project that does not use them reads exactly as before', async () => {
    const plain = await tool(w.itadMember, 'list_project_tickets', { project: PLAIN })
    expect(plain.text).toContain('(code | status | priority | due | title | given to, given by):')
    expect(plain.text).not.toMatch(/story points|Sprints of|Backlog/)
    for (const l of plain.text.split('\n').filter((x) => /^PLN-\d+ \|/.test(x))) expect(l.split(' | ')).toHaveLength(6)
    expect((await tool(w.itadMember, 'list_project_tickets', { project: PLAIN, sprint: 'current' })).isError).toBe(true)
    const code = plain.text.split('\n').find((x) => /^PLN-\d+ \|/.test(x))!.split(' | ')[0]
    expect((await tool(w.itadMember, 'get_ticket', { code })).text).not.toMatch(/Story points|Sprint:/)
  })
})

describe('the edges a review found', () => {
  const col = async (name: string) => (await board()).columns.find((c) => c.name === name)!.id
  const sprint = async (body: object = {}) => (await post(w.itadLead, `/api/projects/${K}/sprints`, body).expect(201)).body.sprint as { id: string; name: string; startDay: string | null; endDay: string | null }
  const inDb = (code: string) => prisma.pmTask.findFirstOrThrow({ where: { code }, select: { id: true, sprintId: true, parentId: true, deletedAt: true } })

  it('a finished task reopened after its sprint was completed goes back to the backlog', async () => {
    const past = await prisma.pmSprint.findFirstOrThrow({ where: { project: { key: K }, state: 'DONE' } })
    const t = await prisma.pmTask.findFirstOrThrow({ where: { sprintId: past.id, deletedAt: null, column: { category: 'DONE' } }, select: { code: true } })
    const before = (await board()).backlog!.tasks
    await patch(w.itadMember, `/api/projects/tasks/${t.code}/move`, { columnId: await col('To Do') }).expect(200)
    expect((await inDb(t.code)).sprintId).toBeNull()
    expect((await board()).backlog!.tasks).toBe(before + 1)
    const hist = await prisma.pmActivity.findFirst({ where: { task: { code: t.code }, action: 'sprint_changed' }, orderBy: { createdAt: 'desc' } })
    expect(hist!.meta).toMatchObject({ from: past.name, to: null, reopened: true })
  })

  it('a sprint made with no name gets a free one, also after another was deleted', async () => {
    const one = await sprint(), two = await sprint()
    expect(one.name).not.toBe(two.name)
    await del(w.itadLead, `/api/projects/sprints/${one.id}`).expect(204)
    const three = await sprint()
    expect(three.name).toMatch(new RegExp(`^${K} Sprint \\d+$`))
    expect(three.name).not.toBe(two.name)
    await del(w.itadLead, `/api/projects/sprints/${two.id}`).expect(204)
    await del(w.itadLead, `/api/projects/sprints/${three.id}`).expect(204)
  })

  it("a sprint's dates are days on the company's clock, and renaming it does not move them", async () => {
    const s = await sprint({ name: 'Dated', startAt: '2027-03-01', endAt: '2027-03-12' })
    expect(s).toMatchObject({ startDay: '2027-03-01', endDay: '2027-03-12' })
    const r = await patch(w.itadLead, `/api/projects/sprints/${s.id}`, { name: 'Dated again' }).expect(200)
    expect(r.body.sprint).toMatchObject({ name: 'Dated again', startDay: '2027-03-01', endDay: '2027-03-12' })
    await del(w.itadLead, `/api/projects/sprints/${s.id}`).expect(204)
  })

  it('two sprints started at the same moment: one starts, the other is told to wait', async () => {
    const one = await sprint({ name: 'Race one' }), two = await sprint({ name: 'Race two' })
    await task(w.itadMember, { title: 'In race one', sprintId: one.id })
    await task(w.itadMember, { title: 'In race two', sprintId: two.id })
    const r = await Promise.all([post(w.itadLead, `/api/projects/sprints/${one.id}/start`), post(w.itadLead, `/api/projects/sprints/${two.id}/start`)])
    expect(r.map((x) => x.status).sort()).toEqual([200, 409])
    expect(await prisma.pmSprint.count({ where: { project: { key: K }, state: 'ACTIVE' } })).toBe(1)
  })

  it('the board keeps every task of a sprint that is still open, however long ago it was finished', async () => {
    const running = await prisma.pmSprint.findFirstOrThrow({ where: { project: { key: K }, state: 'ACTIVE' } })
    const done = await col('Done')
    const inSprint = await task(w.itadMember, { title: 'Finished early in a long sprint', points: 2, sprintId: running.id })
    const loose = await task(w.itadMember, { title: 'Finished long ago, never in a sprint' })
    for (const t of [inSprint, loose]) await patch(w.itadMember, `/api/projects/tasks/${t.code}/move`, { columnId: done }).expect(200)
    await prisma.pmTask.updateMany({ where: { code: { in: [inSprint.code, loose.code] } }, data: { completedAt: new Date(Date.now() - 20 * 86400000) } })
    const b = (await get(w.itadLead, `/api/projects/${K}/board`).expect(200)).body as Board & { hiddenDoneCount: number }
    const codes = b.tasks.map((t) => t.code)
    expect(codes).toContain(inSprint.code)
    expect(codes).not.toContain(loose.code)
    expect(b.hiddenDoneCount).toBeGreaterThanOrEqual(1)
    // The sprint's numbers and its list say the same.
    const s = b.sprints.find((x) => x.id === running.id)!
    expect(b.tasks.filter((t) => t.sprintId === running.id)).toHaveLength(s.counts.tasks)
    // The plain board (no sprints) tucks old finished work away as it always did.
    const plain = await task(w.itadMember, { title: 'Old plain work' }, PLAIN)
    const plainDone = (await board(PLAIN)).columns.find((c) => c.name === 'Done')!.id
    await patch(w.itadMember, `/api/projects/tasks/${plain.code}/move`, { columnId: plainDone }).expect(200)
    await prisma.pmTask.update({ where: { id: plain.id }, data: { completedAt: new Date(Date.now() - 20 * 86400000) } })
    expect((await board(PLAIN)).tasks.map((t) => t.code)).not.toContain(plain.code)
  })

  it('completing leaves no unfinished task behind in the sprint, not even one in the bin', async () => {
    const running = await prisma.pmSprint.findFirstOrThrow({ where: { project: { key: K }, state: 'ACTIVE' } })
    const binned = await task(w.itadMember, { title: 'Dropped half way', sprintId: running.id })
    await del(w.itadMember, `/api/projects/tasks/${binned.code}`).expect(204)
    await post(w.itadLead, `/api/projects/sprints/${running.id}/complete`, { moveTo: null }).expect(200)
    expect(await prisma.pmTask.count({ where: { sprintId: running.id, column: { category: { not: 'DONE' } } } })).toBe(0)
    // Planning into it now is refused, one task or several.
    const t = await task(w.itadMember, { title: 'Late arrival' })
    await post(w.itadMember, `/api/projects/${K}/sprints/plan`, { codes: [t.code], sprintId: running.id }).expect(422)
  })

  it('two tasks made each other\'s parent at the same moment: only one change is kept', async () => {
    const x = await task(w.itadMember, { title: 'Loop X' }), y = await task(w.itadMember, { title: 'Loop Y' })
    const r = await Promise.all([patch(w.itadMember, `/api/projects/tasks/${x.code}`, { parentId: y.id }), patch(w.itadMember, `/api/projects/tasks/${y.code}`, { parentId: x.id })])
    expect(r.filter((res) => res.status === 200)).toHaveLength(1)
    const [dx, dy] = [await inDb(x.code), await inDb(y.code)]
    expect(Boolean(dx.parentId) && Boolean(dy.parentId)).toBe(false)
  })

  it('deleting several tasks at once also leaves their subtasks standing on their own', async () => {
    const parent = await task(w.itadLead, { title: 'Bulk parent', type: 'STORY' })
    const kid = await task(w.itadMember, { title: 'Bulk child', parentId: parent.id })
    const r = await post(w.itadLead, `/api/projects/${K}/tasks/bulk`, { taskIds: [parent.id], delete: true }).expect(200)
    expect(r.body.updated).toBe(1)
    expect((await inDb(kid.code)).parentId).toBeNull()
    // It can be made an epic now: nothing deleted counts as its parent.
    await patch(w.itadMember, `/api/projects/tasks/${kid.code}`, { type: 'EPIC' }).expect(200)
  })
})
