import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { FILES_DIR, purgeItem } from '../lib/pm/files'
import { storageBytes } from '../lib/plans'
import { SOURCE_BY_TYPE } from '../lib/metra/sources'
import { askerOf, forgetAsker } from '../lib/metra/access'

// Project Files, stages 2 to 4: locked folders, sharing with a colleague outside the project ("Shared
// with me", notification, can view / can edit), earlier versions, big files in pieces, the words inside
// PDFs (search and Metra), and links for people outside the company (switch, password, end, stop).
//
// Roles in project SHR:  itadLead = ADMIN  ·  itadMember = MEMBER  ·  inventoryMember = VIEWER
//                        leadgenLead, leadgenMember = not members (colleagues things are shared with)

let w: SeededWorld
const K = 'SHR'
const junk = Buffer.from('%PDF-1.4 not a real pdf')
/** A real (tiny) PDF that says "Hello Metra recycling case study". */
const realPdf = Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 64>>stream
BT /F1 12 Tf 10 50 Td (Hello Metra recycling case study) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>
%%EOF`)

type Who = SeededWorld['itadMember']
const upload = (who: Who, name: string, folder?: string | null, body: Buffer = junk) =>
  request(app).post(`/api/projects/${K}/files/upload?name=${encodeURIComponent(name)}${folder ? `&folder=${folder}` : ''}`).set(...auth(who)).set('Content-Type', 'application/octet-stream').send(body)
const folder = async (who: Who, name: string, parentId?: string) =>
  (await request(app).post(`/api/projects/${K}/files/folders`).set(...auth(who)).send({ name, parentId }).expect(201)).body.folder.id as string
const list = (who: Who, folderId?: string, q?: string) =>
  request(app).get(`/api/projects/${K}/files?${folderId ? `folder=${folderId}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`).set(...auth(who))
const names = (xs: { name: string }[]) => xs.map((x) => x.name)
const lockFolder = (who: Who, id: string, userIds: string[] = []) =>
  request(app).put(`/api/projects/files/folders/${id}/access`).set(...auth(who)).send({ locked: true, userIds })

async function textRead(fileId: string): Promise<string | null> {
  for (let i = 0; i < 200; i++) {
    const f = await prisma.pmFile.findUniqueOrThrow({ where: { id: fileId } })
    if (f.textAt) return f.textContent
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('the words were never read')
}

async function links(on: boolean | null) {
  await setCompanyFlag('project-files-links', HOME_COMPANY_ID, on, 'test')
  resetFlagCache()
}

beforeAll(async () => {
  w = await seedWorld()
  await setCompanyFlag('project-files', HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({
    name: 'Shared docs', key: K,
    members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }],
  }).expect(201)
})
afterAll(async () => {
  await setCompanyFlag('project-files', HOME_COMPANY_ID, null, 'test')
  await links(null)
  await prisma.$disconnect()
})

describe('locked folders', () => {
  let contracts = ''
  let secret = ''

  it('a locked folder is hidden from members not chosen for it, with everything in it', async () => {
    contracts = await folder(w.itadMember, 'Contracts')
    secret = (await upload(w.itadMember, 'Acme contract.pdf', contracts).expect(201)).body.file.id
    await lockFolder(w.inventoryMember, contracts).expect(403) // a viewer cannot lock
    await lockFolder(w.itadMember, contracts).expect(204) // its maker can

    expect(names((await list(w.inventoryMember).expect(200)).body.folders)).toEqual([])
    await list(w.inventoryMember, contracts).expect(404)
    await request(app).get(`/api/projects/files/${secret}/download`).set(...auth(w.inventoryMember)).expect(404)
    expect((await list(w.inventoryMember, undefined, 'acme').expect(200)).body.files).toEqual([])
    expect((await request(app).get(`/api/projects/${K}/files/folders`).set(...auth(w.inventoryMember)).expect(200)).body.folders).toEqual([])
    // A project admin can still add to it; its maker and admins see it.
    await upload(w.itadLead, 'x.pdf', contracts).expect(201)
    expect((await list(w.itadMember).expect(200)).body.folders).toEqual([expect.objectContaining({ name: 'Contracts', locked: true, canLock: true })])
    expect((await list(w.itadLead, contracts).expect(200)).body.files).toHaveLength(2)
  })

  it('choosing someone opens it for them; a locked folder inside needs its own choice too', async () => {
    const a = await request(app).get(`/api/projects/files/folders/${contracts}/access`).set(...auth(w.itadMember)).expect(200)
    expect(a.body.locked).toBe(true)
    expect(a.body.members.map((m: { id: string }) => m.id)).toContain(w.inventoryMember.id)
    await lockFolder(w.itadMember, contracts, [w.inventoryMember.id, w.leadgenLead.id]).expect(204)
    // Only project members can be chosen.
    expect((await prisma.pmFolderAccess.findMany({ where: { folderId: contracts } })).map((x) => x.userId)).toEqual([w.inventoryMember.id])
    expect((await list(w.inventoryMember, contracts).expect(200)).body.files).toHaveLength(2)
    await request(app).get(`/api/projects/files/${secret}/download`).set(...auth(w.inventoryMember)).expect(200)

    const inner = await folder(w.itadLead, 'Salaries', contracts)
    await lockFolder(w.itadLead, inner).expect(204)
    expect(names((await list(w.inventoryMember, contracts).expect(200)).body.folders)).toEqual([])
    expect(names((await list(w.itadMember, contracts).expect(200)).body.folders)).toEqual([]) // made Contracts, not Salaries
    expect(names((await list(w.itadLead, contracts).expect(200)).body.folders)).toEqual(['Salaries'])
  })

  it("Metra: a locked folder's files are labelled for those who may open it, worked out live", async () => {
    const built = await SOURCE_BY_TYPE.get('PM_FILE')!.build([secret])
    expect(built.get(secret)![0].labels).toEqual([`pfl:${contracts}`, 'sa'])
    forgetAsker()
    expect((await askerOf(w.inventoryMember.id)).principals.has(`pfl:${contracts}`)).toBe(true)
    expect((await askerOf(w.itadLead.id)).principals.has(`pfl:${contracts}`)).toBe(true)
    expect((await askerOf(w.leadgenLead.id)).principals.has(`pfl:${contracts}`)).toBe(false)
  })

  it('unlocking opens it for every member again', async () => {
    await request(app).put(`/api/projects/files/folders/${contracts}/access`).set(...auth(w.itadMember)).send({ locked: false }).expect(204)
    expect(await prisma.pmFolderAccess.count({ where: { folderId: contracts } })).toBe(0)
    expect(names((await list(w.inventoryMember).expect(200)).body.folders)).toEqual(['Contracts'])
  })
})

describe('sharing with colleagues', () => {
  let studies = ''
  let deck = ''
  let shareId = ''

  it('a member shares a file to view: the colleague is told, sees it under Shared with me, opens it, cannot change it', async () => {
    deck = (await upload(w.itadMember, 'Pitch deck.pdf').expect(201)).body.file.id
    await request(app).post('/api/projects/files/shares').set(...auth(w.inventoryMember)).send({ fileId: deck, userIds: [w.leadgenLead.id] }).expect(403) // viewers cannot share
    await request(app).post('/api/projects/files/shares').set(...auth(w.itadMember)).send({ fileId: deck, userIds: [w.leadgenLead.id] }).expect(201)
    const n = await prisma.notification.findFirstOrThrow({ where: { userId: w.leadgenLead.id, type: 'FILE_SHARED' } })
    expect(n.body).toContain('Pitch deck.pdf')
    expect(n.link).toMatch(/^\/app\/projects\/shared\?share=/)

    const mine = await request(app).get('/api/projects/files/shared').set(...auth(w.leadgenLead)).expect(200)
    expect(mine.body.items).toEqual([expect.objectContaining({ kind: 'FILE', name: 'Pitch deck.pdf', canEdit: false, project: expect.objectContaining({ key: K }) })])
    await request(app).get(`/api/projects/files/${deck}/download`).set(...auth(w.leadgenLead)).expect(200)
    await request(app).patch(`/api/projects/files/${deck}`).set(...auth(w.leadgenLead)).send({ name: 'Mine' }).expect(403)
    await request(app).get(`/api/projects/files/shares?file=${deck}`).set(...auth(w.leadgenLead)).expect(404) // who else has it: members only
    // Nothing else of the project.
    await list(w.leadgenLead).expect(404)
    const other = (await upload(w.itadMember, 'other.pdf').expect(201)).body.file.id
    await request(app).get(`/api/projects/files/${other}/download`).set(...auth(w.leadgenLead)).expect(404)
    // Members see how many people it is shared with.
    expect((await list(w.itadMember).expect(200)).body.files.find((f: { id: string }) => f.id === deck).shares).toBe(1)
  })

  it('"can edit" on a folder: they add files, change notes, delete only their own; a locked folder inside stays closed', async () => {
    studies = await folder(w.itadMember, 'Case studies')
    const theirs = (await upload(w.itadMember, 'Acme.pdf', studies).expect(201)).body.file.id
    const vault = await folder(w.itadMember, 'Vault', studies)
    await lockFolder(w.itadMember, vault).expect(204)
    // "Can edit" only from someone who may change the folder.
    await request(app).post('/api/projects/files/shares').set(...auth(w.inventoryMember)).send({ folderId: studies, userIds: [w.leadgenMember.id], canEdit: true }).expect(403)
    await request(app).post('/api/projects/files/shares').set(...auth(w.itadLead)).send({ folderId: studies, userIds: [w.leadgenMember.id], canEdit: true }).expect(201)
    shareId = (await prisma.pmFileShare.findFirstOrThrow({ where: { folderId: studies, userId: w.leadgenMember.id } })).id

    const inside = await request(app).get(`/api/projects/files/shared/${shareId}`).set(...auth(w.leadgenMember)).expect(200)
    expect(names(inside.body.files)).toEqual(['Acme.pdf'])
    expect(inside.body.folders).toEqual([]) // the locked Vault is not part of the share
    expect(inside.body.perms.canAdd).toBe(true)
    await request(app).get(`/api/projects/files/shared/${shareId}?folder=${vault}`).set(...auth(w.leadgenMember)).expect(404)

    const added = await request(app).post(`/api/projects/files/shared/${shareId}/upload?name=Notes.pdf`).set(...auth(w.leadgenMember)).set('Content-Type', 'application/pdf').send(junk).expect(201)
    expect(added.body.file).toEqual(expect.objectContaining({ name: 'Notes.pdf', canDelete: true }))
    await request(app).patch(`/api/projects/files/${theirs}`).set(...auth(w.leadgenMember)).send({ description: 'Checked' }).expect(200)
    await request(app).patch(`/api/projects/files/${theirs}`).set(...auth(w.leadgenMember)).send({ folderId: null }).expect(403) // no moving things out
    await request(app).delete(`/api/projects/files/${theirs}`).set(...auth(w.leadgenMember)).expect(403)
    await request(app).delete(`/api/projects/files/${added.body.file.id}`).set(...auth(w.leadgenMember)).expect(204)
  })

  it('Metra: a shared file is also labelled for the person it was shared with', async () => {
    const pid = (await prisma.pmProject.findFirstOrThrow({ where: { key: K } })).id
    const built = await SOURCE_BY_TYPE.get('PM_FILE')!.build([deck])
    expect(built.get(deck)![0].labels).toEqual([`proj:${pid}`, 'sa', `u:${w.leadgenLead.id}`])
  })

  it('the colleague can take it off their list; it is gone while the folder is in the Trash', async () => {
    const view = (await request(app).get('/api/projects/files/shared').set(...auth(w.leadgenLead)).expect(200)).body.items[0].id
    await request(app).delete(`/api/projects/files/shares/${view}`).set(...auth(w.leadgenLead)).expect(204)
    expect((await request(app).get('/api/projects/files/shared').set(...auth(w.leadgenLead)).expect(200)).body.items).toEqual([])
    await request(app).delete(`/api/projects/files/folders/${studies}`).set(...auth(w.itadMember)).expect(204)
    expect((await request(app).get('/api/projects/files/shared').set(...auth(w.leadgenMember)).expect(200)).body.items).toEqual([])
    await request(app).get(`/api/projects/files/shared/${shareId}`).set(...auth(w.leadgenMember)).expect(404)
    await request(app).post(`/api/projects/files/trash/${studies}/restore`).set(...auth(w.itadMember)).expect(204)
  })
})

describe('versions', () => {
  let fileId = ''
  it('a new version keeps the old one; any version downloads; bringing one back makes it the newest', async () => {
    fileId = (await upload(w.itadMember, 'Proposal.docx', null, Buffer.from('first')).expect(201)).body.file.id
    await request(app).post(`/api/projects/files/${fileId}/versions?name=Proposal.docx`).set(...auth(w.inventoryMember)).set('Content-Type', 'application/octet-stream').send(Buffer.from('nope')).expect(403)
    const v2 = await request(app).post(`/api/projects/files/${fileId}/versions?name=Proposal%20final.pdf`).set(...auth(w.itadMember)).set('Content-Type', 'application/pdf').send(Buffer.from('second!')).expect(201)
    expect(v2.body.file).toEqual(expect.objectContaining({ name: 'Proposal.pdf', version: 2, size: 7 })) // keeps its name, takes the new type
    const vs = await request(app).get(`/api/projects/files/${fileId}/versions`).set(...auth(w.inventoryMember)).expect(200)
    expect(vs.body.versions.map((v: { number: number; current: boolean; name: string }) => [v.number, v.current, v.name])).toEqual([[2, true, 'Proposal.pdf'], [1, false, 'Proposal.docx']])
    expect(vs.body.canAdd).toBe(false)
    const old = await request(app).get(`/api/projects/files/${fileId}/download?version=1`).set(...auth(w.inventoryMember)).buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))) }).expect(200)
    expect((old.body as Buffer).toString()).toBe('first')
    expect(old.headers['content-disposition']).toContain('Proposal.docx')

    const back = await request(app).post(`/api/projects/files/${fileId}/versions/1/restore`).set(...auth(w.itadMember)).expect(200)
    expect(back.body.file).toEqual(expect.objectContaining({ version: 3, name: 'Proposal.docx', size: 5 }))
    expect(await prisma.pmFileVersion.count({ where: { fileId } })).toBe(2)
  })

  it('earlier versions count towards storage and leave the disk when the file is deleted for good', async () => {
    const before = await storageBytes(HOME_COMPANY_ID)
    await request(app).post(`/api/projects/files/${fileId}/versions?name=Proposal.docx`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(Buffer.alloc(1000, 2)).expect(201)
    expect(await storageBytes(HOME_COMPANY_ID)).toBe(before + 1000)
    const stored = (await prisma.pmFileVersion.findMany({ where: { fileId } })).map((v) => path.join(FILES_DIR, v.storedName))
    for (const p of stored) await fs.access(p)
    await purgeItem((await prisma.pmFile.findUniqueOrThrow({ where: { id: fileId } })).projectId, fileId)
    for (const p of stored) await expect(fs.access(p)).rejects.toThrow()
  })
})

describe('big files in pieces', () => {
  it('arrive piece by piece and are saved whole; too big, programs and viewers are refused', async () => {
    await request(app).post('/api/projects/files/uploads').set(...auth(w.itadMember)).send({ name: 'film.mp4', size: 300 * 1024 * 1024, key: K }).expect(413)
    await request(app).post('/api/projects/files/uploads').set(...auth(w.itadMember)).send({ name: 'run.exe', size: 10, key: K }).expect(415)
    await request(app).post('/api/projects/files/uploads').set(...auth(w.inventoryMember)).send({ name: 'a.zip', size: 10, key: K }).expect(403)
    const s = await request(app).post('/api/projects/files/uploads').set(...auth(w.itadMember)).send({ name: 'Archive.zip', size: 12, mime: 'application/zip', key: K }).expect(201)
    const id = s.body.uploadId
    const piece = (who: Who, index: number, text: string) =>
      request(app).post(`/api/projects/files/uploads/${id}/piece?index=${index}`).set(...auth(who)).set('Content-Type', 'application/octet-stream').send(Buffer.from(text))
    await piece(w.itadMember, 1, 'world!').expect(409) // out of order
    await piece(w.itadMember, 0, 'hello ').expect(200)
    await piece(w.itadMember, 1, 'world!').expect(200)
    await piece(w.leadgenLead, 2, 'x').expect(404) // someone else's upload
    const done = await request(app).post(`/api/projects/files/uploads/${id}/finish`).set(...auth(w.itadMember)).expect(201)
    expect(done.body.file).toEqual(expect.objectContaining({ name: 'Archive.zip', size: 12 }))
    const f = await prisma.pmFile.findUniqueOrThrow({ where: { id: done.body.file.id } })
    expect(await fs.readFile(path.join(FILES_DIR, f.storedName!), 'utf8')).toBe('hello world!')
  })
})

describe('the words inside', () => {
  it('a PDF is read once: search finds a word inside it, and Metra gets the words', async () => {
    const id = (await upload(w.itadMember, 'Story.pdf', null, realPdf).expect(201)).body.file.id
    expect(await textRead(id)).toContain('Hello Metra recycling case study')
    const s = await list(w.inventoryMember, undefined, 'recycling').expect(200)
    expect(s.body.files).toEqual([expect.objectContaining({ name: 'Story.pdf', match: expect.stringContaining('recycling') })])
    const built = await SOURCE_BY_TYPE.get('PM_FILE')!.build([id])
    expect(built.get(id)!.map((c) => c.text).join('\n')).toContain('recycling case study')
    // Something that is not really a PDF just has no words.
    const bad = (await upload(w.itadMember, 'Broken.pdf').expect(201)).body.file.id
    expect(await textRead(bad)).toBeNull()
  })
})

describe('links for people outside the company', () => {
  let brochure = ''

  it('switched off: no links; on: whoever added it makes one, a viewer cannot; it opens just that file', async () => {
    brochure = (await upload(w.itadMember, 'Brochure.pdf').expect(201)).body.file.id
    await request(app).post('/api/projects/files/public-links').set(...auth(w.itadMember)).send({ fileId: brochure }).expect(403)
    await links(true)
    await request(app).post('/api/projects/files/public-links').set(...auth(w.inventoryMember)).send({ fileId: brochure }).expect(403)
    const l = await request(app).post('/api/projects/files/public-links').set(...auth(w.itadMember)).send({ fileId: brochure, days: 3 }).expect(201)
    expect(l.body.link).toEqual(expect.objectContaining({ live: true, hasPassword: false, path: expect.stringMatching(/^\/f\/[A-Za-z0-9_-]{24,}$/) }))
    const token = l.body.link.path.slice(3)
    const info = await request(app).get(`/api/shared-files/${token}`).expect(200)
    expect(info.body).toEqual(expect.objectContaining({ kind: 'FILE', name: 'Brochure.pdf', locked: false }))
    await request(app).get(info.body.files[0].downloadUrl).expect(200)
    expect(await prisma.pmFileLink.findUniqueOrThrow({ where: { token } })).toEqual(expect.objectContaining({ views: 1, downloads: 1 }))
    // Nothing else of the project through it.
    const other = (await upload(w.itadMember, 'Private.pdf').expect(201)).body.file.id
    await request(app).get(`/api/shared-files/${token}/files/${other}`).expect(404)
    // Stopped: it says so.
    await request(app).delete(`/api/projects/files/public-links/${l.body.link.id}`).set(...auth(w.inventoryMember)).expect(403)
    await request(app).delete(`/api/projects/files/public-links/${l.body.link.id}`).set(...auth(w.itadLead)).expect(204)
    await request(app).get(`/api/shared-files/${token}`).expect(410)
  })

  it('a folder link with a password: locked folders inside stay closed; the password opens it for that browser', async () => {
    const pack = await folder(w.itadMember, 'Client pack')
    const quote = (await upload(w.itadMember, 'Quote.pdf', pack).expect(201)).body.file.id
    const hidden = await folder(w.itadMember, 'Internal', pack)
    await lockFolder(w.itadMember, hidden).expect(204)
    const inside = (await upload(w.itadMember, 'Margins.pdf', hidden).expect(201)).body.file.id
    await request(app).post('/api/projects/files/public-links').set(...auth(w.itadMember)).send({ folderId: pack, password: '123' }).expect(422)
    const l = await request(app).post('/api/projects/files/public-links').set(...auth(w.itadMember)).send({ folderId: pack, password: 'open sesame' }).expect(201)
    const token = l.body.link.path.slice(3)

    const shut = await request(app).get(`/api/shared-files/${token}`).expect(200)
    expect(shut.body).toEqual(expect.objectContaining({ kind: 'FOLDER', name: 'Client pack', locked: true, needsPassword: true }))
    expect(shut.body.files).toBeUndefined()
    await request(app).get(`/api/shared-files/${token}/files/${quote}`).expect(401)
    await request(app).post(`/api/shared-files/${token}/unlock`).send({ password: 'wrong' }).expect(401)

    const browser = request.agent(app)
    await browser.post(`/api/shared-files/${token}/unlock`).send({ password: 'open sesame' }).expect(204)
    const open = await browser.get(`/api/shared-files/${token}`).expect(200)
    expect(names(open.body.files)).toEqual(['Quote.pdf'])
    expect(open.body.folders).toEqual([])
    await browser.get(`/api/shared-files/${token}/files/${quote}`).expect(200)
    await browser.get(`/api/shared-files/${token}/files/${inside}`).expect(404)
    await browser.get(`/api/shared-files/${token}?folder=${hidden}`).expect(404)
  })

  it('a document written in Metriq opens as a read-only page: its words and pictures inside it, no script, never the editor', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
    const made = await request(app).post(`/api/projects/${K}/docs`).set(...auth(w.itadMember)).send({ name: 'Home page copy' }).expect(201)
    const id = made.body.file.id as string
    const pic = (await request(app).post(`/api/projects/files/${id}/doc/images`).set(...auth(w.itadMember)).set('Content-Type', 'application/octet-stream').send(png).expect(201)).body.id as string
    const etag = (await request(app).get(`/api/projects/files/${id}/doc`).set(...auth(w.itadMember)).expect(200)).body.doc.etag as string
    const content = { type: 'doc', content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'We recycle <old> laptops' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Read more', marks: [{ type: 'link', attrs: { href: 'https://example.com/more' } }] }] },
      { type: 'docImage', attrs: { imageId: pic, alt: 'The team' } },
    ] }
    await request(app).put(`/api/projects/files/${id}/doc`).set(...auth(w.itadMember)).send({ content, base: etag }).expect(200)

    const l = await request(app).post('/api/projects/files/public-links').set(...auth(w.itadMember)).send({ fileId: id, days: 3 }).expect(201)
    const token = l.body.link.path.slice(3)
    const info = await request(app).get(`/api/shared-files/${token}`).expect(200)
    expect(info.body.files[0]).toEqual(expect.objectContaining({ kind: 'DOC', name: 'Home page copy', previewUrl: `/api/shared-files/${token}/files/${id}?inline=1`, downloadUrl: `/api/shared-files/${token}/files/${id}` }))

    const page = await request(app).get(info.body.files[0].previewUrl).expect(200)
    expect(page.headers['content-type']).toMatch(/^text\/html/)
    expect(page.headers['content-disposition']).toMatch(/^inline; filename="Home page copy\.html"/)
    expect(page.headers['content-security-policy']).toContain("default-src 'none'")
    expect(page.headers['content-security-policy']).toContain('sandbox')
    expect(page.headers['x-content-type-options']).toBe('nosniff')
    expect(page.text).toContain('<h1>We recycle &lt;old&gt; laptops</h1>')
    expect(page.text).toContain('<a href="https://example.com/more" target="_blank" rel="noopener noreferrer nofollow">Read more</a>')
    expect(page.text).toContain(`<img src="data:image/png;base64,${png.toString('base64')}" alt="The team">`)
    expect(page.text).not.toMatch(/<script/i)
    // Reading it counts as a view, saving it as a download.
    expect(await prisma.pmFileLink.findUniqueOrThrow({ where: { token } })).toEqual(expect.objectContaining({ views: 1, downloads: 0 }))
    const saved = await request(app).get(info.body.files[0].downloadUrl).expect(200)
    expect(saved.headers['content-disposition']).toMatch(/^attachment; filename="Home page copy\.html"/)
    expect(await prisma.pmFileLink.findUniqueOrThrow({ where: { token } })).toEqual(expect.objectContaining({ downloads: 1 }))

    // The link shows the text as it stands now, and nothing after the document is deleted.
    const next = (await request(app).get(`/api/projects/files/${id}/doc`).set(...auth(w.itadMember)).expect(200)).body.doc.etag as string
    await request(app).put(`/api/projects/files/${id}/doc`).set(...auth(w.itadMember)).send({ content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Second draft' }] }] }, base: next }).expect(200)
    expect((await request(app).get(info.body.files[0].previewUrl).expect(200)).text).toContain('<p>Second draft</p>')
    // Another document of the project is not reachable through this link.
    const other = (await request(app).post(`/api/projects/${K}/docs`).set(...auth(w.itadMember)).send({ name: 'Internal notes' }).expect(201)).body.file.id as string
    await request(app).get(`/api/shared-files/${token}/files/${other}`).expect(404)
    await request(app).delete(`/api/projects/files/${id}`).set(...auth(w.itadMember)).expect(204)
    await request(app).get(`/api/shared-files/${token}`).expect(410)
  })

  it('a link ends on its date, and every link stops when the switch goes off', async () => {
    const l = await request(app).post('/api/projects/files/public-links').set(...auth(w.itadLead)).send({ fileId: brochure, days: 1 }).expect(201)
    const token = l.body.link.path.slice(3)
    await request(app).get(`/api/shared-files/${token}`).expect(200)
    await links(false)
    await request(app).get(`/api/shared-files/${token}`).expect(404)
    await links(true)
    await prisma.pmFileLink.update({ where: { token }, data: { expiresAt: new Date(Date.now() - 1000) } })
    await request(app).get(`/api/shared-files/${token}`).expect(410)
    await request(app).get('/api/shared-files/not-a-real-token-at-all-xxxxx').expect(404)
  })
})

describe('status, approval and categories', () => {
  const patch = (who: Who, id: string, body: object) => request(app).patch(`/api/projects/files/${id}`).set(...auth(who)).send(body)
  let doc = ''
  let blogs = ''

  it('members make categories; a file goes in one; the list filters by it across folders', async () => {
    const sub = await folder(w.itadMember, 'Drafts 2027')
    doc = (await upload(w.itadMember, 'status-test.pdf', sub).expect(201)).body.file.id
    await request(app).post(`/api/projects/${K}/files/categories`).set(...auth(w.inventoryMember)).send({ name: 'Blogs' }).expect(403) // viewer
    blogs = (await request(app).post(`/api/projects/${K}/files/categories`).set(...auth(w.itadMember)).send({ name: 'Blogs' }).expect(201)).body.category.id
    await request(app).post(`/api/projects/${K}/files/categories`).set(...auth(w.itadLead)).send({ name: 'blogs' }).expect(409) // same name
    await patch(w.itadMember, doc, { categoryId: blogs }).expect(200)
    const top = (await request(app).get(`/api/projects/${K}/files?category=${blogs}`).set(...auth(w.itadMember)).expect(200)).body
    expect(names(top.files)).toEqual(['status-test.pdf']) // found from the top, though it is in a folder
    expect(top.files[0].category).toMatchObject({ id: blogs, name: 'Blogs' })
    expect(top.categories.find((c: { id: string }) => c.id === blogs)).toMatchObject({ count: 1, canEdit: true })
    await request(app).post(`/api/projects`).set(...auth(w.superAdmin)).send({ name: 'Other docs', key: 'OTH', members: [{ userId: w.itadMember.id, role: 'MEMBER' }] }).expect(201)
    const otherCat = (await request(app).post(`/api/projects/OTH/files/categories`).set(...auth(w.itadMember)).send({ name: 'Elsewhere' }).expect(201)).body.category.id
    await patch(w.itadMember, doc, { categoryId: otherCat }).expect(422) // another project's category
  })

  it('members set Draft, Pending, In review; only a project admin approves, and that records who', async () => {
    const r = (await patch(w.itadMember, doc, { status: 'IN_REVIEW' }).expect(200)).body.file
    expect(r).toMatchObject({ status: 'IN_REVIEW', statusBy: { id: w.itadMember.id }, approvedBy: null, canApprove: false })
    await patch(w.itadMember, doc, { status: 'APPROVED' }).expect(403)
    await patch(w.itadMember, doc, { status: 'LIVE' }).expect(403)
    const ok = (await patch(w.itadLead, doc, { status: 'APPROVED' }).expect(200)).body.file
    expect(ok).toMatchObject({ status: 'APPROVED', approvedBy: { id: w.itadLead.id }, canApprove: true })
    expect(ok.approvedAt).toBeTruthy()
    await patch(w.itadMember, doc, { status: 'DRAFT' }).expect(403) // an approved file stays as the admin left it
    await patch(w.superAdmin, doc, { status: 'LIVE' }).expect(422) // live asks for where it can be seen
    const live = (await patch(w.superAdmin, doc, { status: 'LIVE', liveUrl: 'https://example.com/brochure' }).expect(200)).body.file
    expect(live.approvedBy.id).toBe(w.itadLead.id) // live keeps who approved it
    expect(live).toMatchObject({ liveUrl: 'https://example.com/brochure', canSetLiveUrl: true })
    // The live link is changed by whoever may put it live, and a live file keeps one.
    const liveUrl = `/api/projects/files/${doc.split('/').pop()}/live-url`
    await request(app).post(liveUrl).set(...auth(w.itadMember)).send({ liveUrl: 'https://example.com/x' }).expect(403)
    await request(app).post(liveUrl).set(...auth(w.itadLead)).send({ liveUrl: null }).expect(422)
    expect((await request(app).post(liveUrl).set(...auth(w.itadLead)).send({ liveUrl: 'https://example.com/brochure-2' }).expect(200)).body.file.liveUrl).toBe('https://example.com/brochure-2')
    // Filter by when: today has it, a month long ago does not; a wrong custom range is no filter.
    const name = live.name as string
    const today = (await request(app).get(`/api/projects/${K}/files?range=today`).set(...auth(w.itadMember)).expect(200)).body
    expect(today.filtered).toBe(true)
    expect(today.filter.range.startDate).toBe(today.filter.range.endDate)
    expect(today.files.map((f: { name: string }) => f.name)).toContain(name)
    const old = (await request(app).get(`/api/projects/${K}/files?range=custom&start=2020-01-01&end=2020-01-31`).set(...auth(w.itadMember)).expect(200)).body
    expect(old.files.map((f: { name: string }) => f.name)).not.toContain(name)
    expect((await request(app).get(`/api/projects/${K}/files?range=custom&start=2020-02-01&end=2020-01-01`).set(...auth(w.itadMember)).expect(200)).body.filter.range).toBeNull()
    const back = (await patch(w.itadLead, doc, { status: 'CHANGES' }).expect(200)).body.file
    expect(back).toMatchObject({ status: 'CHANGES', approvedBy: null, approvedAt: null })
    const byStatus = (await request(app).get(`/api/projects/${K}/files?status=CHANGES`).set(...auth(w.itadMember)).expect(200)).body
    expect(names(byStatus.files)).toEqual(['status-test.pdf'])
    const log = await prisma.auditLog.findMany({ where: { entityId: doc }, select: { after: true } })
    expect(log.map((l) => (l.after as { summary?: string } | null)?.summary)).toContain(`Approved "status-test.pdf" in ${K} Files`)
  })

  it('removing a category keeps its files, with no category; only its maker or an admin may', async () => {
    await request(app).delete(`/api/projects/files/categories/${blogs}`).set(...auth(w.inventoryMember)).expect(403) // a viewer, not its maker
    await request(app).delete(`/api/projects/files/categories/${blogs}`).set(...auth(w.leadgenLead)).expect(404) // not in the project
    await request(app).patch(`/api/projects/files/categories/${blogs}`).set(...auth(w.itadLead)).send({ name: 'Blog posts', color: 'teal' }).expect(200)
    await request(app).delete(`/api/projects/files/categories/${blogs}`).set(...auth(w.itadMember)).expect(204)
    expect((await prisma.pmFile.findUniqueOrThrow({ where: { id: doc } })).categoryId).toBeNull()
  })
})
