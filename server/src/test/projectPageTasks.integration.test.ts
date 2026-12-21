import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { runAsCompany } from '../lib/tenancy'
import { FILES_DIR } from '../lib/pm/files'
import { fillPageTasks } from '../lib/pm/pageTasks'

// Two things about projects:
//  1. A page handed to someone, or sent to someone for approval, is also a task for that person: on the
//     project's board and in their My Tasks. It follows the page (moves, is done, leaves the board).
//  2. A project is deleted for good, with everything in it, by whoever made it or a Super Admin.
//
// Roles in PAGE:  itadLead = project ADMIN · itadMember = MEMBER (the writer) · inventoryLead = MEMBER
//                 inventoryMember = VIEWER · leadgenLead = not a member

let w: SeededWorld
const K = 'PAGE'
type Who = SeededWorld['itadMember']

const V1 = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'We recycle old laptops and phones for free.' }] }] }

const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const notes = (who: Who, type: string) => prisma.notification.findMany({ where: { userId: who.id, type: type as never }, orderBy: { createdAt: 'asc' } })
const newPage = async (name: string) => (await post(w.itadMember, `/api/projects/${K}/docs`, { name, content: V1 }).expect(201)).body.file as { id: string; folderId: string }
const assign = (who: Who, id: string, userId: string | null, note?: string) => post(who, `/api/projects/files/${id}/assign`, { userId, ...(note ? { note } : {}) })
const status = (who: Who, id: string, body: object) => post(who, `/api/projects/files/${id}/status`, body)
interface Mine { code: string; title: string; category: string; page: { id: string; kind: string; role: string } | null }
const mine = async (who: Who) => ((await get(who, '/api/projects/me/tasks').expect(200)).body.tasks as Mine[]).filter((t) => t.code.startsWith(`${K}-`))
const row = (code: string) => prisma.pmTask.findFirstOrThrow({ where: { code }, include: { column: true, assignees: true } })
const tasksOf = (fileId: string, role: string) => prisma.pmTask.findMany({ where: { fileId, fileRole: role }, include: { column: true, assignees: true }, orderBy: { createdAt: 'asc' } })

beforeAll(async () => {
  w = await seedWorld()
  await setCompanyFlag('project-files', HOME_COMPANY_ID, true, 'test')
  await setCompanyFlag('project-docs', HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({
    name: 'Page tasks', key: K,
    members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryLead.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }],
  }).expect(201)
})
afterAll(async () => {
  await setCompanyFlag('project-files', HOME_COMPANY_ID, null, 'test')
  await setCompanyFlag('project-docs', HOME_COMPANY_ID, null, 'test')
  await prisma.$disconnect()
})

describe('a page handed to someone is their task', () => {
  let id = ''
  let code = ''

  it('handed over: a task for them on the board and in My Tasks, and they are told once, with the task named', async () => {
    id = (await newPage('Home page')).id
    const r = await assign(w.itadLead, id, w.inventoryMember.id, 'Please build it from this').expect(200)
    expect(r.body.task).toMatchObject({ made: true })
    expect(r.body.taskLocked).toBe(false)
    code = r.body.task.code
    expect(code.startsWith(`${K}-`)).toBe(true)

    const t = await row(code)
    expect(t).toMatchObject({ title: 'Home page', createdById: w.itadLead.id, fileId: id, fileRole: 'HOLDER', deletedAt: null })
    expect(t.column).toMatchObject({ name: 'To Do', category: 'TODO' })
    expect(t.assignees.map((a) => a.userId)).toEqual([w.inventoryMember.id])
    expect(t.description).toContain('Please build it from this')

    const theirs = await mine(w.inventoryMember)
    expect(theirs).toHaveLength(1)
    expect(theirs[0]).toMatchObject({ code, title: 'Home page', page: { id, kind: 'DOC', role: 'HOLDER' } })
    // On the board, like any task of the project.
    const board = (await get(w.itadMember, `/api/projects/${K}/board`).expect(200)).body
    expect(JSON.stringify(board)).toContain(code)

    const told = (await notes(w.inventoryMember, 'FILE_ASSIGNED')).filter((n) => n.link?.endsWith(id))
    expect(told).toHaveLength(1)
    expect(told[0].body).toContain('Please build it from this')
    expect(told[0].body).toContain(`It is your task ${code}`)
    // One notification, not a second one for the task.
    expect((await notes(w.inventoryMember, 'TASK_ASSIGNED')).filter((n) => n.body?.includes('Home page'))).toHaveLength(0)
  })

  it('the same person picked again: nothing new, nobody told twice', async () => {
    const r = await assign(w.itadLead, id, w.inventoryMember.id).expect(200)
    expect(r.body.task).toMatchObject({ code, made: false })
    expect(await tasksOf(id, 'HOLDER')).toHaveLength(1)
    expect((await notes(w.inventoryMember, 'FILE_ASSIGNED')).filter((n) => n.link?.endsWith(id))).toHaveLength(1)
  })

  it('handed to someone else: the same task moves to them, with the words for them', async () => {
    const r = await assign(w.superAdmin, id, w.inventoryLead.id, 'Now the pictures').expect(200)
    expect(r.body.task).toMatchObject({ code, made: false })
    const moved = await row(code)
    expect(moved.assignees.map((a) => a.userId)).toEqual([w.inventoryLead.id])
    expect(moved.description).toContain('Now the pictures')
    expect(moved.description).not.toContain('Please build it from this')
    expect(moved.description).toContain('super admin handed the document "Home page" over to you.')
    expect(await mine(w.inventoryMember)).toHaveLength(0)
    expect((await mine(w.inventoryLead)).map((t) => t.code)).toEqual([code])
    expect((await notes(w.inventoryLead, 'FILE_ASSIGNED')).filter((n) => n.link?.endsWith(id))).toHaveLength(1)
  })

  it('renamed: the task takes the new name', async () => {
    await request(app).patch(`/api/projects/files/${id}`).set(...auth(w.itadLead)).send({ name: 'Home page 2026' }).expect(200)
    expect((await row(code)).title).toBe('Home page 2026')
  })

  it('to the Trash and back: the task leaves the board and comes back with the page', async () => {
    await request(app).delete(`/api/projects/files/${id}`).set(...auth(w.itadLead)).expect(204)
    expect((await row(code)).deletedAt).not.toBeNull()
    expect(await mine(w.inventoryLead)).toHaveLength(0)
    await get(w.itadLead, `/api/projects/tasks/${code}`).expect(404)
    await post(w.itadLead, `/api/projects/files/trash/${id}/restore`).expect(204)
    expect((await row(code)).deletedAt).toBeNull()
    expect((await mine(w.inventoryLead)).map((t) => t.code)).toEqual([code])
  })

  it('handed to nobody: the task leaves the board', async () => {
    const r = await assign(w.itadLead, id, null).expect(200)
    expect(r.body.task).toBeNull()
    expect((await row(code)).deletedAt).not.toBeNull()
    expect(await mine(w.inventoryLead)).toHaveLength(0)
  })

  it('handed to yourself: your task, and no notification to yourself', async () => {
    const before = (await notes(w.itadLead, 'FILE_ASSIGNED')).length
    const r = await assign(w.itadLead, id, w.itadLead.id).expect(200)
    expect(r.body.task).toMatchObject({ made: true })
    expect(r.body.task.code).not.toBe(code)
    code = r.body.task.code
    expect((await mine(w.itadLead)).map((t) => t.code)).toContain(code)
    expect(await notes(w.itadLead, 'FILE_ASSIGNED')).toHaveLength(before)
  })

  it('the page goes live: the holder\'s task is done by itself', async () => {
    await status(w.itadLead, id, { status: 'APPROVED' }).expect(200)
    expect((await row(code)).column.category).toBe('TODO')
    await status(w.itadLead, id, { status: 'LIVE', liveUrl: 'https://example.com/page' }).expect(200)
    const t = await row(code)
    expect(t.column.category).toBe('DONE')
    expect(t.completedAt).not.toBeNull()
    expect(t.deletedAt).toBeNull()
  })

  it('an archived page takes its task off the board, and makes none when it is handed over', async () => {
    const page = (await newPage('Old offer')).id
    const made = (await assign(w.itadLead, page, w.inventoryLead.id).expect(200)).body.task.code as string
    await status(w.itadLead, page, { status: 'ARCHIVED' }).expect(200)
    expect((await row(made)).deletedAt).not.toBeNull()
    const again = await assign(w.itadLead, page, w.itadMember.id).expect(200)
    expect(again.body.task).toBeNull()
    expect(await tasksOf(page, 'HOLDER')).toHaveLength(1)
  })

  it('inside a locked folder no task is made (the board is open to the whole project), and the reply says so', async () => {
    const made = await newPage('Private plan')
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: true, userIds: [w.itadMember.id, w.inventoryLead.id] }).expect(204)
    const r = await assign(w.itadLead, made.id, w.inventoryLead.id).expect(200)
    expect(r.body.file.assignee.id).toBe(w.inventoryLead.id)
    expect(r.body.task).toBeNull()
    expect(r.body.taskLocked).toBe(true)
    expect(await tasksOf(made.id, 'HOLDER')).toHaveLength(0)
    // They are still told about the page.
    expect((await notes(w.inventoryLead, 'FILE_ASSIGNED')).filter((n) => n.link?.endsWith(made.id))).toHaveLength(1)
    // The lock is opened: the task is made now, in the name of whoever handed the page over, and nobody is told twice.
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: false, userIds: [] }).expect(204)
    const [t] = await tasksOf(made.id, 'HOLDER')
    expect(t).toMatchObject({ title: 'Private plan', createdById: w.itadLead.id, deletedAt: null })
    expect(t.assignees.map((x) => x.userId)).toEqual([w.inventoryLead.id])
    expect((await notes(w.inventoryLead, 'FILE_ASSIGNED')).filter((n) => n.link?.endsWith(made.id))).toHaveLength(1)
    await assign(w.itadLead, made.id, null).expect(200)
  })

  it('a folder locked afterwards takes the tasks of its pages off the board', async () => {
    const made = await newPage('Launch budget')
    await assign(w.itadLead, made.id, w.inventoryLead.id).expect(200)
    expect((await tasksOf(made.id, 'HOLDER')).map((t) => t.deletedAt)).toEqual([null])
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: true, userIds: [w.itadMember.id, w.inventoryLead.id] }).expect(204)
    expect((await tasksOf(made.id, 'HOLDER'))[0].deletedAt).not.toBeNull()
    expect((await mine(w.inventoryLead)).filter((t) => t.title === 'Launch budget')).toHaveLength(0)
    // Unlocked: it is back.
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: false, userIds: [] }).expect(204)
    expect((await tasksOf(made.id, 'HOLDER')).map((t) => t.deletedAt)).toEqual([null])
    expect((await mine(w.inventoryLead)).filter((t) => t.title === 'Launch budget')).toHaveLength(1)
    await assign(w.itadLead, made.id, null).expect(200)
  })

  it('a finished task leaves the board too when its page goes behind a lock, and stays off when the lock is opened', async () => {
    const made = await newPage('Salary review')
    const approve = (await status(w.itadMember, made.id, { status: 'IN_REVIEW', reviewerId: w.inventoryLead.id }).expect(200)).body.task.code as string
    await status(w.itadLead, made.id, { status: 'APPROVED' }).expect(200)
    expect((await row(approve)).column.category).toBe('DONE')
    const held = (await assign(w.itadLead, made.id, w.inventoryLead.id).expect(200)).body.task.code as string
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: true, userIds: [w.itadMember.id, w.inventoryLead.id] }).expect(204)
    expect((await row(approve)).deletedAt).not.toBeNull()
    expect((await row(held)).deletedAt).not.toBeNull()
    await get(w.inventoryMember, `/api/projects/tasks/${approve}`).expect(404)
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: false, userIds: [] }).expect(204)
    expect((await row(held)).deletedAt).toBeNull()
    expect((await row(approve)).deletedAt).not.toBeNull()
    await assign(w.itadLead, made.id, null).expect(200)
  })

  it('out of the Trash into a folder that was locked meanwhile: the task stays off until the lock is opened', async () => {
    const made = await newPage('Board minutes')
    const held = (await assign(w.itadLead, made.id, w.inventoryLead.id).expect(200)).body.task.code as string
    await request(app).delete(`/api/projects/files/${made.id}`).set(...auth(w.itadLead)).expect(204)
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: true, userIds: [w.itadMember.id, w.inventoryLead.id] }).expect(204)
    await post(w.itadLead, `/api/projects/files/trash/${made.id}/restore`).expect(204)
    expect((await row(held)).deletedAt).not.toBeNull()
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: false, userIds: [] }).expect(204)
    expect((await row(held)).deletedAt).toBeNull()
    await assign(w.itadLead, made.id, null).expect(200)
  })

  it('out of the archive: the task is back for whoever the page is handed to', async () => {
    const page = (await newPage('Seasonal offer')).id
    const held = (await assign(w.itadLead, page, w.inventoryLead.id).expect(200)).body.task.code as string
    await status(w.itadLead, page, { status: 'ARCHIVED' }).expect(200)
    expect((await row(held)).deletedAt).not.toBeNull()
    await status(w.itadLead, page, { status: 'DRAFT' }).expect(200)
    expect((await row(held)).deletedAt).toBeNull()
    expect((await tasksOf(page, 'HOLDER'))).toHaveLength(1)
    await assign(w.itadLead, page, null).expect(200)
  })

  it('a page that is live already: the task says to finish it by hand, and a lock put on and opened gives it back', async () => {
    const made = await newPage('Live page')
    const page = made.id
    await status(w.itadLead, page, { status: 'APPROVED' }).expect(200)
    await status(w.itadLead, page, { status: 'LIVE', liveUrl: 'https://example.com/page' }).expect(200)
    const held = (await assign(w.itadLead, page, w.inventoryLead.id).expect(200)).body.task.code as string
    expect((await row(held)).description).toContain('is live already')
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: true, userIds: [w.itadMember.id, w.inventoryLead.id] }).expect(204)
    expect((await row(held)).deletedAt).not.toBeNull()
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: false, userIds: [] }).expect(204)
    expect((await row(held)).deletedAt).toBeNull()
    expect(await tasksOf(page, 'HOLDER')).toHaveLength(1)
    await assign(w.itadLead, page, null).expect(200)
  })

  it('the newest task says how the page stands: an older one that was taken off does not come back once the work was finished', async () => {
    const page = (await newPage('Autumn offer')).id
    const first = (await assign(w.itadLead, page, w.inventoryMember.id).expect(200)).body.task.code as string
    await assign(w.itadLead, page, null).expect(200)
    const second = (await assign(w.itadLead, page, w.inventoryLead.id).expect(200)).body.task.code as string
    expect(second).not.toBe(first)
    await status(w.itadLead, page, { status: 'APPROVED' }).expect(200)
    await status(w.itadLead, page, { status: 'LIVE', liveUrl: 'https://example.com/page' }).expect(200)
    expect((await row(second)).column.category).toBe('DONE')
    await status(w.itadLead, page, { status: 'ARCHIVED' }).expect(200)
    await status(w.itadLead, page, { status: 'DRAFT' }).expect(200)
    expect((await row(first)).deletedAt).not.toBeNull()
    expect((await tasksOf(page, 'HOLDER')).filter((t) => !t.deletedAt && t.column.category !== 'DONE')).toHaveLength(0)
    await assign(w.itadLead, page, null).expect(200)
  })

  it('a task someone deleted by hand does not come back', async () => {
    const page = (await newPage('Winter offer')).id
    const held = (await assign(w.itadLead, page, w.inventoryLead.id).expect(200)).body.task.code as string
    await request(app).delete(`/api/projects/tasks/${held}`).set(...auth(w.itadLead)).expect(204)
    await status(w.itadLead, page, { status: 'ARCHIVED' }).expect(200)
    await status(w.itadLead, page, { status: 'DRAFT' }).expect(200)
    expect((await row(held)).deletedAt).not.toBeNull()
    expect(await tasksOf(page, 'HOLDER')).toHaveLength(1)
    await assign(w.itadLead, page, null).expect(200)
  })

  it('locked, to the Trash, unlocked, back from the Trash: the task is back, under the name the page has now', async () => {
    const made = await newPage('Spring offer')
    const held = (await assign(w.itadLead, made.id, w.inventoryLead.id).expect(200)).body.task.code as string
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: true, userIds: [w.itadMember.id, w.inventoryLead.id] }).expect(204)
    await request(app).patch(`/api/projects/files/${made.id}`).set(...auth(w.itadLead)).send({ name: 'Spring sale' }).expect(200)
    await request(app).delete(`/api/projects/files/${made.id}`).set(...auth(w.itadLead)).expect(204)
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: false, userIds: [] }).expect(204)
    expect((await row(held)).deletedAt).not.toBeNull()
    await post(w.itadLead, `/api/projects/files/trash/${made.id}/restore`).expect(204)
    expect(await row(held)).toMatchObject({ deletedAt: null, title: 'Spring sale' })
    await assign(w.itadLead, made.id, null).expect(200)
  })
})

describe('a page sent to someone for approval is their task', () => {
  let id = ''
  let code = ''

  it('sent to a person: a task "Approve: ..." for them, named in what they are told', async () => {
    id = (await newPage('Pricing page')).id
    const r = await status(w.itadMember, id, { status: 'IN_REVIEW', note: 'Please read the prices', reviewerId: w.inventoryMember.id }).expect(200)
    expect(r.body.task).toMatchObject({ made: true })
    code = r.body.task.code
    const t = await row(code)
    expect(t).toMatchObject({ title: 'Approve: Pricing page', createdById: w.itadMember.id, fileId: id, fileRole: 'REVIEW' })
    expect(t.assignees.map((a) => a.userId)).toEqual([w.inventoryMember.id])
    const theirs = await mine(w.inventoryMember)
    expect(theirs.find((x) => x.code === code)).toMatchObject({ page: { id, role: 'REVIEW' } })
    const asked = (await notes(w.inventoryMember, 'FILE_REVIEW_REQUESTED')).filter((n) => n.link?.endsWith(id))
    expect(asked).toHaveLength(1)
    expect(asked[0].body).toContain(`It is your task ${code}`)
  })

  it('sent to someone else while it waits: the task moves', async () => {
    const r = await status(w.itadMember, id, { status: 'IN_REVIEW', reviewerId: w.itadLead.id }).expect(200)
    expect(r.body.task).toMatchObject({ code, made: false })
    expect((await row(code)).assignees.map((a) => a.userId)).toEqual([w.itadLead.id])
    expect((await mine(w.inventoryMember)).find((x) => x.code === code)).toBeUndefined()
  })

  it('asked for changes: the task is done; sent again: a new one; approved: done', async () => {
    await status(w.itadLead, id, { status: 'CHANGES', note: 'The second price is wrong' }).expect(200)
    expect((await row(code)).column.category).toBe('DONE')
    const again = await status(w.itadMember, id, { status: 'IN_REVIEW', reviewerId: w.inventoryMember.id }).expect(200)
    expect(again.body.task).toMatchObject({ made: true })
    expect(again.body.task.code).not.toBe(code)
    code = again.body.task.code
    await status(w.inventoryMember, id, { status: 'APPROVED' }).expect(200)
    const t = await row(code)
    expect(t.column.category).toBe('DONE')
    expect(t.completedAt).not.toBeNull()
    expect(await tasksOf(id, 'REVIEW')).toHaveLength(2)
  })

  it('taken back from review: the task leaves the board', async () => {
    const page = (await newPage('About page')).id
    const made = (await status(w.itadMember, page, { status: 'IN_REVIEW', reviewerId: w.inventoryMember.id }).expect(200)).body.task.code as string
    await status(w.itadMember, page, { status: 'DRAFT' }).expect(200)
    expect((await row(made)).deletedAt).not.toBeNull()
    expect((await mine(w.inventoryMember)).find((x) => x.code === made)).toBeUndefined()
  })

  it('sent to the project admins (nobody picked): no task', async () => {
    const page = (await newPage('Contact page')).id
    const r = await status(w.itadMember, page, { status: 'IN_REVIEW' }).expect(200)
    expect(r.body.task).toBeNull()
    expect(await tasksOf(page, 'REVIEW')).toHaveLength(0)
  })
})

describe('pages handed over before tasks were made for them', () => {
  it('get their task when the server starts, once, and quietly', async () => {
    const held = (await newPage('Handed long ago')).id
    const waits = (await newPage('Waiting long ago')).id
    const live = (await newPage('Live long ago')).id
    // As the rows stood before this change: handed over or in review, and no task.
    await prisma.pmFile.update({ where: { id: held }, data: { assigneeId: w.inventoryLead.id, assignedById: w.itadLead.id, assignedAt: new Date() } })
    await prisma.pmFile.update({ where: { id: waits }, data: { status: 'IN_REVIEW', reviewerId: w.inventoryMember.id, statusById: w.itadMember.id, statusAt: new Date() } })
    await prisma.pmFile.update({ where: { id: live }, data: { status: 'LIVE', assigneeId: w.inventoryLead.id, assignedById: w.itadLead.id } })
    const toldBefore = await prisma.notification.count({ where: { userId: { in: [w.inventoryLead.id, w.inventoryMember.id] } } })

    expect(await runAsCompany(HOME_COMPANY_ID, () => fillPageTasks())).toBe(2)
    const [h] = await tasksOf(held, 'HOLDER')
    expect(h).toMatchObject({ title: 'Handed long ago', createdById: w.itadLead.id, companyId: HOME_COMPANY_ID })
    expect(h.assignees.map((a) => a.userId)).toEqual([w.inventoryLead.id])
    const [r] = await tasksOf(waits, 'REVIEW')
    expect(r).toMatchObject({ title: 'Approve: Waiting long ago', createdById: w.itadMember.id })
    expect(await tasksOf(live, 'HOLDER')).toHaveLength(0)
    expect(await prisma.notification.count({ where: { userId: { in: [w.inventoryLead.id, w.inventoryMember.id] } } })).toBe(toldBefore)

    // A second start makes nothing, also after the task was finished or taken off the board.
    await prisma.pmTask.update({ where: { id: h.id }, data: { deletedAt: new Date() } })
    expect(await runAsCompany(HOME_COMPANY_ID, () => fillPageTasks())).toBe(0)
    expect(await tasksOf(held, 'HOLDER')).toHaveLength(1)
  })
})

describe('deleting a project for good', () => {
  const D = 'GONE'
  const NAME = 'Old campaign'
  let stored = ''
  let chat = ''
  let share = ''
  let projectId = ''

  it('set up: a project made by a team lead, with a task, a comment, a page, a file and people who were told things', async () => {
    const made = await request(app).post('/api/projects').set(...auth(w.inventoryLead)).send({
      name: NAME, key: D, members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }],
    }).expect(201)
    projectId = made.body.project.id
    const t = await post(w.inventoryLead, `/api/projects/${D}/tasks`, { title: 'Write the brief', assigneeIds: [w.itadMember.id] }).expect(201)
    await post(w.itadMember, `/api/projects/tasks/${t.body.task.code}/comments`, { body: 'On it' }).expect(201)
    const page = (await post(w.itadMember, `/api/projects/${D}/docs`, { name: 'Landing page', content: V1 }).expect(201)).body.file.id as string
    await post(w.inventoryLead, `/api/projects/files/${page}/assign`, { userId: w.itadMember.id }).expect(200)
    const up = await request(app).post(`/api/projects/${D}/files/upload?name=${encodeURIComponent('Brief.pdf')}`).set(...auth(w.itadMember)).set('Content-Type', 'application/pdf').send(Buffer.from('%PDF-1.4 test')).expect(201)
    stored = (await prisma.pmFile.findUniqueOrThrow({ where: { id: up.body.file.id } })).storedName!
    await fs.access(path.join(FILES_DIR, stored))
    expect(await prisma.notification.count({ where: { link: { startsWith: `/app/projects/${D}` } } })).toBeGreaterThan(0)
    // One that leads into the project's chat, and one of a project whose key only begins the same.
    chat = (await prisma.chatConversation.findFirstOrThrow({ where: { projectId } })).id
    await prisma.notification.create({ data: { userId: w.itadMember.id, title: 'Mentioned in the chat', body: '', link: `/app/chat?c=${chat}` } })
    await prisma.notification.create({ data: { userId: w.itadMember.id, title: 'Neighbour', body: '', link: `/app/projects/${D}2?task=${D}2-1` } })
    // And one about a file of it that was shared with someone outside the project.
    share = (await prisma.pmFileShare.create({ data: { projectId, fileId: page, userId: w.leadgenLead.id, sharedById: w.inventoryLead.id } })).id
    await prisma.notification.create({ data: { userId: w.leadgenLead.id, type: 'FILE_SHARED', title: 'Shared with you', body: '', link: `/app/projects/shared?share=${share}`, entityType: 'PmFileShare', entityId: share } })
  })

  it('only whoever made it, or a Super Admin: not a project admin, not a member, not someone outside', async () => {
    const no = await post(w.itadLead, `/api/projects/${D}/delete`, { confirm: NAME }).expect(403)
    expect(no.body.error).toContain('made this project')
    await get(w.itadLead, `/api/projects/${D}/contents`).expect(403)
    await post(w.itadMember, `/api/projects/${D}/delete`, { confirm: NAME }).expect(403)
    await post(w.leadgenLead, `/api/projects/${D}/delete`, { confirm: NAME }).expect(404)
    expect((await get(w.itadLead, `/api/projects/${D}/board`).expect(200)).body.perms.canDelete).toBe(false)
    expect((await get(w.inventoryLead, `/api/projects/${D}/board`).expect(200)).body.perms.canDelete).toBe(true)
    expect((await get(w.superAdmin, `/api/projects/${D}/board`).expect(200)).body.perms.canDelete).toBe(true)
  })

  it('the window is told what is in it, and the name has to be typed', async () => {
    const c = (await get(w.inventoryLead, `/api/projects/${D}/contents`).expect(200)).body.contents
    expect(c).toMatchObject({ tasks: 2, pages: 1, files: 1, members: 3 })
    await post(w.inventoryLead, `/api/projects/${D}/delete`, {}).expect(422)
    const no = await post(w.inventoryLead, `/api/projects/${D}/delete`, { confirm: 'Old' }).expect(422)
    expect(no.body.error).toContain('name')
    expect(await prisma.pmProject.count({ where: { id: projectId } })).toBe(1)
  })

  it('deleted: every row and file of it is gone, the others are told, and it is in the Activity Log', async () => {
    await post(w.inventoryLead, `/api/projects/${D}/delete`, { confirm: ' old campaign ' }).expect(204)
    expect(await prisma.pmProject.count({ where: { id: projectId } })).toBe(0)
    expect(await prisma.pmTask.count({ where: { projectId } })).toBe(0)
    expect(await prisma.pmFile.count({ where: { projectId } })).toBe(0)
    expect(await prisma.pmProjectMember.count({ where: { projectId } })).toBe(0)
    expect(await prisma.chatConversation.count({ where: { projectId } })).toBe(0)
    await expect(fs.access(path.join(FILES_DIR, stored))).rejects.toThrow()
    await get(w.inventoryLead, `/api/projects/${D}/board`).expect(404)
    expect(((await get(w.itadMember, '/api/projects/me/tasks').expect(200)).body.tasks as Mine[]).filter((t) => t.code.startsWith(`${D}-`))).toHaveLength(0)

    // What led into the project is gone from everyone's notifications; the others are told it was deleted.
    expect(await prisma.notification.count({ where: { OR: [{ link: `/app/projects/${D}` }, { link: { startsWith: `/app/projects/${D}?` } }, { link: { startsWith: `/app/projects/${D}/` } }] } })).toBe(0)
    expect(await prisma.notification.count({ where: { link: `/app/chat?c=${chat}` } })).toBe(0)
    expect(await prisma.notification.count({ where: { entityType: 'PmFileShare', entityId: share } })).toBe(0)
    expect(await prisma.notification.count({ where: { link: { startsWith: `/app/projects/${D}2` } } })).toBe(1)
    for (const who of [w.itadLead, w.itadMember]) {
      const told = await notes(who, 'PROJECT_DELETED')
      expect(told).toHaveLength(1)
      expect(told[0].title).toContain(`deleted the project ${NAME}`)
      expect(told[0].link).toBe('/app/projects')
    }
    expect(await notes(w.inventoryLead, 'PROJECT_DELETED')).toHaveLength(0)
    const log = await prisma.auditLog.findFirst({ where: { entityType: 'PmProject', entityId: projectId, action: 'DELETE' } })
    expect(JSON.stringify(log?.before)).toContain(`Deleted the project ${D} ${NAME} for good`)
    // The other project is untouched.
    expect(await prisma.pmTask.count({ where: { project: { key: K } } })).toBeGreaterThan(0)
  })

  it('a Super Admin deletes a project they did not make; its key is free again', async () => {
    await request(app).post('/api/projects').set(...auth(w.inventoryLead)).send({ name: NAME, key: D }).expect(201)
    await post(w.superAdmin, `/api/projects/${D}/delete`, { confirm: NAME }).expect(204)
    await get(w.superAdmin, `/api/projects/${D}/board`).expect(404)
  })
})
