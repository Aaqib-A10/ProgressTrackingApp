import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { FILES_DIR, purgeOldTrash } from '../lib/pm/files'
import { storageBytes } from '../lib/plans'

// The Files tab of a project: who sees and changes what, uploads, links, search, the Trash
// (a deleted folder takes its contents, putting it back brings them back), the nightly emptying
// and the switch.
//
// Roles:  itadLead = project ADMIN  ·  itadMember = MEMBER  ·  inventoryMember = VIEWER  ·  leadgenLead = not a member

let w: SeededWorld
const K = 'DOCS'
const pdf = Buffer.from('%PDF-1.4 case study')

function upload(who: SeededWorld['itadMember'], name: string, folder?: string, body: Buffer = pdf) {
  return request(app).post(`/api/projects/${K}/files/upload?name=${encodeURIComponent(name)}${folder ? `&folder=${folder}` : ''}`).set(...auth(who)).set('Content-Type', 'application/pdf').send(body)
}

beforeAll(async () => {
  w = await seedWorld()
  await setCompanyFlag('project-files', HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({
    name: 'Website docs', key: K,
    members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }],
  }).expect(201)
})
afterAll(async () => {
  await setCompanyFlag('project-files', HOME_COMPANY_ID, null, 'test')
  await prisma.$disconnect()
})

describe('project files', () => {
  let folderId = ''
  let fileId = ''

  it('a member makes folders; names are unique in a folder; viewers and outsiders cannot', async () => {
    const r = await request(app).post(`/api/projects/${K}/files/folders`).set(...auth(w.itadMember)).send({ name: 'Case studies' }).expect(201)
    folderId = r.body.folder.id
    await request(app).post(`/api/projects/${K}/files/folders`).set(...auth(w.itadMember)).send({ name: 'case STUDIES' }).expect(409)
    await request(app).post(`/api/projects/${K}/files/folders`).set(...auth(w.inventoryMember)).send({ name: 'Mine' }).expect(403)
    await request(app).post(`/api/projects/${K}/files/folders`).set(...auth(w.leadgenLead)).send({ name: 'Mine' }).expect(404)
    await request(app).get(`/api/projects/${K}/files`).set(...auth(w.leadgenLead)).expect(404)
  })

  it('uploads go into the folder; the same name gets a number; programs are refused', async () => {
    const a = await upload(w.itadMember, 'Acme case study.pdf', folderId).expect(201)
    fileId = a.body.file.id
    expect(a.body.file.previewUrl).toContain('inline=1')
    const b = await upload(w.itadMember, 'Acme case study.pdf', folderId).expect(201)
    expect(b.body.file.name).toBe('Acme case study (2).pdf')
    await upload(w.itadMember, 'setup.exe', folderId).expect(415)
    await upload(w.inventoryMember, 'x.pdf', folderId).expect(403)
    const top = await request(app).get(`/api/projects/${K}/files`).set(...auth(w.inventoryMember)).expect(200)
    expect(top.body.folders).toEqual([expect.objectContaining({ name: 'Case studies', items: 2, canEdit: false })])
    expect(top.body.perms).toEqual({ canAdd: false, canManage: false, linksOn: false, canApprove: false })
    const inside = await request(app).get(`/api/projects/${K}/files?folder=${folderId}`).set(...auth(w.itadMember)).expect(200)
    expect(inside.body.path).toEqual([{ id: folderId, name: 'Case studies' }])
    expect(inside.body.files.map((f: { name: string }) => f.name)).toEqual(['Acme case study (2).pdf', 'Acme case study.pdf'])
  })

  it('a viewer downloads; a PDF can open in the browser; outsiders get not found', async () => {
    const d = await request(app).get(`/api/projects/files/${fileId}/download`).set(...auth(w.inventoryMember)).expect(200)
    expect(d.headers['content-type']).toContain('application/octet-stream')
    expect(d.headers['content-disposition']).toContain('attachment')
    const p = await request(app).get(`/api/projects/files/${fileId}/download?inline=1`).set(...auth(w.inventoryMember)).expect(200)
    expect(p.headers['content-type']).toContain('application/pdf')
    await request(app).get(`/api/projects/files/${fileId}/download`).set(...auth(w.leadgenLead)).expect(404)
  })

  it('links: only web addresses', async () => {
    const l = await request(app).post(`/api/projects/${K}/files/links`).set(...auth(w.itadMember)).send({ url: 'https://drive.google.com/file/abc', name: 'Brand guide', folderId }).expect(201)
    expect(l.body.file).toEqual(expect.objectContaining({ kind: 'LINK', url: 'https://drive.google.com/file/abc', downloadUrl: null }))
    await request(app).post(`/api/projects/${K}/files/links`).set(...auth(w.itadMember)).send({ url: 'javascript:alert(1)' }).expect(422)
  })

  it('people change what they added; admins change anything; search finds names, notes and tags', async () => {
    const own = await upload(w.itadLead, 'Contract.pdf').expect(201)
    await request(app).delete(`/api/projects/files/${own.body.file.id}`).set(...auth(w.itadMember)).expect(403)
    const r = await request(app).patch(`/api/projects/files/${fileId}`).set(...auth(w.itadLead)).send({ name: 'Acme story', tags: ['Recycling', 'recycling'], description: 'Won in March' }).expect(200)
    expect(r.body.file.name).toBe('Acme story.pdf') // keeps its type
    expect(r.body.file.tags).toEqual(['recycling'])
    const s = await request(app).get(`/api/projects/${K}/files?q=recycling`).set(...auth(w.inventoryMember)).expect(200)
    expect(s.body.files.map((f: { name: string; location: string }) => [f.name, f.location])).toEqual([['Acme story.pdf', 'Case studies']])
    const s2 = await request(app).get(`/api/projects/${K}/files?q=march`).set(...auth(w.inventoryMember)).expect(200)
    expect(s2.body.files).toHaveLength(1)
  })

  it('a folder cannot go inside itself', async () => {
    const sub = await request(app).post(`/api/projects/${K}/files/folders`).set(...auth(w.itadMember)).send({ name: '2026', parentId: folderId }).expect(201)
    await request(app).patch(`/api/projects/files/folders/${folderId}`).set(...auth(w.itadMember)).send({ parentId: sub.body.folder.id }).expect(422)
  })

  it('a deleted folder goes to the Trash with everything in it, and comes back whole', async () => {
    await request(app).delete(`/api/projects/files/folders/${folderId}`).set(...auth(w.itadMember)).expect(204)
    const top = await request(app).get(`/api/projects/${K}/files`).set(...auth(w.itadMember)).expect(200)
    expect(top.body.folders).toEqual([])
    expect(top.body.trashCount).toBe(1)
    await request(app).get(`/api/projects/files/${fileId}/download`).set(...auth(w.itadMember)).expect(404)
    const t = await request(app).get(`/api/projects/${K}/files/trash`).set(...auth(w.itadMember)).expect(200)
    expect(t.body.items).toEqual([expect.objectContaining({ id: folderId, kind: 'FOLDER', inside: 4, daysLeft: 30, canRestore: true, canPurge: false })])
    await request(app).delete(`/api/projects/files/trash/${folderId}`).set(...auth(w.itadMember)).expect(403)
    await request(app).post(`/api/projects/files/trash/${folderId}/restore`).set(...auth(w.inventoryMember)).expect(403)
    await request(app).post(`/api/projects/files/trash/${folderId}/restore`).set(...auth(w.itadMember)).expect(204)
    const back = await request(app).get(`/api/projects/${K}/files?folder=${folderId}`).set(...auth(w.itadMember)).expect(200)
    expect(back.body.files).toHaveLength(3)
    expect(back.body.folders.map((f: { name: string }) => f.name)).toEqual(['2026'])
  })

  it('an admin deletes for good: the files leave the disk', async () => {
    const f = await prisma.pmFile.findUniqueOrThrow({ where: { id: fileId } })
    const onDisk = path.join(FILES_DIR, f.storedName!)
    await fs.access(onDisk)
    await request(app).delete(`/api/projects/files/folders/${folderId}`).set(...auth(w.itadMember)).expect(204)
    await request(app).delete(`/api/projects/files/trash/${folderId}`).set(...auth(w.itadLead)).expect(204)
    await expect(fs.access(onDisk)).rejects.toThrow()
    expect(await prisma.pmFile.count({ where: { id: fileId } })).toBe(0)
  })

  it('the nightly cleanup empties what has been in the Trash for 30 days', async () => {
    const a = await upload(w.itadMember, 'old.pdf').expect(201)
    const b = await upload(w.itadMember, 'recent.pdf').expect(201)
    await request(app).delete(`/api/projects/files/${a.body.file.id}`).set(...auth(w.itadMember)).expect(204)
    await request(app).delete(`/api/projects/files/${b.body.file.id}`).set(...auth(w.itadMember)).expect(204)
    await prisma.pmFile.update({ where: { id: a.body.file.id }, data: { deletedAt: new Date(Date.now() - 31 * 86400_000) } })
    expect(await purgeOldTrash()).toBe(1)
    expect(await prisma.pmFile.count({ where: { id: a.body.file.id } })).toBe(0)
    expect(await prisma.pmFile.count({ where: { id: b.body.file.id } })).toBe(1)
  })

  it('files count towards the plan storage', async () => {
    const before = await storageBytes(HOME_COMPANY_ID)
    await upload(w.itadMember, 'big.pdf', undefined, Buffer.alloc(5000, 1)).expect(201)
    expect(await storageBytes(HOME_COMPANY_ID)).toBe(before + 5000)
  })

  it('task attachments show in "From tasks", read only', async () => {
    const t = await request(app).post(`/api/projects/${K}/tasks`).set(...auth(w.itadMember)).send({ title: 'Home page' }).expect(201)
    await request(app).post(`/api/projects/tasks/${t.body.task.code}/attachments?name=brief.pdf`).set(...auth(w.itadMember)).set('Content-Type', 'application/pdf').send(pdf).expect(201)
    const top = await request(app).get(`/api/projects/${K}/files`).set(...auth(w.inventoryMember)).expect(200)
    expect(top.body.taskFiles).toBe(1)
    const r = await request(app).get(`/api/projects/${K}/files?folder=tasks`).set(...auth(w.inventoryMember)).expect(200)
    expect(r.body.files).toEqual([expect.objectContaining({ name: 'brief.pdf', canEdit: false, task: { code: t.body.task.code, title: 'Home page' } })])
  })

  it('a video plays in the page in parts; a preview named by its version is kept by the browser; a download comes in parts', async () => {
    const v = await upload(w.itadMember, 'Walkthrough.mp4').expect(201)
    const id = v.body.file.id
    expect(v.body.file.previewUrl).toMatch(/inline=1&v=1-\d+$/)
    const whole = await request(app).get(v.body.file.previewUrl).set(...auth(w.inventoryMember)).expect(200)
    expect(whole.headers['content-type']).toContain('video/mp4')
    expect(whole.headers['content-disposition']).toMatch(/^inline/)
    expect(whole.headers['cache-control']).toBe('private, max-age=2592000, immutable')
    expect(whole.headers['accept-ranges']).toBe('bytes')
    const size = Number(whole.headers['content-length'])
    // The player asks for a part of it.
    const part = await request(app).get(v.body.file.previewUrl).set(...auth(w.inventoryMember)).set('Range', 'bytes=2-5').expect(206)
    expect(part.headers['content-range']).toBe(`bytes 2-5/${size}`)
    expect(part.headers['content-length']).toBe('4')
    // Without the version in the address the browser asks each time.
    const plain = await request(app).get(`/api/projects/files/${id}/download?inline=1`).set(...auth(w.inventoryMember)).expect(200)
    expect(plain.headers['cache-control']).toBe('private, no-cache')
    // A download is never kept, comes in parts when asked (the app fetches four at a time), and says how long the file is.
    const piece = await request(app).get(`/api/projects/files/${id}/download`).set(...auth(w.inventoryMember)).set('Range', `bytes=0-${size - 2}`).expect(206)
    expect(piece.headers['cache-control']).toBe('private, no-store')
    expect(piece.headers['content-range']).toBe(`bytes 0-${size - 2}/${size}`)
    expect(piece.headers['content-disposition']).toMatch(/^attachment/)
    // Still nothing for an outsider, with or without the version.
    await request(app).get(v.body.file.previewUrl).set(...auth(w.leadgenLead)).expect(404)
  })

  it('switched off: the files cannot be reached', async () => {
    await setCompanyFlag('project-files', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    await request(app).get(`/api/projects/${K}/files`).set(...auth(w.itadMember)).expect(404)
    await setCompanyFlag('project-files', HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
    await request(app).get(`/api/projects/${K}/files`).set(...auth(w.itadMember)).expect(200)
  })
})
