import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app, prisma, auth, seedWorld, type SeededWorld, phonePhoto, wholeBody } from './helpers'
import { runDeadlineTick, isQuietHours } from '../lib/pm/deadlines'
import { resetPresence } from '../lib/pm/presence'

// End-to-end coverage for Projects + Chat: membership visibility, project roles,
// task codes, drag and drop ordering, completion, the deadline watcher
// (recipients, idempotency, quiet hours, re-arming) and chat privacy.
//
// Roles used:  superAdmin (global)  ·  itadLead = project ADMIN  ·  itadMember = MEMBER
//              inventoryMember = VIEWER  ·  leadgenLead = not a member

let w: SeededWorld
let board: { columns: { id: string; name: string; category: string }[] }
const col = (name: string) => board.columns.find((c) => c.name === name)!.id

beforeAll(async () => {
  w = await seedWorld()
  resetPresence()
  process.env.PM_SUPER_ADMIN_OVERDUE_ALERTS = 'true'
})
afterAll(async () => {
  await prisma.$disconnect()
})

describe('projects: creation + visibility', () => {
  it('a regular member cannot create a project', async () => {
    await request(app).post('/api/projects').set(...auth(w.itadMember)).send({ name: 'Nope', key: 'NOPE' }).expect(403)
  })

  it('Super Admin creates RTI with members and roles', async () => {
    const res = await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({
      name: 'RTI',
      key: 'rti',
      members: [
        { userId: w.itadLead.id, role: 'ADMIN' },
        { userId: w.itadMember.id, role: 'MEMBER' },
        { userId: w.inventoryMember.id, role: 'VIEWER' },
      ],
    }).expect(201)
    expect(res.body.project.key).toBe('RTI')
    const b = await request(app).get('/api/projects/RTI/board').set(...auth(w.itadMember)).expect(200)
    board = b.body
    expect(board.columns.map((c) => c.name)).toEqual(['Backlog', 'To Do', 'In Progress', 'In Review', 'Blocked', 'Done'])
  })

  it('rejects a duplicate key', async () => {
    await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({ name: 'RTI 2', key: 'RTI' }).expect(409)
  })

  it('a non member cannot see the project anywhere (404, not 403)', async () => {
    const list = await request(app).get('/api/projects').set(...auth(w.leadgenLead)).expect(200)
    expect(list.body.projects).toHaveLength(0)
    await request(app).get('/api/projects/RTI').set(...auth(w.leadgenLead)).expect(404)
    await request(app).get('/api/projects/RTI/board').set(...auth(w.leadgenLead)).expect(404)
  })

  it('members and the Super Admin see it', async () => {
    const a = await request(app).get('/api/projects').set(...auth(w.itadMember)).expect(200)
    expect(a.body.projects.map((p: { key: string }) => p.key)).toEqual(['RTI'])
    const s = await request(app).get('/api/projects').set(...auth(w.superAdmin)).expect(200)
    expect(s.body.projects).toHaveLength(1)
  })

  it('unauthenticated requests are rejected', async () => {
    await request(app).get('/api/projects').expect(401)
    await request(app).get('/api/chat/conversations').expect(401)
  })
})

describe('tasks: create, permissions, codes', () => {
  let code: string

  it('a member creates RTI-1 assigned to another member and they are notified', async () => {
    const res = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember))
      .send({ title: 'Update case study page', assigneeIds: [w.itadLead.id], priority: 'HIGH', dueAt: new Date(Date.now() + 3 * 86400000).toISOString() })
      .expect(201)
    code = res.body.task.code
    expect(code).toBe('RTI-1')
    expect(res.body.task.assignees.map((a: { id: string }) => a.id)).toEqual([w.itadLead.id])
    const n = await prisma.notification.findMany({ where: { userId: w.itadLead.id, type: 'TASK_ASSIGNED' } })
    expect(n).toHaveLength(1)
    expect(n[0].link).toBe('/app/projects/RTI?task=RTI-1')
  })

  it('cannot assign someone who is not a project member (422)', async () => {
    await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember))
      .send({ title: 'x', assigneeIds: [w.leadgenLead.id] }).expect(422)
  })

  it('a viewer cannot create, edit or move tasks, but can comment', async () => {
    await request(app).post('/api/projects/RTI/tasks').set(...auth(w.inventoryMember)).send({ title: 'x' }).expect(403)
    await request(app).patch(`/api/projects/tasks/${code}`).set(...auth(w.inventoryMember)).send({ title: 'hack' }).expect(403)
    await request(app).patch(`/api/projects/tasks/${code}/move`).set(...auth(w.inventoryMember)).send({ columnId: col('Done') }).expect(403)
    await request(app).post(`/api/projects/tasks/${code}/comments`).set(...auth(w.inventoryMember)).send({ body: 'Looks good' }).expect(201)
  })

  it('a non member gets 404 for the task', async () => {
    await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.leadgenLead)).expect(404)
  })

  it('only the assigner or a project admin can change the due date', async () => {
    // itadLead is the assignee AND project admin → allowed; make a member-only check with a second task.
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadLead))
      .send({ title: 'Lead task', assigneeIds: [w.itadMember.id], dueAt: new Date(Date.now() + 86400000).toISOString() }).expect(201)
    await request(app).patch(`/api/projects/tasks/${t.body.task.code}`).set(...auth(w.itadMember))
      .send({ dueAt: new Date(Date.now() + 9 * 86400000).toISOString() }).expect(403)
    // ...but the assignee may edit other fields
    await request(app).patch(`/api/projects/tasks/${t.body.task.code}`).set(...auth(w.itadMember)).send({ priority: 'URGENT' }).expect(200)
  })

  it('task codes stay unique under concurrent creates', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title: `Parallel ${i}` })),
    )
    const codes = results.map((r) => r.body.task.code)
    expect(results.every((r) => r.status === 201)).toBe(true)
    expect(new Set(codes).size).toBe(8)
  })
})

describe('board: drag and drop', () => {
  let a: string, b: string, c: string

  it('creates three cards in To Do in order', async () => {
    const mk = async (title: string) => (await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title, columnId: col('In Review') }).expect(201)).body.task
    a = (await mk('A')).id
    b = (await mk('B')).id
    c = (await mk('C')).id
  })

  it('moves C between A and B and the order persists', async () => {
    await request(app).patch(`/api/projects/tasks/${c}/move`).set(...auth(w.itadMember))
      .send({ columnId: col('In Review'), beforeTaskId: a, afterTaskId: b }).expect(200)
    const res = await request(app).get('/api/projects/RTI/board').set(...auth(w.itadMember)).expect(200)
    const order = res.body.tasks.filter((t: { columnId: string }) => t.columnId === col('In Review')).map((t: { title: string }) => t.title)
    expect(order).toEqual(['A', 'C', 'B'])
  })

  it('many midpoint moves keep a strict order', async () => {
    for (let i = 0; i < 40; i++) {
      await request(app).patch(`/api/projects/tasks/${c}/move`).set(...auth(w.itadMember)).send({ columnId: col('In Review'), beforeTaskId: a, afterTaskId: b })
      await request(app).patch(`/api/projects/tasks/${b}/move`).set(...auth(w.itadMember)).send({ columnId: col('In Review'), beforeTaskId: a, afterTaskId: c })
    }
    const res = await request(app).get('/api/projects/RTI/board').set(...auth(w.itadMember)).expect(200)
    const cards = res.body.tasks.filter((t: { columnId: string }) => t.columnId === col('In Review'))
    const positions = cards.map((t: { position: number }) => t.position)
    expect(new Set(positions).size).toBe(positions.length)
    expect(cards[0].title).toBe('A')
  })

  it('moving to Done sets completedAt and logs activity; moving back clears it', async () => {
    const done = await request(app).patch(`/api/projects/tasks/${a}/move`).set(...auth(w.itadMember)).send({ columnId: col('Done') }).expect(200)
    expect(done.body.task.completedAt).not.toBeNull()
    const back = await request(app).patch(`/api/projects/tasks/${a}/move`).set(...auth(w.itadMember)).send({ columnId: col('To Do') }).expect(200)
    expect(back.body.task.completedAt).toBeNull()
    const act = await request(app).get(`/api/projects/tasks/${a}/activity`).set(...auth(w.itadMember)).expect(200)
    const actions = act.body.activity.map((x: { action: string }) => x.action)
    expect(actions).toEqual(expect.arrayContaining(['created', 'status_changed', 'completed', 'reopened']))
  })

  it('a status changed without a drop spot (the task, the list) puts the task at the top of its new column', async () => {
    await request(app).patch(`/api/projects/tasks/${c}/move`).set(...auth(w.itadMember)).send({ columnId: col('To Do') }).expect(200)
    await request(app).patch(`/api/projects/tasks/${b}`).set(...auth(w.itadMember)).send({ columnId: col('To Do') }).expect(200)
    const res = await request(app).get('/api/projects/RTI/board').set(...auth(w.itadMember)).expect(200)
    const todo = res.body.tasks.filter((t: { columnId: string }) => t.columnId === col('To Do'))
      .sort((x: { position: number }, y: { position: number }) => x.position - y.position).map((t: { title: string }) => t.title)
    expect(todo.slice(0, 3)).toEqual(['B', 'C', 'A'])
  })

  it('My Tasks says when each task came into its status, so the task moved last is first for everyone', async () => {
    const mk = async (title: string) => (await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title, columnId: col('To Do'), assigneeIds: [w.itadMember.id] }).expect(201)).body.task
    const x = await mk('Moved first'), y = await mk('Moved last'), z = await mk('Never moved')
    await request(app).patch(`/api/projects/tasks/${x.id}/move`).set(...auth(w.itadMember)).send({ columnId: col('In Review') }).expect(200)
    await new Promise((r) => setTimeout(r, 25))
    await request(app).patch(`/api/projects/tasks/${y.id}`).set(...auth(w.itadMember)).send({ columnId: col('In Review') }).expect(200)
    const r = await request(app).get('/api/projects/me/tasks').set(...auth(w.itadMember)).expect(200)
    const at = (id: string) => (r.body.tasks as { id: string; movedAt: string }[]).find((t) => t.id === id)!.movedAt
    expect(Date.parse(at(y.id))).toBeGreaterThan(Date.parse(at(x.id)))
    expect(Date.parse(at(x.id))).toBeGreaterThan(Date.parse(x.createdAt))
    expect(at(z.id)).toBe(z.createdAt)
  })
})

describe('deadline watcher', () => {
  let taskId: string
  let taskCode: string
  // 11:00 in Karachi (UTC+5) → not quiet hours.
  const day = new Date('2030-01-15T06:00:00Z')

  it('flags a newly overdue task and alerts assignee, assigner, project admins and Super Admin exactly once', async () => {
    expect(isQuietHours(day)).toBe(false)
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember))
      .send({ title: 'Overdue me', assigneeIds: [w.itadMember.id], dueAt: new Date(day.getTime() - 10 * 60000).toISOString() }).expect(201)
    taskId = t.body.task.id
    taskCode = t.body.task.code
    await prisma.notification.deleteMany({})

    const r1 = await runDeadlineTick(day)
    expect(r1.newlyOverdue).toBeGreaterThanOrEqual(1)
    const notes = await prisma.notification.findMany({ where: { entityId: taskId, type: 'TASK_OVERDUE' } })
    const who = notes.map((n) => n.userId).sort()
    // assignee + creator are the same person (itadMember) → one alert; plus project admin + Super Admin
    expect(who).toEqual([w.itadMember.id, w.itadLead.id, w.superAdmin.id].sort())
    const emails = await prisma.pmDispatchLog.findMany({ where: { taskId, kind: 'overdue_email' } })
    expect(emails).toHaveLength(3)

    const r2 = await runDeadlineTick(day)
    expect(r2.newlyOverdue).toBe(0)
    expect(r2.overdueEmails).toBe(0)
    expect(await prisma.notification.count({ where: { entityId: taskId, type: 'TASK_OVERDUE' } })).toBe(3)
  })

  it('repeats after 24h, then clears when moved to Done', async () => {
    const later = new Date(day.getTime() + 25 * 3600000)
    const r = await runDeadlineTick(later)
    expect(r.repeats).toBeGreaterThanOrEqual(1)
    expect(await prisma.notification.count({ where: { entityId: taskId, type: 'TASK_OVERDUE' } })).toBe(6)
    await request(app).patch(`/api/projects/tasks/${taskCode}/move`).set(...auth(w.itadMember)).send({ columnId: col('Done') }).expect(200)
    const row = await prisma.pmTask.findUniqueOrThrow({ where: { id: taskId } })
    expect(row.isOverdue).toBe(false)
  })

  it('quiet hours: in-app alert now, email held until morning', async () => {
    const night = new Date('2030-02-01T18:30:00Z') // 23:30 Karachi
    expect(isQuietHours(night)).toBe(true)
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadLead))
      .send({ title: 'Night task', assigneeIds: [w.itadMember.id], dueAt: new Date(night.getTime() - 60000).toISOString() }).expect(201)
    await runDeadlineTick(night)
    expect(await prisma.notification.count({ where: { entityId: t.body.task.id, type: 'TASK_OVERDUE' } })).toBeGreaterThan(0)
    expect(await prisma.pmDispatchLog.count({ where: { taskId: t.body.task.id, kind: 'overdue_email' } })).toBe(0)
    const morning = new Date('2030-02-02T03:30:00Z') // 08:30 Karachi
    await runDeadlineTick(morning)
    expect(await prisma.pmDispatchLog.count({ where: { taskId: t.body.task.id, kind: 'overdue_email' } })).toBeGreaterThan(0)
  })

  it('due soon fires once, and changing the due date re-arms it', async () => {
    const base = new Date('2030-03-10T06:00:00Z')
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadLead))
      .send({ title: 'Soon', assigneeIds: [w.itadMember.id], dueAt: new Date(base.getTime() + 30 * 60000).toISOString() }).expect(201)
    const id = t.body.task.id
    await runDeadlineTick(base)
    await runDeadlineTick(base)
    // only the closest offset (1h) fires, once
    expect(await prisma.notification.count({ where: { entityId: id, type: 'TASK_DUE_SOON' } })).toBe(1)
    await request(app).patch(`/api/projects/tasks/${t.body.task.code}`).set(...auth(w.itadLead))
      .send({ dueAt: new Date(base.getTime() + 40 * 60000).toISOString() }).expect(200)
    await runDeadlineTick(base)
    expect(await prisma.notification.count({ where: { entityId: id, type: 'TASK_DUE_SOON' } })).toBe(2)
  })

  it('Super Admin alerts can be turned off', async () => {
    // The Super Admin created RTI so they are also a project admin; drop that membership
    // so only the global Super Admin fan-out would reach them.
    await request(app).delete(`/api/projects/RTI/members/${w.superAdmin.id}`).set(...auth(w.itadLead)).expect(204)
    process.env.PM_SUPER_ADMIN_OVERDUE_ALERTS = 'false'
    const now = new Date('2030-04-01T06:00:00Z')
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadLead))
      .send({ title: 'No SA', assigneeIds: [w.itadMember.id], dueAt: new Date(now.getTime() - 60000).toISOString() }).expect(201)
    await runDeadlineTick(now)
    const who = (await prisma.notification.findMany({ where: { entityId: t.body.task.id, type: 'TASK_OVERDUE' } })).map((n) => n.userId)
    expect(who).not.toContain(w.superAdmin.id)
    expect(who).toEqual(expect.arrayContaining([w.itadMember.id, w.itadLead.id]))
    process.env.PM_SUPER_ADMIN_OVERDUE_ALERTS = 'true'
  })
})

describe('due date extensions', () => {
  it('assignee requests, assigner approves → due date moves', async () => {
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadLead))
      .send({ title: 'Ext', assigneeIds: [w.itadMember.id], dueAt: new Date(Date.now() + 3600000).toISOString() }).expect(201)
    const newDue = new Date(Date.now() + 5 * 86400000).toISOString()
    await request(app).post(`/api/projects/tasks/${t.body.task.code}/extension-requests`).set(...auth(w.itadLead)).send({ requestedDueAt: newDue, reason: 'Waiting on client' }).expect(403)
    await request(app).post(`/api/projects/tasks/${t.body.task.code}/extension-requests`).set(...auth(w.itadMember)).send({ requestedDueAt: newDue, reason: 'Waiting on client' }).expect(201)
    await request(app).post(`/api/projects/tasks/${t.body.task.code}/extension-requests`).set(...auth(w.itadMember)).send({ requestedDueAt: newDue, reason: 'Again' }).expect(409)
    const detail = await request(app).get(`/api/projects/tasks/${t.body.task.code}`).set(...auth(w.itadLead)).expect(200)
    const reqId = detail.body.task.extensionRequests[0].id
    await request(app).post(`/api/projects/extension-requests/${reqId}/decide`).set(...auth(w.itadMember)).send({ decision: 'approve' }).expect(403)
    await request(app).post(`/api/projects/extension-requests/${reqId}/decide`).set(...auth(w.itadLead)).send({ decision: 'approve' }).expect(200)
    const after = await request(app).get(`/api/projects/tasks/${t.body.task.code}`).set(...auth(w.itadMember)).expect(200)
    expect(after.body.task.dueAt).toBe(newDue)
    expect(await prisma.notification.count({ where: { userId: w.itadMember.id, type: 'EXTENSION_DECIDED' } })).toBe(1)
  })

  it('rejecting keeps the old date', async () => {
    const due = new Date(Date.now() + 3600000).toISOString()
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadLead)).send({ title: 'Ext2', assigneeIds: [w.itadMember.id], dueAt: due }).expect(201)
    await request(app).post(`/api/projects/tasks/${t.body.task.code}/extension-requests`).set(...auth(w.itadMember)).send({ requestedDueAt: new Date(Date.now() + 86400000 * 2).toISOString(), reason: 'More time' }).expect(201)
    const d = await request(app).get(`/api/projects/tasks/${t.body.task.code}`).set(...auth(w.itadLead)).expect(200)
    await request(app).post(`/api/projects/extension-requests/${d.body.task.extensionRequests[0].id}/decide`).set(...auth(w.itadLead)).send({ decision: 'reject', note: 'Needed today' }).expect(200)
    const after = await request(app).get(`/api/projects/tasks/${t.body.task.code}`).set(...auth(w.itadMember)).expect(200)
    expect(after.body.task.dueAt).toBe(due)
  })
})

describe('chat', () => {
  let dmId: string

  it('project channel exists and mirrors membership', async () => {
    const res = await request(app).get('/api/chat/conversations').set(...auth(w.itadMember)).expect(200)
    const ch = res.body.conversations.find((c: { type: string }) => c.type === 'PROJECT')
    expect(ch.title).toBe('RTI')
    await request(app).delete(`/api/projects/RTI/members/${w.inventoryMember.id}`).set(...auth(w.itadLead)).expect(204)
    const viewerList = await request(app).get('/api/chat/conversations').set(...auth(w.inventoryMember)).expect(200)
    expect(viewerList.body.conversations.find((c: { type: string }) => c.type === 'PROJECT')).toBeUndefined()
    await request(app).get(`/api/chat/conversations/${ch.id}/messages`).set(...auth(w.inventoryMember)).expect(404)
  })

  it('cannot remove the last project admin', async () => {
    await request(app).delete(`/api/projects/RTI/members/${w.itadLead.id}`).set(...auth(w.superAdmin)).expect(422)
  })

  it('DMs: unread counts, read state, and admins cannot read other people\'s DMs', async () => {
    const c = await request(app).post('/api/chat/conversations').set(...auth(w.itadMember)).send({ type: 'DIRECT', userId: w.leadgenLead.id }).expect(201)
    dmId = c.body.conversation.id
    const again = await request(app).post('/api/chat/conversations').set(...auth(w.leadgenLead)).send({ type: 'DIRECT', userId: w.itadMember.id }).expect(200)
    expect(again.body.conversation.id).toBe(dmId)
    const sent = await request(app).post(`/api/chat/conversations/${dmId}/messages`).set(...auth(w.itadMember)).send({ body: 'Hi, can you check RTI-1? <script>alert(1)</script>' }).expect(201)
    // stored as plain text; the client renders text, never HTML
    expect(sent.body.message.body).toContain('<script>')
    const u = await request(app).get('/api/chat/unread').set(...auth(w.leadgenLead)).expect(200)
    expect(u.body.total).toBe(1)
    await request(app).get(`/api/chat/conversations/${dmId}/messages`).set(...auth(w.superAdmin)).expect(404)
    await request(app).post(`/api/chat/conversations/${dmId}/read`).set(...auth(w.leadgenLead)).send({ seq: sent.body.message.seq }).expect(200)
    const u2 = await request(app).get('/api/chat/unread').set(...auth(w.leadgenLead)).expect(200)
    expect(u2.body.total).toBe(0)
  })

  it('a task code renders as a card only for people who can see that project', async () => {
    const forOutsider = await request(app).get(`/api/chat/conversations/${dmId}/messages`).set(...auth(w.leadgenLead)).expect(200)
    expect(forOutsider.body.messages[0].task).toBeNull()
    const forMember = await request(app).get(`/api/chat/conversations/${dmId}/messages`).set(...auth(w.itadMember)).expect(200)
    expect(forMember.body.messages[0].task.code).toBe('RTI-1')
  })

  it('only the author can edit or delete a message', async () => {
    const m = await request(app).post(`/api/chat/conversations/${dmId}/messages`).set(...auth(w.leadgenLead)).send({ body: 'typo' }).expect(201)
    await request(app).patch(`/api/chat/messages/${m.body.message.id}`).set(...auth(w.itadMember)).send({ body: 'nope' }).expect(403)
    await request(app).patch(`/api/chat/messages/${m.body.message.id}`).set(...auth(w.leadgenLead)).send({ body: 'fixed' }).expect(200)
    await request(app).delete(`/api/chat/messages/${m.body.message.id}`).set(...auth(w.leadgenLead)).expect(204)
    const list = await request(app).get(`/api/chat/conversations/${dmId}/messages`).set(...auth(w.itadMember)).expect(200)
    const del = list.body.messages.find((x: { id: string }) => x.id === m.body.message.id)
    expect(del.deleted).toBe(true)
    expect(del.body).toBe('')
  })

  it('blocks dangerous file types', async () => {
    await request(app).post(`/api/chat/conversations/${dmId}/files?name=evil.exe`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(Buffer.from('MZ')).expect(415)
    const ok = await request(app).post(`/api/chat/conversations/${dmId}/files?name=notes.txt`).set(...auth(w.itadMember)).set('Content-Type', 'text/plain').send(Buffer.from('hello')).expect(201)
    expect(ok.body.message.file.name).toBe('notes.txt')
    await request(app).get(ok.body.message.file.url.replace(/^\/api/, '/api')).set(...auth(w.superAdmin)).expect(404)
  })

  it('mentions in a group notify the mentioned person', async () => {
    const g = await request(app).post('/api/chat/conversations').set(...auth(w.itadLead)).send({ type: 'GROUP', name: 'Launch', userIds: [w.itadMember.id, w.leadgenLead.id] }).expect(201)
    await request(app).post(`/api/chat/conversations/${g.body.conversation.id}/messages`).set(...auth(w.itadLead)).send({ body: '@itad member please check', mentions: [w.itadMember.id, w.inventoryMember.id] }).expect(201)
    const n = await prisma.notification.findMany({ where: { type: 'MENTION', link: `/app/chat?c=${g.body.conversation.id}` } })
    expect(n.map((x) => x.userId)).toEqual([w.itadMember.id]) // non-members are dropped
  })
})

describe('reports + my tasks', () => {
  it('dashboard is for admins only', async () => {
    await request(app).get('/api/projects/reports/overview').set(...auth(w.itadMember)).expect(403)
    const r = await request(app).get('/api/projects/reports/overview').set(...auth(w.itadLead)).expect(200)
    expect(r.body.byProject[0].key).toBe('RTI')
    expect(Array.isArray(r.body.byMember)).toBe(true)
  })
  it('my tasks + assigned by me', async () => {
    const mine = await request(app).get('/api/projects/me/tasks').set(...auth(w.itadLead)).expect(200)
    expect(mine.body.tasks.some((t: { code: string }) => t.code === 'RTI-1')).toBe(true)
    const created = await request(app).get('/api/projects/me/tasks?scope=created').set(...auth(w.itadMember)).expect(200)
    expect(created.body.tasks.some((t: { code: string }) => t.code === 'RTI-1')).toBe(true)
    const unified = await request(app).get('/api/tasks/mine').set(...auth(w.itadLead)).expect(200)
    expect(unified.body.pending.some((t: { source: string }) => t.source === 'project')).toBe(true)
  })
})

describe('start / end dates, attachments and reviews', () => {
  it('rejects an end date before the start date (create and edit)', async () => {
    const start = new Date(Date.now() + 3 * 86400000).toISOString()
    const end = new Date(Date.now() + 1 * 86400000).toISOString()
    await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title: 'Bad range', startAt: start, dueAt: end }).expect(422)
    const ok = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title: 'Good range', startAt: end, dueAt: start, assigneeIds: [w.itadLead.id] }).expect(201)
    expect(ok.body.task.startAt).toBe(end)
    expect(ok.body.task.createdBy.id).toBe(w.itadMember.id)
    expect(ok.body.task.assignees.map((a: { id: string }) => a.id)).toEqual([w.itadLead.id])
    await request(app).patch(`/api/projects/tasks/${ok.body.task.code}`).set(...auth(w.itadMember)).send({ startAt: new Date(Date.now() + 9 * 86400000).toISOString() }).expect(422)
  })

  it('a PDF can be attached to a task', async () => {
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title: 'With a PDF' }).expect(201)
    await request(app).post(`/api/projects/tasks/${t.body.task.code}/attachments?name=brief.pdf`).set(...auth(w.itadMember)).set('Content-Type', 'application/pdf').send(Buffer.from('%PDF-1.4 test')).expect(201)
    const d = await request(app).get(`/api/projects/tasks/${t.body.task.code}`).set(...auth(w.itadMember)).expect(200)
    expect(d.body.task.attachments[0].originalName).toBe('brief.pdf')
  })

  it('a photo on a task is downloaded exactly as it was uploaded; the page shows a small copy of it', async () => {
    const photo = await phonePhoto()
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title: 'With a photo' }).expect(201)
    const up = await request(app).post(`/api/projects/tasks/${t.body.task.code}/attachments?name=site.jpg`).set(...auth(w.itadMember)).set('Content-Type', 'image/jpeg').send(photo).expect(201)
    const small = await request(app).get(`/api/projects/attachments/${up.body.attachment.id}/download?inline=1&w=480`).set(...auth(w.itadLead)).buffer(true).parse(wholeBody as never).expect(200)
    expect(small.headers['content-type']).toContain('image/webp')
    expect((small.body as Buffer).length).toBeLessThan(photo.length / 5)
    for (const q of ['', '?w=480', '?inline=1']) {
      const saved = await request(app).get(`/api/projects/attachments/${up.body.attachment.id}/download${q}`).set(...auth(w.itadLead)).buffer(true).parse(wholeBody as never).expect(200)
      expect(saved.headers['content-disposition'], q).toMatch(/^(attachment|inline); filename="site\.jpg"/)
      expect(Buffer.compare(saved.body as Buffer, photo), q).toBe(0)
    }
  }, 60_000)

  it('a comment carries files (a pasted screenshot, a PDF): its own, once; a picture opens in the page', async () => {
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title: 'Comment with a screenshot' }).expect(201)
    const code = t.body.task.code
    const up = async (who: typeof w.itadMember, name: string, type: string, bytes: Buffer) =>
      (await request(app).post(`/api/projects/tasks/${code}/attachments?name=${name}`).set(...auth(who)).set('Content-Type', type).send(bytes).expect(201)).body.attachment.id as string
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex')
    const shot = await up(w.itadMember, 'screenshot-20261216.png', 'image/png', png)
    const pdf = await up(w.itadMember, 'notes.pdf', 'application/pdf', Buffer.from('%PDF-1.4 test'))
    const text = await up(w.itadMember, 'notes.txt', 'text/plain', Buffer.from('plain words'))
    const comment = (body: Record<string, unknown>, who = w.itadMember) => request(app).post(`/api/projects/tasks/${code}/comments`).set(...auth(who)).send(body)

    await comment({ body: '   ' }).expect(400)
    await comment({ body: 'Mine now', fileIds: [shot] }, w.itadLead).expect(409) // someone else's file
    await comment({ body: 'Two', fileIds: [shot, 'not-a-file'] }).expect(409)
    const sent = (await comment({ body: '', fileIds: [shot, pdf] }).expect(201)).body.comment
    await comment({ body: 'Again', fileIds: [shot] }).expect(409) // it went out with the first comment

    const d = (await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.itadLead)).expect(200)).body.task
    expect(d.comments.find((c: { id: string }) => c.id === sent.id).body).toBe('')
    const withIt = d.attachments.filter((a: { commentId: string | null }) => a.commentId === sent.id).map((a: { originalName: string }) => a.originalName)
    expect(withIt.sort()).toEqual(['notes.pdf', 'screenshot-20261216.png'])
    expect(d.attachments).toHaveLength(3) // they are files of the task too

    const look = await request(app).get(`/api/projects/attachments/${shot}/download?inline=1`).set(...auth(w.itadLead)).expect(200)
    expect(look.headers['content-type']).toBe('image/png')
    expect(look.headers['content-disposition']).toMatch(/^inline/)
    expect(look.headers['content-security-policy']).toContain("default-src 'none'")
    const saved = await request(app).get(`/api/projects/attachments/${shot}/download`).set(...auth(w.itadLead)).expect(200)
    expect(saved.headers['content-type']).toBe('application/octet-stream')
    expect(saved.headers['content-disposition']).toMatch(/^attachment/)
    const txt = await request(app).get(`/api/projects/attachments/${text}/download?inline=1`).set(...auth(w.itadLead)).expect(200)
    expect(txt.headers['content-type']).toBe('application/octet-stream') // only pictures, videos and PDFs open in the page

    // The words of a comment with files may go; a comment of only words may not become empty.
    await request(app).patch(`/api/projects/comments/${sent.id}`).set(...auth(w.itadMember)).send({ body: 'Here they are' }).expect(200)
    await request(app).patch(`/api/projects/comments/${sent.id}`).set(...auth(w.itadMember)).send({ body: '' }).expect(200)
    const words = (await comment({ body: 'Only words' }).expect(201)).body.comment
    await request(app).patch(`/api/projects/comments/${words.id}`).set(...auth(w.itadMember)).send({ body: ' ' }).expect(400)

    // A comment of only files goes when its last file is taken off the task; one with words stays.
    await request(app).delete(`/api/projects/attachments/${shot}`).set(...auth(w.itadMember)).expect(204)
    let after = (await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.itadMember)).expect(200)).body.task
    expect(after.comments.map((c: { id: string }) => c.id)).toContain(sent.id)
    await request(app).delete(`/api/projects/attachments/${pdf}`).set(...auth(w.itadMember)).expect(204)
    after = (await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.itadMember)).expect(200)).body.task
    expect(after.comments.map((c: { id: string }) => c.id)).toEqual([words.id])
  })

  it('a review shows who reviewed which task, notifies the team and appears in the project list', async () => {
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadLead)).send({ title: 'Review me', assigneeIds: [w.itadMember.id] }).expect(201)
    const code = t.body.task.code
    await request(app).post(`/api/projects/tasks/${code}/reviews`).set(...auth(w.itadLead)).send({ verdict: 'CHANGES_REQUESTED', body: '' }).expect(422)
    const r = await request(app).post(`/api/projects/tasks/${code}/reviews`).set(...auth(w.itadLead)).send({ verdict: 'CHANGES_REQUESTED', rating: 3, body: 'Fix the headline' }).expect(201)
    expect(r.body.review.reviewer.id).toBe(w.itadLead.id)
    // viewers can review too (read + feedback)
    await request(app).post('/api/projects/RTI/members').set(...auth(w.itadLead)).send({ userIds: [w.inventoryMember.id], role: 'VIEWER' })
    await request(app).post(`/api/projects/tasks/${code}/reviews`).set(...auth(w.inventoryMember)).send({ verdict: 'APPROVED', body: 'Looks good' }).expect(201)
    // non members cannot
    await request(app).post(`/api/projects/tasks/${code}/reviews`).set(...auth(w.leadgenLead)).send({ verdict: 'APPROVED', body: 'x' }).expect(404)

    const d = await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.itadMember)).expect(200)
    expect(d.body.task.reviews).toHaveLength(2)
    expect(d.body.task.lastReviewVerdict).toBe('APPROVED')
    expect(d.body.task.counts.reviews).toBe(2)

    const notes = await prisma.notification.findMany({ where: { entityId: d.body.task.id, type: 'TASK_REVIEW' } })
    expect(notes.some((n) => n.userId === w.itadMember.id && n.title.includes('Changes requested'))).toBe(true)
    expect(notes.some((n) => n.userId === w.itadLead.id)).toBe(true) // creator hears about the viewer's review

    const list = await request(app).get('/api/projects/RTI/reviews').set(...auth(w.itadMember)).expect(200)
    expect(list.body.reviews[0].task.code).toBe(code)
    await request(app).get('/api/projects/RTI/reviews').set(...auth(w.leadgenLead)).expect(404)

    // only the reviewer or a project admin can delete
    await request(app).delete(`/api/projects/reviews/${r.body.review.id}`).set(...auth(w.itadMember)).expect(403)
    await request(app).delete(`/api/projects/reviews/${r.body.review.id}`).set(...auth(w.itadLead)).expect(204)
    const after = await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.itadMember)).expect(200)
    expect(after.body.task.reviews).toHaveLength(1)
  })
})

describe('team leads can create projects', () => {
  it('a Team Lead creates a project and becomes its admin', async () => {
    const before = await request(app).get('/api/projects').set(...auth(w.inventoryLead)).expect(200)
    expect(before.body.canCreate).toBe(true)
    const r = await request(app).post('/api/projects').set(...auth(w.inventoryLead)).send({ name: 'Warehouse Ops', key: 'WHO', members: [{ userId: w.inventoryMember.id, role: 'MEMBER' }] }).expect(201)
    expect(r.body.project.key).toBe('WHO')
    const m = await request(app).get('/api/projects/WHO/members').set(...auth(w.inventoryLead)).expect(200)
    const mine = m.body.members.find((x: { id?: string; userId?: string; user?: { id: string } }) => (x.id ?? x.userId ?? x.user?.id) === w.inventoryLead.id)
    expect(mine.role).toBe('ADMIN')
    // the lead can manage their own project, but cannot archive it (Super Admin only)
    await request(app).post('/api/projects/WHO/labels').set(...auth(w.inventoryLead)).send({ name: 'Urgent' }).expect(201)
    await request(app).post('/api/projects/WHO/archive').set(...auth(w.inventoryLead)).expect(403)
    // members still cannot create
    const mem = await request(app).get('/api/projects').set(...auth(w.inventoryMember)).expect(200)
    expect(mem.body.canCreate).toBe(false)
  })
})

describe('@all mentions', () => {
  it('@all in a project channel mentions every member except the sender', async () => {
    const ch = await request(app).get('/api/chat/projects/RTI').set(...auth(w.itadLead)).expect(200)
    const convId = ch.body.conversation.id
    const sent = await request(app).post(`/api/chat/conversations/${convId}/messages`).set(...auth(w.itadLead)).send({ body: '@all standup in 5' }).expect(201)
    const members = (await prisma.chatMember.findMany({ where: { conversationId: convId }, select: { userId: true } })).map((m) => m.userId).filter((id) => id !== w.itadLead.id)
    expect([...sent.body.message.mentions].sort()).toEqual([...members].sort())
    const notes = await prisma.notification.findMany({ where: { type: 'MENTION', body: { contains: 'standup in 5' } } })
    expect(new Set(notes.map((n) => n.userId))).toEqual(new Set(members))
    // "@allison" is not @all
    const other = await request(app).post(`/api/chat/conversations/${convId}/messages`).set(...auth(w.itadLead)).send({ body: 'ping @allison' }).expect(201)
    expect(other.body.message.mentions).toEqual([])
  })

  it('@all in a task comment mentions every project member except the author', async () => {
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadLead)).send({ title: 'All hands' }).expect(201)
    await request(app).post(`/api/projects/tasks/${t.body.task.code}/comments`).set(...auth(w.itadLead)).send({ body: '@all please read' }).expect(201)
    const proj = await prisma.pmProject.findFirstOrThrow({ where: { key: 'RTI' } })
    const members = (await prisma.pmProjectMember.findMany({ where: { projectId: proj.id }, select: { userId: true } })).map((m) => m.userId).filter((id) => id !== w.itadLead.id)
    const notes = await prisma.notification.findMany({ where: { type: 'MENTION', entityId: t.body.task.id } })
    expect(new Set(notes.map((n) => n.userId))).toEqual(new Set(members))
  })
})

describe('deleting tasks: creator only', () => {
  it('the creator can delete their task at any stage; nobody else can (not even admins)', async () => {
    const t = await request(app).post('/api/projects/RTI/tasks').set(...auth(w.itadMember)).send({ title: 'Made by mistake', assigneeIds: [w.itadLead.id] }).expect(201)
    const code = t.body.task.code
    const inProgress = board.columns.find((c) => c.category === 'IN_PROGRESS')!.id
    await request(app).patch(`/api/projects/tasks/${code}/move`).set(...auth(w.itadMember)).send({ columnId: inProgress }).expect(200)
    const asCreator = await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.itadMember)).expect(200)
    expect(asCreator.body.perms.canDelete).toBe(true)
    const asAdmin = await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.itadLead)).expect(200)
    expect(asAdmin.body.perms.canDelete).toBe(false)
    await request(app).delete(`/api/projects/tasks/${code}`).set(...auth(w.itadLead)).expect(403)
    await request(app).delete(`/api/projects/tasks/${code}`).set(...auth(w.superAdmin)).expect(403)
    // bulk delete by an admin skips tasks they didn't create
    const b = await request(app).post('/api/projects/RTI/tasks/bulk').set(...auth(w.itadLead)).send({ taskIds: [t.body.task.id], delete: true }).expect(200)
    expect(b.body.updated).toBe(0)
    expect(b.body.skipped).toBe(1)
    await request(app).delete(`/api/projects/tasks/${code}`).set(...auth(w.itadMember)).expect(204)
    await request(app).get(`/api/projects/tasks/${code}`).set(...auth(w.itadMember)).expect(404)
  })
})

describe('voice / video calls', () => {
  it('start, ring, join, relay signals, leave and end; outsiders cannot see or join', async () => {
    const { resetCalls } = await import('../lib/pm/calls')
    resetCalls()
    const ch = await request(app).get('/api/chat/projects/RTI').set(...auth(w.itadLead)).expect(200)
    const convId = ch.body.conversation.id
    const s = await request(app).post(`/api/chat/conversations/${convId}/calls`).set(...auth(w.itadLead)).send({ video: true }).expect(201)
    const callId = s.body.call.id
    // starting again returns the same running call
    const again = await request(app).post(`/api/chat/conversations/${convId}/calls`).set(...auth(w.itadMember)).send({ video: false }).expect(200)
    expect(again.body.call.id).toBe(callId)
    // starter joins
    const j1 = await request(app).post(`/api/chat/calls/${callId}/join`).set(...auth(w.itadLead)).send({ mic: true, cam: true }).expect(200)
    expect(j1.body.others).toEqual([])
    expect(j1.body.iceServers.length).toBeGreaterThan(0)
    // member sees it ringing
    const act = await request(app).get('/api/chat/calls/active').set(...auth(w.itadMember)).expect(200)
    expect(act.body.calls.find((c: { id: string }) => c.id === callId).ringing).toBe(true)
    // outsider sees nothing and cannot join
    const out = await request(app).get('/api/chat/calls/active').set(...auth(w.leadgenLead)).expect(200)
    expect(out.body.calls).toEqual([])
    await request(app).post(`/api/chat/calls/${callId}/join`).set(...auth(w.leadgenLead)).send({}).expect(404)
    // member joins and is told who is already there
    const j2 = await request(app).post(`/api/chat/calls/${callId}/join`).set(...auth(w.itadMember)).send({ mic: true, cam: false }).expect(200)
    expect(j2.body.others.map((o: { userId: string }) => o.userId)).toEqual([w.itadLead.id])
    // relay an offer
    await request(app).post(`/api/chat/calls/${callId}/signal`).set(...auth(w.itadMember)).send({ to: w.itadLead.id, kind: 'offer', data: { sdp: 'x' } }).expect(200)
    const p1 = await request(app).get(`/api/chat/calls/${callId}/poll`).set(...auth(w.itadLead)).expect(200)
    expect(p1.body.signals).toHaveLength(1)
    expect(p1.body.signals[0]).toMatchObject({ from: w.itadMember.id, kind: 'offer', data: { sdp: 'x' } })
    expect(p1.body.participants).toHaveLength(2)
    // drained
    const p2 = await request(app).get(`/api/chat/calls/${callId}/poll`).set(...auth(w.itadLead)).expect(200)
    expect(p2.body.signals).toHaveLength(0)
    // the chat shows an active call card
    const msgs = await request(app).get(`/api/chat/conversations/${convId}/messages`).set(...auth(w.itadMember)).expect(200)
    const card = msgs.body.messages.find((m: { call: { id: string } | null }) => m.call?.id === callId)
    expect(card.call.active).toBe(true)
    // leaving: the other side gets "bye"; last one out ends the call
    await request(app).post(`/api/chat/calls/${callId}/leave`).set(...auth(w.itadMember)).expect(200)
    const p3 = await request(app).get(`/api/chat/calls/${callId}/poll`).set(...auth(w.itadLead)).expect(200)
    expect(p3.body.signals.map((x: { kind: string }) => x.kind)).toContain('bye')
    await request(app).post(`/api/chat/calls/${callId}/leave`).set(...auth(w.itadLead)).expect(200)
    const ended = await request(app).get(`/api/chat/calls/${callId}/poll`).set(...auth(w.itadLead)).expect(200)
    expect(ended.body.ended).toBe(true)
    const row = await prisma.chatCall.findUniqueOrThrow({ where: { id: callId } })
    expect(row.endedAt).not.toBeNull()
    expect(new Set(row.joinedIds)).toEqual(new Set([w.itadLead.id, w.itadMember.id]))
  })

  it('one-to-one: decline is reported to the caller; an unanswered call leaves a missed-call alert', async () => {
    const { resetCalls } = await import('../lib/pm/calls')
    resetCalls()
    const dm = await request(app).post('/api/chat/conversations').set(...auth(w.itadLead)).send({ type: 'DIRECT', userId: w.itadMember.id })
    const convId = (dm.body.conversation ?? dm.body).id
    // 1) declined
    const a = await request(app).post(`/api/chat/conversations/${convId}/calls`).set(...auth(w.itadLead)).send({ video: false }).expect(201)
    await request(app).post(`/api/chat/calls/${a.body.call.id}/join`).set(...auth(w.itadLead)).send({ mic: true }).expect(200)
    const ring = await request(app).get('/api/chat/calls/active').set(...auth(w.itadMember)).expect(200)
    expect(ring.body.calls[0]).toMatchObject({ id: a.body.call.id, isDirect: true, ringing: true, video: false })
    await request(app).post(`/api/chat/calls/${a.body.call.id}/decline`).set(...auth(w.itadMember)).expect(200)
    const pa = await request(app).get(`/api/chat/calls/${a.body.call.id}/poll`).set(...auth(w.itadLead)).expect(200)
    expect(pa.body.declined).toEqual([w.itadMember.id])
    await request(app).post(`/api/chat/calls/${a.body.call.id}/leave`).set(...auth(w.itadLead)).expect(200)
    const before = await prisma.notification.count({ where: { userId: w.itadMember.id, title: { startsWith: 'Missed' } } })
    expect(before).toBe(0) // declined, so no "missed call" alert
    // 2) never answered
    const b = await request(app).post(`/api/chat/conversations/${convId}/calls`).set(...auth(w.itadLead)).send({ video: true }).expect(201)
    await request(app).post(`/api/chat/calls/${b.body.call.id}/join`).set(...auth(w.itadLead)).send({ mic: true, cam: true }).expect(200)
    await request(app).post(`/api/chat/calls/${b.body.call.id}/leave`).set(...auth(w.itadLead)).expect(200)
    const missed = await prisma.notification.findMany({ where: { userId: w.itadMember.id, title: { startsWith: 'Missed' } } })
    expect(missed).toHaveLength(1)
    expect(missed[0].title).toContain('Missed video call from')
    // the call message refreshes for people already looking at the chat (ended calls come back as "changed")
    const since = new Date(Date.now() - 60_000).toISOString()
    const r = await request(app).get(`/api/chat/conversations/${convId}/messages`).query({ after: 999999999, changedSince: since }).set(...auth(w.itadMember)).expect(200)
    expect(r.body.changed.some((m: { call: { id: string; active: boolean } | null }) => !!m.call && m.call.id === b.body.call.id && !m.call.active)).toBe(true)
  })
})

describe('My Tasks', () => {
  it('lists my tasks with each project\'s columns (for the board and the status menu); done ones for the days asked', async () => {
    const r = await request(app).get('/api/projects/me/tasks').query({ scope: 'assigned', doneDays: 30 }).set(...auth(w.itadLead)).expect(200)
    expect(r.body.doneDays).toBe(30)
    expect(r.body.tasks.length).toBeGreaterThan(0)
    const key = r.body.tasks[0].project.key as string
    const cols = r.body.columns[key] as { id: string; name: string; category: string }[]
    expect(cols.length).toBeGreaterThan(1)
    expect(cols.some((c) => c.id === r.body.tasks[0].columnId)).toBe(true)
    expect((await request(app).get('/api/projects/me/tasks').query({ doneDays: 9999 }).set(...auth(w.itadLead)).expect(200)).body.doneDays).toBe(90)
  })
})

describe('adding people: everyone in a project can, with no more than their own role', () => {
  const add = (who: SeededWorld['superAdmin'], key: string, userIds: string[], role?: string) =>
    request(app).post(`/api/projects/${key}/members`).set(...auth(who)).send(role ? { userIds, role } : { userIds })
  const rolesOf = async (who: SeededWorld['superAdmin'], key: string): Promise<string[]> =>
    (await request(app).get(`/api/projects/${key}/board`).set(...auth(who)).expect(200)).body.perms.addRoles
  const roleIn = async (key: string, userId: string) =>
    (await prisma.pmProjectMember.findFirst({ where: { userId, project: { key } }, select: { role: true, addedById: true } }))

  it('a member adds members and viewers, a viewer adds viewers, and only an admin makes an admin', async () => {
    await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({
      name: 'Open door', key: 'OPEN',
      members: [{ userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }],
    }).expect(201)
    // What the board tells each of them they may give.
    expect(await rolesOf(w.superAdmin, 'OPEN')).toEqual(['ADMIN', 'MEMBER', 'VIEWER'])
    expect(await rolesOf(w.itadMember, 'OPEN')).toEqual(['MEMBER', 'VIEWER'])
    expect(await rolesOf(w.inventoryMember, 'OPEN')).toEqual(['VIEWER'])
    // The list of people to pick from opens for anyone who is in a project, and stays shut for someone in none.
    await request(app).get('/api/projects/users').set(...auth(w.inventoryMember)).expect(200)
    expect(await prisma.pmProjectMember.count({ where: { userId: w.leadgenMember.id } })).toBe(0)
    await request(app).get('/api/projects/users').set(...auth(w.leadgenMember)).expect(403)

    // Someone who is not in the project does not even see it.
    await add(w.leadgenLead, 'OPEN', [w.leadgenMember.id], 'VIEWER').expect(404)

    // A member adds a member (the role when none is named), and that person is told and sees the project.
    const before = await prisma.notification.count({ where: { userId: w.leadgenMember.id, type: 'PROJECT_MEMBER_ADDED' } })
    const adminTold = () => prisma.notification.findMany({ where: { userId: w.superAdmin.id, type: 'PROJECT_MEMBER_ADDED' }, orderBy: { createdAt: 'asc' }, select: { title: true, link: true } })
    const toldBefore = (await adminTold()).length
    // The same person named twice is one person.
    expect((await add(w.itadMember, 'OPEN', [w.leadgenMember.id, w.leadgenMember.id]).expect(201)).body).toEqual({ added: 1 })
    expect(await roleIn('OPEN', w.leadgenMember.id)).toEqual({ role: 'MEMBER', addedById: w.itadMember.id })
    expect(await prisma.notification.count({ where: { userId: w.leadgenMember.id, type: 'PROJECT_MEMBER_ADDED' } })).toBe(before + 1)
    const openBoard = await request(app).get('/api/projects/OPEN/board').set(...auth(w.leadgenMember)).expect(200)
    // It was not a project admin who added them, so the project admin is told, once, with who did it; the
    // addition is in the Activity Log and the members list says who added whom.
    const names = new Map((await prisma.user.findMany({ where: { id: { in: [w.itadMember.id, w.leadgenMember.id] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]))
    const adderName = names.get(w.itadMember.id)!
    const addedName = names.get(w.leadgenMember.id)!
    const told = await adminTold()
    expect(told).toHaveLength(toldBefore + 1)
    expect(told[told.length - 1].title).toBe(`${adderName} added ${addedName} to Open door`)
    expect(told[told.length - 1].link).toBe('/app/projects/OPEN/settings?tab=members')
    // Whoever did the adding is not told about their own doing.
    expect(await prisma.notification.count({ where: { userId: w.itadMember.id, type: 'PROJECT_MEMBER_ADDED', title: { startsWith: `${adderName} added` } } })).toBe(0)
    const logged = await prisma.auditLog.findFirst({ where: { userId: w.itadMember.id, entityType: 'PmProjectMember', action: 'CREATE' }, orderBy: { createdAt: 'desc' } })
    expect((logged?.after as { summary?: string } | null)?.summary).toBe(`Added ${addedName} to project OPEN as member`)
    const byName = (id: string) => openBoard.body.members.find((m: { id: string }) => m.id === id)?.addedBy
    expect(byName(w.leadgenMember.id)).toBe(adderName)
    expect(byName(w.superAdmin.id)).toBeNull()
    // Adding someone who is already in changes nothing, their role included, and tells nobody.
    expect((await add(w.itadMember, 'OPEN', [w.inventoryMember.id], 'MEMBER').expect(201)).body).toEqual({ added: 0 })
    expect((await roleIn('OPEN', w.inventoryMember.id))?.role).toBe('VIEWER')
    expect(await adminTold()).toHaveLength(toldBefore + 1)

    // Nobody hands out more than they have.
    expect((await add(w.itadMember, 'OPEN', [w.leadgenLead.id], 'ADMIN').expect(403)).body.error).toBe('Only a project admin can add someone as a project admin')
    expect((await add(w.inventoryMember, 'OPEN', [w.leadgenLead.id], 'MEMBER').expect(403)).body.error).toBe('A viewer adds people as viewers only')
    expect((await add(w.inventoryMember, 'OPEN', [w.leadgenLead.id]).expect(403)).body.error).toBe('A viewer adds people as viewers only')
    expect(await roleIn('OPEN', w.leadgenLead.id)).toBeNull()
    expect((await add(w.inventoryMember, 'OPEN', [w.leadgenLead.id], 'VIEWER').expect(201)).body).toEqual({ added: 1 })
    expect((await roleIn('OPEN', w.leadgenLead.id))?.role).toBe('VIEWER')
    // A project admin still adds an admin, and the admins are not told about what one of them did.
    const toldNow = (await adminTold()).length
    await add(w.superAdmin, 'OPEN', [w.inventoryLead.id], 'ADMIN').expect(201)
    expect((await roleIn('OPEN', w.inventoryLead.id))?.role).toBe('ADMIN')
    expect(await adminTold()).toHaveLength(toldNow)
  })

  it('changing a role and taking someone out stay with the project admins; an archived project takes people from its admins only', async () => {
    await request(app).patch(`/api/projects/OPEN/members/${w.leadgenLead.id}`).set(...auth(w.itadMember)).send({ role: 'MEMBER' }).expect(403)
    await request(app).patch(`/api/projects/OPEN/members/${w.itadMember.id}`).set(...auth(w.itadMember)).send({ role: 'ADMIN' }).expect(403)
    await request(app).delete(`/api/projects/OPEN/members/${w.leadgenLead.id}`).set(...auth(w.itadMember)).expect(403)
    expect((await roleIn('OPEN', w.leadgenLead.id))?.role).toBe('VIEWER')
    expect((await roleIn('OPEN', w.itadMember.id))?.role).toBe('MEMBER')

    await request(app).delete(`/api/projects/OPEN/members/${w.leadgenLead.id}`).set(...auth(w.inventoryLead)).expect(204)
    await request(app).post('/api/projects/OPEN/archive').set(...auth(w.superAdmin)).send({ archived: true }).expect(200)
    const closed = await request(app).post('/api/projects/OPEN/members').set(...auth(w.itadMember)).send({ userIds: [w.leadgenLead.id], role: 'VIEWER' })
    expect(closed.status).toBe(403)
    expect(closed.body.error).toBe('This project is archived: only a project admin adds people to it')
    expect((await request(app).get('/api/projects/OPEN/board').set(...auth(w.itadMember)).expect(200)).body.perms.addRoles).toEqual([])
    expect(await roleIn('OPEN', w.leadgenLead.id)).toBeNull()
    await add(w.inventoryLead, 'OPEN', [w.leadgenLead.id], 'VIEWER').expect(201)
  })
})
