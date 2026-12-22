import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'

// One document, one time: what a project has more than once, and whether a name is taken before something is added.
//
// Roles:  itadLead = project ADMIN  ·  itadMember = MEMBER  ·  inventoryMember = VIEWER  ·  leadgenLead = not a member

let w: SeededWorld
const K = 'COPY'
type Who = SeededWorld['itadMember']
const TITLE = 'How Marketplace Integration Simplifies Order Management'
const text = (words: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] })
const many = (word: string, n: number) => Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ')

const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const doc = async (who: Who, name: string, words: string, folderId: string | null | undefined) =>
  (await post(who, `/api/projects/${K}/docs`, { name, content: text(words), ...(folderId === undefined ? {} : { folderId }) }).expect(201)).body.file.id as string
const folder = async (who: Who, name: string, parentId: string | null = null) => (await post(who, `/api/projects/${K}/files/folders`, { name, parentId }).expect(201)).body.folder.id as string
const upload = (who: Who, name: string, body: string, folderId?: string) =>
  request(app).post(`/api/projects/${K}/files/upload?name=${encodeURIComponent(name)}${folderId ? `&folder=${folderId}` : ''}`).set(...auth(who)).set('Content-Type', 'application/octet-stream').send(Buffer.from(body)).expect(201)
type Group = { keep: { id: string; location: string }; copies: { file: { id: string; canDelete: boolean; location: string }; reason: string; tick: boolean }[] }
const copies = async (who: Who) => (await get(who, `/api/projects/${K}/files/copies`).expect(200)).body as { groups: Group[]; folders: { id: string; name: string; canDelete: boolean }[] }

beforeAll(async () => {
  w = await seedWorld()
  for (const f of ['project-files', 'project-docs'] as const) await setCompanyFlag(f, HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  await post(w.superAdmin, '/api/projects', {
    name: 'Blogs', key: K,
    members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }],
  }).expect(201)
})
afterAll(async () => {
  for (const f of ['project-files', 'project-docs'] as const) await setCompanyFlag(f, HOME_COMPANY_ID, null, 'test')
  await prisma.$disconnect()
})

describe('one document, one time', () => {
  let old = '', live = '', hollow = ''

  it('nothing is there twice in a new project, and an outsider is told nothing', async () => {
    expect(await copies(w.itadMember)).toEqual({ groups: [], folders: [] })
    await get(w.leadgenLead, `/api/projects/${K}/files/copies`).expect(404)
    await post(w.leadgenLead, `/api/projects/${K}/files/names`, { kind: 'DOC', names: ['x'] }).expect(404)
  })

  it('keeps the live one and offers the old import in "Documents", and the empty folder of that name', async () => {
    old = await doc(w.itadMember, TITLE, many('whole', 300), undefined)
    live = await doc(w.itadMember, TITLE, many('blog', 120), null)
    await prisma.pmFile.update({ where: { id: live }, data: { status: 'LIVE', liveUrl: 'https://example.com/a' } })
    hollow = await folder(w.itadMember, TITLE.toUpperCase())
    const full = await folder(w.itadMember, `${TITLE}!`)
    await folder(w.itadMember, 'inside', full)
    const c = await copies(w.itadMember)
    expect(c.groups).toHaveLength(1)
    expect(c.groups[0].keep.id).toBe(live)
    expect(c.groups[0].copies).toMatchObject([{ file: { id: old, canDelete: true, location: 'Documents' }, reason: 'NAME', tick: true }])
    expect(c.folders.map((f) => f.id)).toEqual([hollow])
  })

  it('a viewer sees them but nothing is ticked, for they may not delete', async () => {
    const c = await copies(w.inventoryMember)
    expect(c.groups[0].copies[0]).toMatchObject({ tick: false, file: { canDelete: false } })
    expect(c.folders[0].canDelete).toBe(false)
  })

  it('a copy somebody comments on is not ticked', async () => {
    const m = await post(w.itadLead, `/api/projects/files/${old}/doc/comments`, { body: 'Is this one still needed?' })
    expect(m.status).toBe(201)
    expect((await copies(w.itadMember)).groups[0].copies[0].tick).toBe(false)
    await prisma.pmDocComment.deleteMany({ where: { fileId: old } })
  })

  it('once the copy and the folder are in the Trash, nothing is left; put back, it shows again', async () => {
    await request(app).delete(`/api/projects/files/${old}`).set(...auth(w.itadMember)).expect(204)
    await request(app).delete(`/api/projects/files/folders/${hollow}`).set(...auth(w.itadMember)).expect(204)
    expect(await copies(w.itadMember)).toEqual({ groups: [], folders: [] })
    await post(w.itadMember, `/api/projects/files/trash/${old}/restore`).expect((r) => { if (r.status >= 300) throw new Error(String(r.status)) })
    expect((await copies(w.itadMember)).groups).toHaveLength(1)
    await request(app).delete(`/api/projects/files/${old}`).set(...auth(w.itadMember)).expect(204)
  })

  it('a folder that got something in it is not taken by the tidy-up; one that is shared, or a page being written, is not offered', async () => {
    const f = await folder(w.itadMember, TITLE)
    expect((await copies(w.itadMember)).folders).toHaveLength(1)
    const inside = await doc(w.itadMember, 'Contract', 'words', f)
    await request(app).delete(`/api/projects/files/folders/${f}?onlyEmpty=1`).set(...auth(w.itadMember)).expect(409)
    await request(app).delete(`/api/projects/files/${inside}`).set(...auth(w.itadMember)).expect(204)
    await request(app).delete(`/api/projects/files/folders/${f}?onlyEmpty=1`).set(...auth(w.itadMember)).expect(204)
    const again = await doc(w.itadMember, TITLE, many('whole', 300), undefined)
    // Written after the live one: it may be the new text, so it is not offered. Older: it is.
    expect((await copies(w.itadMember)).groups[0].copies[0].tick).toBe(false)
    await prisma.pmDoc.update({ where: { fileId: again }, data: { updatedAt: new Date(Date.now() - 86_400_000) } })
    expect((await copies(w.itadMember)).groups[0].copies[0].tick).toBe(true)
    await prisma.pmDoc.update({ where: { fileId: again }, data: { editingById: w.itadLead.id, editingAt: new Date() } })
    expect((await copies(w.itadMember)).groups[0].copies[0].tick).toBe(false)
    await prisma.pmDoc.update({ where: { fileId: again }, data: { editingById: null, editingAt: null } })
    await prisma.pmFileShare.create({ data: { projectId: (await prisma.pmFile.findUniqueOrThrow({ where: { id: again } })).projectId, fileId: again, userId: w.leadgenLead.id, sharedById: w.itadLead.id, companyId: HOME_COMPANY_ID } })
    expect((await copies(w.itadMember)).groups[0].copies[0].tick).toBe(false)
    await request(app).delete(`/api/projects/files/${again}`).set(...auth(w.itadMember)).expect(204)
  })

  it('the same words with another number of pictures are not the same content', async () => {
    const pic = (n: number) => ({ type: 'doc', content: [...text('Three short words').content, ...Array.from({ length: n }, () => ({ type: 'docImage', attrs: { imageId: 'x' } }))] })
    const a = await doc(w.itadMember, 'Office', 'Three short words', undefined)
    const b = await doc(w.itadMember, 'Office', 'Three short words', null)
    const mine = async () => (await copies(w.itadMember)).groups.find((g) => [a, b].includes(g.keep.id))!.copies[0]
    expect(await mine()).toMatchObject({ tick: true, sameText: true })
    await prisma.pmDoc.update({ where: { fileId: a }, data: { content: pic(1) } })
    expect(await mine()).toMatchObject({ tick: false, sameText: false })
    for (const id of [a, b]) await request(app).delete(`/api/projects/files/${id}`).set(...auth(w.itadMember)).expect(204)
  })

  it('the same long text under two titles is shown and not ticked', async () => {
    const a = await doc(w.itadMember, 'Automate your order processing', many('all', 150), undefined)
    const b = await doc(w.itadMember, 'Choose the best shipping software', many('all', 150), undefined)
    const c = await copies(w.itadMember)
    expect(c.groups).toHaveLength(1)
    expect([c.groups[0].keep.id, c.groups[0].copies[0].file.id].sort()).toEqual([a, b].sort())
    expect(c.groups[0].copies[0]).toMatchObject({ reason: 'TEXT', tick: false })
    for (const id of [a, b]) await request(app).delete(`/api/projects/files/${id}`).set(...auth(w.itadMember)).expect(204)
  })

  it('uploads: the same name and size is a copy, another size is not', async () => {
    const f = await folder(w.itadMember, 'Brand')
    await upload(w.itadMember, 'logo.txt', 'one two')
    await upload(w.itadMember, 'logo.txt', 'one two', f)
    expect((await copies(w.itadMember)).groups).toHaveLength(1)
    await upload(w.itadMember, 'sign.txt', 'one two')
    await upload(w.itadMember, 'sign.txt', 'one two three', f)
    expect((await copies(w.itadMember)).groups).toHaveLength(1)
  })

  it('says which names are taken and where, before something is added', async () => {
    const r = await post(w.itadMember, `/api/projects/${K}/files/names`, { kind: 'DOC', names: [`  ${TITLE.toLowerCase()} `, 'A new page'] }).expect(200)
    expect(r.body.taken).toHaveLength(1)
    expect(r.body.taken[0]).toMatchObject({ file: { id: live, status: 'LIVE', location: '' } })
    const f = await post(w.itadMember, `/api/projects/${K}/files/names`, { kind: 'FILE', names: ['logo.txt', TITLE] }).expect(200)
    expect(f.body.taken).toHaveLength(2)
    expect(f.body.taken.map((t: { file: { location: string } }) => t.file.location).sort()).toEqual(['', 'Brand'])
    await post(w.itadMember, `/api/projects/${K}/files/names`, { kind: 'DOC', names: [] }).expect(422)
  })

  it('a locked folder keeps its secret: its documents are no copies and no taken names for others', async () => {
    const f = await folder(w.itadLead, 'Contracts')
    await doc(w.itadLead, TITLE, many('blog', 120), f)
    expect((await copies(w.itadMember)).groups.flatMap((g) => [g.keep, ...g.copies.map((c) => c.file)]).some((x) => x.location === 'Contracts')).toBe(true)
    await request(app).put(`/api/projects/files/folders/${f}/access`).set(...auth(w.itadLead)).send({ locked: true, userIds: [] }).expect((r) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`) })
    expect(JSON.stringify(await copies(w.itadMember))).not.toContain('Contracts')
    expect(JSON.stringify((await post(w.itadMember, `/api/projects/${K}/files/names`, { kind: 'DOC', names: [TITLE] })).body)).not.toContain('Contracts')
  })
})
