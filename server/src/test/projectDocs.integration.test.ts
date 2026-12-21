import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { FILES_DIR } from '../lib/pm/files'

// Documents written in Metriq: the text and its versions, one writer at a time, what changed,
// sent for approval -> approved -> handed over -> live (and who is told at each step), comments,
// pictures, the Content tab, Word files, and the switch.
//
// Roles:  itadLead = project ADMIN (the team lead who approves)  ·  itadMember = MEMBER (the writer)
//         inventoryMember = VIEWER (who builds the page)  ·  leadgenLead = not a member

let w: SeededWorld
const K = 'SITE'
type Who = SeededWorld['itadMember']

const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const head = (text: string, level = 1) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })
const page = (...content: unknown[]) => ({ type: 'doc', content })

const V1 = page(head('Home'), para('We recycle old laptops and phones for free.'), para('Call us today.'))
const V2 = page(head('Home'), para('We recycle old laptops, tablets and phones at no cost.'), para('Free pickup in every state.'), para('Call us today.'))
const V3 = page(head('Home'), para('We recycle old laptops, tablets and phones at no cost.'), para('Free pickup in every state.'), para('Call us today on 555 0100.'))

const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const notes = (who: Who, type: string) => prisma.notification.findMany({ where: { userId: who.id, type: type as never }, orderBy: { createdAt: 'asc' } })
const etagOf = async (who: Who, id: string) => (await get(who, `/api/projects/files/${id}/doc`).expect(200)).body.doc.etag as string
const save = async (who: Who, id: string, content: unknown, extra: object = {}) =>
  request(app).put(`/api/projects/files/${id}/doc`).set(...auth(who)).send({ content, base: await etagOf(who, id), ...extra })

beforeAll(async () => {
  w = await seedWorld()
  await setCompanyFlag('project-files', HOME_COMPANY_ID, true, 'test')
  await setCompanyFlag('project-docs', HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({
    name: 'Company website', key: K,
    members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }],
  }).expect(201)
})
afterAll(async () => {
  await setCompanyFlag('project-files', HOME_COMPANY_ID, null, 'test')
  await setCompanyFlag('project-docs', HOME_COMPANY_ID, null, 'test')
  await prisma.$disconnect()
})

describe('project documents', () => {
  let id = ''
  let imageId = ''
  let sectionId = ''

  it('a member starts a document (it lands in "Documents"); viewers and outsiders cannot', async () => {
    const r = await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Home page copy' }).expect(201)
    id = r.body.file.id
    expect(r.body.file).toMatchObject({ kind: 'DOC', name: 'Home page copy', canWrite: true, downloadUrl: null, doc: { words: 0, revision: 1 } })
    const folder = await prisma.pmFolder.findFirstOrThrow({ where: { id: r.body.file.folderId } })
    expect(folder.name).toBe('Documents')
    const again = await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Home page copy' }).expect(201)
    expect(again.body.file.name).toBe('Home page copy (2)')
    expect(again.body.file.folderId).toBe(folder.id)
    await post(w.inventoryMember, `/api/projects/${K}/docs`, { name: 'Mine' }).expect(403)
    await post(w.leadgenLead, `/api/projects/${K}/docs`, { name: 'Mine' }).expect(404)
    await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Bad', content: { type: 'doc', content: [{ type: 'iframe' }] } }).expect(422)
    await get(w.leadgenLead, `/api/projects/files/${id}/doc`).expect(404)
    const open = await get(w.inventoryMember, `/api/projects/files/${id}/doc`).expect(200)
    expect(open.body.file.canWrite).toBe(false)
    expect(open.body.members.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining([w.itadLead.id, w.itadMember.id, w.inventoryMember.id]))
  })

  it('saves keep one version per sitting; a stale save and a damaged document are refused; search finds the words', async () => {
    const a = await save(w.itadMember, id, V1)
    expect(a.status).toBe(200)
    expect(a.body).toMatchObject({ revision: 1, words: 12, changed: true })
    // Saving from a page that was opened before this save: refused, not overwritten.
    await request(app).put(`/api/projects/files/${id}/doc`).set(...auth(w.itadMember)).send({ content: V2, base: '1.0' }).expect(409)
    const bad = await save(w.itadMember, id, page({ type: 'paragraph', content: [{ type: 'script', text: 'x' }] }))
    expect(bad.status).toBe(422)
    const viewer = await save(w.inventoryMember, id, V2)
    expect(viewer.status).toBe(403)
    const same = await save(w.itadMember, id, V1)
    expect(same.body).toMatchObject({ revision: 1, changed: false })
    const found = await get(w.itadLead, `/api/projects/${K}/files?q=laptops`).expect(200)
    expect(found.body.files.map((f: { id: string }) => f.id)).toContain(id)
  })

  it('one writer at a time: a second person is told who is writing, and can take over', async () => {
    const blocked = await save(w.itadLead, id, V2)
    expect(blocked.status).toBe(423)
    expect(blocked.body.by.id).toBe(w.itadMember.id)
    await post(w.itadLead, `/api/projects/files/${id}/doc/editing`).expect(423)
    const seenByLead = await get(w.itadLead, `/api/projects/files/${id}/doc`).expect(200)
    expect(seenByLead.body.editing.by.id).toBe(w.itadMember.id)
    await post(w.inventoryMember, `/api/projects/files/${id}/doc/editing`).expect(403)
    await post(w.itadLead, `/api/projects/files/${id}/doc/editing`, { take: true }).expect(200)
    const r = await save(w.itadLead, id, V2)
    expect(r.body).toMatchObject({ revision: 2, changed: true })
    // The writer who stops lets the next one in at once.
    await post(w.itadLead, `/api/projects/files/${id}/doc/editing`, { stop: true }).expect(204)
    await post(w.itadMember, `/api/projects/files/${id}/doc/editing`).expect(200)
    await post(w.itadMember, `/api/projects/files/${id}/doc/editing`, { stop: true }).expect(204)
  })

  it('every version is listed with who wrote it, and what changed is shown line by line', async () => {
    const list = (await get(w.inventoryMember, `/api/projects/files/${id}/doc/revisions`).expect(200)).body
    expect(list.canRestore).toBe(false)
    expect(list.revisions.map((r: { number: number; author: { id: string }; current: boolean }) => [r.number, r.author.id, r.current])).toEqual([[2, w.itadLead.id, true], [1, w.itadMember.id, false]])
    expect(list.revisions[0].added).toBeGreaterThan(0)
    const d = (await get(w.inventoryMember, `/api/projects/files/${id}/doc/diff?from=1&to=2`).expect(200)).body
    expect(d.lines.map((l: { op: string }) => l.op)).toEqual(['same', 'changed', 'added', 'same'])
    expect(d.lines[2]).toMatchObject({ text: 'Free pickup in every state.', under: 'Home' })
    expect(d.by.map((p: { id: string }) => p.id)).toEqual([w.itadLead.id])
    expect(d.to.author.id).toBe(w.itadLead.id)
    const one = (await get(w.inventoryMember, `/api/projects/files/${id}/doc/revisions/1`).expect(200)).body
    expect(one.content).toEqual(V1)
    await get(w.inventoryMember, `/api/projects/files/${id}/doc/revisions/9`).expect(404)
    await get(w.inventoryMember, `/api/projects/files/${id}/doc/diff?from=abc`).expect(400)
  })

  it('"changed since I last opened it" follows each person', async () => {
    const before = (await get(w.inventoryMember, `/api/projects/files/${id}/doc`).expect(200)).body
    expect(before.seenRevision).toBeNull()
    await post(w.inventoryMember, `/api/projects/files/${id}/doc/seen`).expect(204)
    expect((await get(w.inventoryMember, `/api/projects/files/${id}/doc`).expect(200)).body.seenRevision).toBe(2)
    expect((await get(w.itadLead, `/api/projects/files/${id}/doc`).expect(200)).body.seenRevision).toBeNull()
  })

  it('the writer sends it for approval (the admins are told); only an admin approves', async () => {
    const sent = await post(w.itadMember, `/api/projects/files/${id}/status`, { status: 'IN_REVIEW', note: 'Ready for a look' }).expect(200)
    expect(sent.body.file).toMatchObject({ status: 'IN_REVIEW', doc: { submittedRevision: 2 } })
    const asked = await notes(w.itadLead, 'FILE_REVIEW_REQUESTED')
    expect(asked).toHaveLength(1)
    expect(asked[0].title).toContain('Home page copy')
    expect(asked[0].body).toContain('Ready for a look')
    expect(asked[0].link).toBe(`/app/projects/${K}/docs/${id}`)
    await post(w.itadMember, `/api/projects/files/${id}/status`, { status: 'APPROVED' }).expect(403)
    await post(w.inventoryMember, `/api/projects/files/${id}/status`, { status: 'DRAFT' }).expect(403)
    expect(sent.body.file.statusChoices).not.toContain('APPROVED')

    const ok = await post(w.itadLead, `/api/projects/files/${id}/status`, { status: 'APPROVED' }).expect(200)
    expect(ok.body.file).toMatchObject({ status: 'APPROVED', approvedBy: { id: w.itadLead.id }, doc: { approvedRevision: 2, changedSinceApproval: false } })
    const told = await notes(w.itadMember, 'FILE_REVIEWED')
    expect(told.map((n) => n.title).join(' ')).toContain('approved')
  })

  it('it is handed to whoever builds the page (a project member only), who is told', async () => {
    await post(w.itadLead, `/api/projects/files/${id}/assign`, { userId: w.leadgenLead.id }).expect(422)
    await post(w.inventoryMember, `/api/projects/files/${id}/assign`, { userId: w.inventoryMember.id }).expect(403)
    const r = await post(w.itadLead, `/api/projects/files/${id}/assign`, { userId: w.inventoryMember.id, note: 'Please build the home page from this' }).expect(200)
    expect(r.body.file.assignee.id).toBe(w.inventoryMember.id)
    const told = await notes(w.inventoryMember, 'FILE_ASSIGNED')
    expect(told).toHaveLength(1)
    expect(told[0].body).toContain('Please build the home page')
  })

  it('a change after approval starts a new version, flags the document and tells the approver and the builder once', async () => {
    const r = await save(w.itadMember, id, V3, { force: true })
    expect(r.body).toMatchObject({ revision: 3 })
    // The same sitting: no second notification.
    await save(w.itadMember, id, page(head('Home'), para('We recycle old laptops, tablets and phones at no cost.'), para('Free pickup in every state.'), para('Call us today on 555 0199.')))
    expect(await notes(w.itadLead, 'FILE_CHANGED')).toHaveLength(1)
    const builder = await notes(w.inventoryMember, 'FILE_CHANGED')
    expect(builder).toHaveLength(1)
    expect(builder[0].link).toBe(`/app/projects/${K}/docs/${id}?changes=approved`)
    const now = (await get(w.inventoryMember, `/api/projects/files/${id}/doc`).expect(200)).body
    expect(now.file.doc).toMatchObject({ revision: 3, approvedRevision: 2, changedSinceApproval: true })
    // What the builder needs: exactly what is different from the approved text.
    const d = (await get(w.inventoryMember, `/api/projects/files/${id}/doc/diff?from=2&to=3`).expect(200)).body
    expect(d.lines.filter((l: { op: string }) => l.op !== 'same')).toHaveLength(1)
    expect(d.lines.find((l: { op: string }) => l.op === 'changed').parts.some((x: { t: string; text: string }) => x.t === 'add' && x.text.includes('0199'))).toBe(true)
    // The approved text itself is still there, exactly.
    expect((await get(w.inventoryMember, `/api/projects/files/${id}/doc/revisions/2`).expect(200)).body).toMatchObject({ content: V2, label: 'Approved' })
    // The builder can still put the approved text live; the writer can send the new text for approval, and nothing else.
    expect(now.file.statusChoices).toEqual(['LIVE'])
    const mine = (await get(w.itadMember, `/api/projects/files/${id}/doc`).expect(200)).body.file.statusChoices
    expect(mine).toEqual(['IN_REVIEW'])
  })

  it('approved again, the builder puts it live; nobody else but an admin can', async () => {
    await post(w.itadMember, `/api/projects/files/${id}/doc/editing`, { stop: true }).expect(204)
    await post(w.itadMember, `/api/projects/files/${id}/status`, { status: 'IN_REVIEW' }).expect(200)
    await post(w.itadMember, `/api/projects/files/${id}/status`, { status: 'LIVE' }).expect(403)
    const back = await post(w.itadLead, `/api/projects/files/${id}/status`, { status: 'CHANGES', note: 'Use the main phone number' }).expect(200)
    expect(back.body.file.status).toBe('CHANGES')
    expect((await notes(w.itadMember, 'FILE_REVIEWED')).at(-1)!.body).toContain('main phone number')
    await post(w.itadMember, `/api/projects/files/${id}/status`, { status: 'IN_REVIEW' }).expect(200)
    await post(w.itadLead, `/api/projects/files/${id}/status`, { status: 'APPROVED' }).expect(200)
    const viewer = (await get(w.inventoryMember, `/api/projects/files/${id}/doc`).expect(200)).body.file
    expect(viewer.statusChoices).toEqual(['LIVE'])
    // Live asks where it can be seen; a document with no page address takes it as its page address.
    await post(w.inventoryMember, `/api/projects/files/${id}/status`, { status: 'LIVE' }).expect(422)
    await post(w.inventoryMember, `/api/projects/files/${id}/status`, { status: 'LIVE', liveUrl: 'not a link' }).expect(422)
    const live = await post(w.inventoryMember, `/api/projects/files/${id}/status`, { status: 'LIVE', liveUrl: 'https://example.com/recycling' }).expect(200)
    expect(live.body.file).toMatchObject({ status: 'LIVE', liveUrl: 'https://example.com/recycling', approvedBy: { id: w.itadLead.id }, doc: { approvedRevision: 3, liveRevision: 3, changedSinceLive: false, pageUrl: 'https://example.com/recycling' } })
    expect((await notes(w.itadLead, 'FILE_REVIEWED')).at(-1)!.body).toContain('https://example.com/recycling')
    expect((await notes(w.itadLead, 'FILE_REVIEWED')).at(-1)!.title).toContain('live')
  })

  it('"Approve changes": an approved document that was edited is approved again as it is now, by an admin only', async () => {
    const made = (await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Approve twice' }).expect(201)).body.file.id as string
    const write = async (text: string) => {
      const etag = (await get(w.itadMember, `/api/projects/files/${made}/doc`).expect(200)).body.doc.etag
      await request(app).put(`/api/projects/files/${made}/doc`).set(...auth(w.itadMember)).send({ content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, base: etag, force: true }).expect(200)
    }
    await write('The first text of the page.')
    await post(w.itadMember, `/api/projects/files/${made}/status`, { status: 'IN_REVIEW' }).expect(200)
    const first = (await post(w.itadLead, `/api/projects/files/${made}/status`, { status: 'APPROVED' }).expect(200)).body.file
    expect(first.doc).toMatchObject({ changedSinceApproval: false })
    // Approving again with nothing changed does nothing (no second line in the history).
    await post(w.itadLead, `/api/projects/files/${made}/status`, { status: 'APPROVED' }).expect(200)
    expect(await prisma.pmFileEvent.count({ where: { fileId: made, type: 'APPROVED' } })).toBe(1)
    await write('The first text of the page, with a second sentence added after approval.')
    const edited = (await get(w.itadLead, `/api/projects/files/${made}/doc`).expect(200)).body.file
    expect(edited).toMatchObject({ status: 'APPROVED', doc: { changedSinceApproval: true } })
    // The writer cannot approve their own change.
    await post(w.itadMember, `/api/projects/files/${made}/status`, { status: 'APPROVED' }).expect(403)
    const again = (await post(w.itadLead, `/api/projects/files/${made}/status`, { status: 'APPROVED', note: 'Fine' }).expect(200)).body.file
    expect(again).toMatchObject({ status: 'APPROVED', approvedBy: { id: w.itadLead.id }, doc: { changedSinceApproval: false, approvedRevision: again.doc.revision } })
    expect(await prisma.pmFileEvent.count({ where: { fileId: made, type: 'APPROVED' } })).toBe(2)
    await request(app).delete(`/api/projects/files/${made}`).set(...auth(w.itadLead)).expect(204)
  })

  it('the history of the file says who did what', async () => {
    const ev = (await get(w.inventoryMember, `/api/projects/files/${id}/events`).expect(200)).body.events
    const types = ev.map((e: { type: string }) => e.type).reverse()
    expect(types).toEqual(['CREATED', 'EDITED', 'SUBMITTED', 'APPROVED', 'ASSIGNED', 'EDITED', 'SUBMITTED', 'CHANGES', 'SUBMITTED', 'APPROVED', 'LIVE'])
    expect(ev.find((e: { type: string }) => e.type === 'CHANGES')).toMatchObject({ actor: { id: w.itadLead.id }, note: 'Use the main phone number' })
    await get(w.leadgenLead, `/api/projects/files/${id}/events`).expect(404)
  })

  it('comments: anyone who can open it writes one; replies tell the thread; resolved and deleted', async () => {
    const c = await post(w.inventoryMember, `/api/projects/files/${id}/doc/comments`, { body: 'Is this the right number?', quote: 'Call us today on 555 0199.' }).expect(201)
    const cid = c.body.comment.id
    expect((await notes(w.itadMember, 'FILE_COMMENT'))).toHaveLength(1)
    await post(w.leadgenLead, `/api/projects/files/${id}/doc/comments`, { body: 'x' }).expect(404)
    await post(w.itadMember, `/api/projects/files/${id}/doc/comments`, { body: 'Yes, checked.', parentId: cid }).expect(201)
    expect((await notes(w.inventoryMember, 'FILE_COMMENT'))).toHaveLength(1)
    expect((await get(w.itadLead, `/api/projects/files/${id}/doc`).expect(200)).body.openComments).toBe(1)
    await request(app).patch(`/api/projects/files/doc-comments/${cid}`).set(...auth(w.itadMember)).send({ body: 'Not mine' }).expect(403)
    await request(app).patch(`/api/projects/files/doc-comments/${cid}`).set(...auth(w.itadLead)).send({ resolved: true }).expect(200)
    expect((await get(w.itadLead, `/api/projects/files/${id}/doc`).expect(200)).body.openComments).toBe(0)
    const list = (await get(w.itadMember, `/api/projects/files/${id}/doc/comments`).expect(200)).body
    expect(list.comments).toHaveLength(1)
    expect(list.comments[0]).toMatchObject({ quote: 'Call us today on 555 0199.', canDelete: false })
    expect(list.comments[0].resolvedAt).toBeTruthy()
    expect(list.comments[0].replies.map((r: { body: string }) => r.body)).toEqual(['Yes, checked.'])
    await request(app).delete(`/api/projects/files/doc-comments/${cid}`).set(...auth(w.itadMember)).expect(403)
    await request(app).delete(`/api/projects/files/doc-comments/${cid}`).set(...auth(w.inventoryMember)).expect(204)
  })

  it('pictures: only real pictures, only for who can open the document, and only ones added to it', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)])
    const up = (who: Who, body: Buffer) => request(app).post(`/api/projects/files/${id}/doc/images`).set(...auth(who)).set('Content-Type', 'image/png').send(body)
    await up(w.itadMember, Buffer.from('<html><script>alert(1)</script></html>')).expect(415)
    await up(w.inventoryMember, png).expect(403)
    imageId = (await up(w.itadMember, png).expect(201)).body.id
    const img = await get(w.inventoryMember, `/api/projects/files/${id}/doc/images/${imageId}`).expect(200)
    expect(img.headers['content-type']).toBe('image/png')
    expect(img.headers['x-content-type-options']).toBe('nosniff')
    await get(w.leadgenLead, `/api/projects/files/${id}/doc/images/${imageId}`).expect(404)
    const withPicture = page(head('Home'), { type: 'docImage', attrs: { imageId, alt: 'Our van' } }, para('Call us.'))
    expect((await save(w.itadMember, id, withPicture, { force: true })).status).toBe(200)
    const outside = await save(w.itadMember, id, page({ type: 'docImage', attrs: { imageId: 'https://evil.example/x.png' } }))
    expect(outside.status).toBe(422)
    // The text changed after it went live: flagged.
    expect((await get(w.itadLead, `/api/projects/files/${id}/doc`).expect(200)).body.file.doc).toMatchObject({ changedSinceLive: true, liveRevision: 3 })
  })

  it('an earlier version is brought back as a new one; names for versions', async () => {
    await post(w.inventoryMember, `/api/projects/files/${id}/doc/revisions/1/restore`).expect(403)
    const r = await post(w.itadMember, `/api/projects/files/${id}/doc/revisions/1/restore`).expect(200)
    expect(r.body.doc.content).toEqual(V1)
    expect(r.body.doc.revision).toBe(5)
    await request(app).patch(`/api/projects/files/${id}/doc/revisions/5`).set(...auth(w.itadMember)).send({ label: 'Back to the first draft' }).expect(204)
    const list = (await get(w.itadMember, `/api/projects/files/${id}/doc/revisions`).expect(200)).body.revisions
    expect(list[0]).toMatchObject({ number: 5, kind: 'RESTORE', label: 'Back to the first draft', current: true })
    expect(list.find((x: { number: number }) => x.number === 3)).toMatchObject({ live: true, approved: true })
  })

  it('the Content tab: pages by section in the team order, with meta title and what each person has not seen', async () => {
    sectionId = (await post(w.itadMember, `/api/projects/${K}/files/categories`, { name: 'Homepage' }).expect(201)).body.category.id
    const services = (await post(w.itadMember, `/api/projects/${K}/files/categories`, { name: 'Services' }).expect(201)).body.category.id
    const other = (await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'ITAD service', categoryId: services, metaTitle: 'IT asset disposition' }).expect(201)).body.file.id
    await request(app).patch(`/api/projects/files/${id}/doc/meta`).set(...auth(w.itadMember)).send({ metaTitle: 'Free laptop recycling', metaDescription: 'We collect and recycle.', pageUrl: '/' }).expect(200)
    await request(app).patch(`/api/projects/files/${id}/doc/meta`).set(...auth(w.inventoryMember)).send({ metaTitle: 'x' }).expect(403)
    await request(app).patch(`/api/projects/${K}/content/order`).set(...auth(w.inventoryMember)).send({ sections: [services, sectionId] }).expect(403)
    await request(app).patch(`/api/projects/${K}/content/order`).set(...auth(w.itadMember)).send({ sections: [services, sectionId], pages: { categoryId: sectionId, ids: [id] } }).expect(204)
    const c = (await get(w.itadLead, `/api/projects/${K}/content`).expect(200)).body
    expect(c.sections.map((s: { name: string }) => s.name)).toEqual(['Services', 'Homepage', 'No section'])
    expect(c.sections[0].pages.map((p: { id: string }) => p.id)).toEqual([other])
    expect(c.sections[1].pages[0]).toMatchObject({ id, status: 'LIVE', assignee: { id: w.inventoryMember.id }, unseen: true, doc: { metaTitle: 'Free laptop recycling', pageUrl: '/' } })
    expect(c.sections[0].pages[0].doc.metaTitle).toBe('IT asset disposition')
    expect(c.sections[2].pages.map((p: { name: string }) => p.name)).toEqual(['Home page copy (2)'])
    expect(c.perms).toMatchObject({ canAdd: true, canApprove: true })
    await post(w.itadLead, `/api/projects/files/${id}/doc/seen`).expect(204)
    const again = (await get(w.itadLead, `/api/projects/${K}/content`).expect(200)).body
    expect(again.sections[1].pages[0].unseen).toBe(false)
    await get(w.leadgenLead, `/api/projects/${K}/content`).expect(404)
  })

  it('a Word file is read into a page the editor can take; anything else is refused', async () => {
    const zip = new JSZip()
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>About us</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Since 2010.</w:t></w:r></w:p></w:body></w:document>')
    const docx = await zip.generateAsync({ type: 'nodebuffer' })
    const send = (who: Who, body: Buffer) => request(app).post(`/api/projects/${K}/docs/convert?name=${encodeURIComponent('About us.docx')}`).set(...auth(who)).set('Content-Type', 'application/octet-stream').send(body)
    const r = await send(w.itadMember, docx).expect(200)
    expect(r.body.name).toBe('About us')
    expect(r.body.html).toContain('About us')
    expect(r.body.html).toContain('<strong>Since 2010.</strong>')
    await send(w.itadMember, Buffer.from('just some text')).expect(415)
    await send(w.inventoryMember, docx).expect(403)
  })

  it('a spreadsheet of pages is read into sections and pages (nothing is saved); only who can add documents may', async () => {
    const zip = new JSZip()
    const doc = (n: number) => `https://docs.google.com/document/d/${'A'.repeat(30)}${n}/edit`
    zip.file('xl/workbook.xml', '<workbook xmlns:r="x"><sheets><sheet name="Site" sheetId="1" r:id="rId1"/></sheets></workbook>')
    zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/></Relationships>')
    zip.file('xl/sharedStrings.xml', '<sst><si><t>SERVICES</t></si><si><t>ITAD</t></si><si><t>ITAD copy</t></si><si><t>Review Done</t></si><si><t>Buyback</t></si><si><t>Buyback copy</t></si><si><t>BLOG</t></si></sst>')
    zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>'
      + '<row r="1"><c r="A1" t="s"><v>0</v></c></row>'
      + '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c></row>'
      + '<row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" t="s"><v>5</v></c><c r="C3" t="s"><v>3</v></c></row>'
      + '<row r="4"><c r="A4" t="s"><v>6</v></c></row>'
      + '</sheetData><hyperlinks><hyperlink r:id="h1" ref="B2"/><hyperlink r:id="h2" ref="B3"/></hyperlinks></worksheet>')
    zip.file('xl/worksheets/_rels/sheet1.xml.rels', `<Relationships><Relationship Id="h1" Type="hl" Target="${doc(1)}" TargetMode="External"/><Relationship Id="h2" Type="hl" Target="${doc(2)}" TargetMode="External"/></Relationships>`)
    const xlsx = await zip.generateAsync({ type: 'nodebuffer' })
    const send = (who: Who, body: Buffer) => request(app).post(`/api/projects/${K}/docs/import/sheet-file?name=Pages.xlsx`).set(...auth(who)).set('Content-Type', 'application/octet-stream').send(body)
    const before = await prisma.pmFile.count()
    const r = await send(w.itadMember, xlsx).expect(200)
    expect(r.body.name).toBe('Pages')
    expect(r.body.tabs).toHaveLength(1)
    expect(r.body.tabs[0]).toMatchObject({ name: 'Site', pages: 2, sections: 2, withDoc: 2, reviewed: 2 })
    expect(r.body.tabs[0].rows.map((x: { kind: string; name: string; section: string | null }) => `${x.kind}:${x.name}:${x.section ?? ''}`)).toEqual(['SECTION:SERVICES:', 'PAGE:ITAD:SERVICES', 'PAGE:Buyback:SERVICES', 'SECTION:BLOG:'])
    expect(r.body.tabs[0].rows[1]).toMatchObject({ docUrl: doc(1), googleDoc: true, reviewed: true })
    expect(await prisma.pmFile.count()).toBe(before)
    await send(w.itadMember, Buffer.from('name,link')).expect(415)
    await send(w.inventoryMember, xlsx).expect(403)
    await send(w.leadgenLead, xlsx).expect(404)
    // An address that is not a Google file is refused before anything is fetched.
    await post(w.itadMember, `/api/projects/${K}/docs/import/sheet`, { url: 'https://example.com/spreadsheets/d/not-google-at-all-1234567890' }).expect(422)
    await post(w.itadMember, `/api/projects/${K}/docs/import/google-doc`, { url: 'http://169.254.169.254/latest/meta-data/iam/security' }).expect(422)
    await post(w.inventoryMember, `/api/projects/${K}/docs/import/google-doc`, { url: doc(1) }).expect(403)
  })

  it('a page brought in gets its text as its first version, with its meta title and page address', async () => {
    const made = await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Imported page', imported: true, metaTitle: 'Old title', pageUrl: 'https://example.com/itad' }).expect(201)
    const fid = made.body.file.id as string
    // The text arrives a moment later (its pictures need the page to exist): it is still version 1, "Imported".
    const filled = await request(app).put(`/api/projects/files/${fid}/doc`).set(...auth(w.itadMember)).send({ content: V1, base: '', force: true, imported: true }).expect(200)
    expect(filled.body.revision).toBe(1)
    const open = (await get(w.itadMember, `/api/projects/files/${fid}/doc`).expect(200)).body
    expect(open.doc).toMatchObject({ revision: 1, content: V1, metaTitle: 'Old title', pageUrl: 'https://example.com/itad' })
    expect(open.editing).toBeNull()
    const revs = (await get(w.itadMember, `/api/projects/files/${fid}/doc/revisions`).expect(200)).body.revisions
    expect(revs).toHaveLength(1)
    expect(revs[0]).toMatchObject({ number: 1, kind: 'IMPORT', label: 'Imported' })
    // The first real change is version 2, so "what changed" shows it against the imported text.
    const next = await save(w.itadMember, fid, V2)
    expect(next.status).toBe(200)
    expect(next.body.revision).toBe(2)
    // Someone else cannot slip text into another person's import.
    const other = await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Imported page two', imported: true }).expect(201)
    const forced = await request(app).put(`/api/projects/files/${other.body.file.id}/doc`).set(...auth(w.itadLead)).send({ content: V1, base: '', force: true, imported: true }).expect(200)
    expect(forced.body.revision).toBe(2)
  })

  it('deleting a document for good removes its pictures from the disk', async () => {
    const stored = (await prisma.pmDocImage.findUniqueOrThrow({ where: { id: imageId } })).storedName
    await fs.access(path.join(FILES_DIR, stored))
    await request(app).delete(`/api/projects/files/${id}`).set(...auth(w.itadMember)).expect(204)
    await get(w.itadMember, `/api/projects/files/${id}/doc`).expect(200)
    expect((await save(w.itadMember, id, V1, { force: true })).status).toBe(403)
    await request(app).delete(`/api/projects/files/trash/${id}`).set(...auth(w.itadLead)).expect(204)
    await expect(fs.access(path.join(FILES_DIR, stored))).rejects.toThrow()
    expect(await prisma.pmDoc.count({ where: { fileId: id } })).toBe(0)
    expect(await prisma.pmDocRevision.count({ where: { fileId: id } })).toBe(0)
    // What happened stays on record for the reports, without the file.
    expect(await prisma.pmFileEvent.count({ where: { fileName: 'Home page copy', fileId: null } })).toBeGreaterThan(5)
  })

  it('switched off: documents and the Content tab are closed, and nothing is lost', async () => {
    const keep = (await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Kept', content: V1 }).expect(201)).body.file.id
    await setCompanyFlag('project-docs', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    await get(w.itadMember, `/api/projects/files/${keep}/doc`).expect(404)
    await get(w.itadMember, `/api/projects/${K}/content`).expect(404)
    await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'No' }).expect(404)
    await setCompanyFlag('project-docs', HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
    expect((await get(w.itadMember, `/api/projects/files/${keep}/doc`).expect(200)).body.doc.content).toEqual(V1)
  })
})

// Whoever sends a page for approval picks the person who approves it.
// Roles here: itadMember writes · inventoryMember (a VIEWER of the project) is asked to approve · itadLead is the admin.
describe('sent to a chosen person for approval', () => {
  let id = ''
  const status = (who: Who, body: object) => post(who, `/api/projects/files/${id}/status`, body)
  const fileFor = async (who: Who) => (await get(who, `/api/projects/files/${id}/doc`).expect(200)).body.file

  it('only the person picked is told, and they may approve it or ask for changes', async () => {
    id = (await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Pricing page', content: V1 }).expect(201)).body.file.id
    const adminsBefore = (await notes(w.itadLead, 'FILE_REVIEW_REQUESTED')).length
    const sent = await status(w.itadMember, { status: 'IN_REVIEW', note: 'Please read the prices', reviewerId: w.inventoryMember.id }).expect(200)
    expect(sent.body.file).toMatchObject({ status: 'IN_REVIEW', reviewer: { id: w.inventoryMember.id }, canApprove: false })
    const asked = (await notes(w.inventoryMember, 'FILE_REVIEW_REQUESTED')).filter((n) => n.link?.endsWith(id))
    expect(asked).toHaveLength(1)
    expect(asked[0].title).toContain('to you for approval')
    expect(asked[0].body).toContain('Please read the prices')
    // The project admins are not told: it was sent to one person.
    expect(await notes(w.itadLead, 'FILE_REVIEW_REQUESTED')).toHaveLength(adminsBefore)
    const theirs = await fileFor(w.inventoryMember)
    expect(theirs.canApprove).toBe(true)
    expect(theirs.statusChoices).toEqual(expect.arrayContaining(['APPROVED', 'CHANGES']))
    // Asked to approve is not more than that: a viewer cannot take the status away.
    await status(w.inventoryMember, { status: null }).expect(403)
    // An admin can still step in; another member cannot.
    expect((await fileFor(w.itadLead)).canApprove).toBe(true)
    await status(w.itadMember, { status: 'APPROVED' }).expect(403)
    const events = (await get(w.itadMember, `/api/projects/files/${id}/events`).expect(200)).body.events as { type: string; data: { toId?: string } }[]
    expect(events.find((e) => e.type === 'SUBMITTED')?.data.toId).toBe(w.inventoryMember.id)
  })

  it('refuses yourself, someone outside the project and someone who does not exist', async () => {
    const fresh = (await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'About page', content: V1 }).expect(201)).body.file.id
    const send = (reviewerId: string) => post(w.itadMember, `/api/projects/files/${fresh}/status`, { status: 'IN_REVIEW', reviewerId })
    expect((await send(w.itadMember.id).expect(422)).body.error).toContain('someone else')
    await send(w.leadgenLead.id).expect(422)
    await send('nobodywiththisid').expect(422)
    expect((await get(w.itadMember, `/api/projects/files/${fresh}/doc`).expect(200)).body.file.status).toBeNull()
  })

  it('asked for changes, it goes back to the writer and waits for nobody', async () => {
    const back = await status(w.inventoryMember, { status: 'CHANGES', note: 'The second price is wrong' }).expect(200)
    expect(back.body.file).toMatchObject({ status: 'CHANGES', reviewer: null, canApprove: false })
    const told = (await notes(w.itadMember, 'FILE_REVIEWED')).filter((n) => n.link?.endsWith(id))
    expect(told.map((n) => n.title).join(' ')).toContain('asked for changes')
    // It no longer waits for them, so they cannot approve it now.
    await status(w.inventoryMember, { status: 'APPROVED' }).expect(403)
  })

  it('sent to someone else while it waits, the first person can no longer approve it', async () => {
    await status(w.itadMember, { status: 'IN_REVIEW', reviewerId: w.inventoryMember.id }).expect(200)
    const moved = await status(w.itadMember, { status: 'IN_REVIEW', reviewerId: w.itadLead.id }).expect(200)
    expect(moved.body.file).toMatchObject({ status: 'IN_REVIEW', reviewer: { id: w.itadLead.id } })
    await status(w.inventoryMember, { status: 'APPROVED' }).expect(403)
    expect((await fileFor(w.inventoryMember)).canApprove).toBe(false)
    await status(w.itadMember, { status: 'IN_REVIEW', reviewerId: w.inventoryMember.id }).expect(200)
  })

  it('approved by the person picked: their name is kept, the writer is told, and their say ends there', async () => {
    const ok = await status(w.inventoryMember, { status: 'APPROVED', note: 'Good to go' }).expect(200)
    expect(ok.body.file).toMatchObject({ status: 'APPROVED', approvedBy: { id: w.inventoryMember.id }, reviewer: null, doc: { approvedRevision: 1 } })
    const told = (await notes(w.itadMember, 'FILE_REVIEWED')).filter((n) => n.link?.endsWith(id))
    expect(told.map((n) => n.title).join(' ')).toContain('approved')
    await status(w.inventoryMember, { status: 'DRAFT' }).expect(403)
    expect((await fileFor(w.inventoryMember)).canApprove).toBe(false)
  })

  it('someone who cannot open the locked folder it is in cannot be picked', async () => {
    const made = (await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Private plan', content: V1 }).expect(201)).body.file
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: true, userIds: [w.itadMember.id] }).expect(204)
    const no = await post(w.itadMember, `/api/projects/files/${made.id}/status`, { status: 'IN_REVIEW', reviewerId: w.inventoryMember.id }).expect(422)
    expect(no.body.error).toContain('cannot open')
    await post(w.itadMember, `/api/projects/files/${made.id}/status`, { status: 'IN_REVIEW', reviewerId: w.itadLead.id }).expect(200)
    await request(app).put(`/api/projects/files/folders/${made.folderId}/access`).set(...auth(w.itadLead)).send({ locked: false, userIds: [] }).expect(204)
  })

  it('sent without a person (older screens, Metra), the project admins are told as before', async () => {
    const plain = (await post(w.itadMember, `/api/projects/${K}/docs`, { name: 'Contact page', content: V1 }).expect(201)).body.file.id
    const before = (await notes(w.itadLead, 'FILE_REVIEW_REQUESTED')).length
    const sent = await post(w.itadMember, `/api/projects/files/${plain}/status`, { status: 'IN_REVIEW' }).expect(200)
    expect(sent.body.file).toMatchObject({ status: 'IN_REVIEW', reviewer: null })
    expect(await notes(w.itadLead, 'FILE_REVIEW_REQUESTED')).toHaveLength(before + 1)
  })
})

// Clearing pages away: every member who may write moves a page to the Trash, not only whoever wrote it.
describe('deleting pages', () => {
  const T = 'TIDY'
  const del = (who: Who, id: string) => request(app).delete(`/api/projects/files/${id}`).set(...auth(who))
  const newPage = async (who: Who, name: string) => (await post(who, `/api/projects/${T}/docs`, { name, content: V1 }).expect(201)).body.file as { id: string; folderId: string }
  const inContent = async (who: Who, id: string) => ((await get(who, `/api/projects/${T}/content`).expect(200)).body.sections as { pages: { id: string; canDelete: boolean }[] }[]).flatMap((s) => s.pages).find((p) => p.id === id)
  const inTrash = async (who: Who, id: string) => ((await get(who, `/api/projects/${T}/files/trash`).expect(200)).body.items as { id: string; canRestore: boolean; canPurge: boolean }[]).find((t) => t.id === id)

  beforeAll(async () => {
    // itadLead = project ADMIN · itadMember and inventoryLead = MEMBER · inventoryMember = VIEWER · leadgenLead = not in it
    await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({
      name: 'Tidy site', key: T,
      members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryLead.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }],
    }).expect(201)
  })

  it('a member moves a page someone else wrote to the Trash; a viewer and an outsider do not', async () => {
    const copy = await newPage(w.itadMember, 'Home page copy (2)')
    expect((await inContent(w.inventoryLead, copy.id))?.canDelete).toBe(true)
    expect((await inContent(w.itadLead, copy.id))?.canDelete).toBe(true)
    expect((await inContent(w.inventoryMember, copy.id))?.canDelete).toBe(false)
    const viewer = await del(w.inventoryMember, copy.id).expect(403)
    expect(viewer.body.error).toBe('Viewers of a project cannot delete its pages')
    await del(w.leadgenLead, copy.id).expect(404)

    const before = (await notes(w.itadMember, 'FILE_CHANGED')).length
    await del(w.inventoryLead, copy.id).expect(204)
    expect((await prisma.pmFile.findUniqueOrThrow({ where: { id: copy.id } })).deletedById).toBe(w.inventoryLead.id)
    expect(await inContent(w.itadMember, copy.id)).toBeUndefined()
    // Whoever wrote it hears of it, once, and the one who deleted it is not told about their own doing.
    const told = await notes(w.itadMember, 'FILE_CHANGED')
    expect(told).toHaveLength(before + 1)
    expect(told[told.length - 1]).toMatchObject({ actorId: w.inventoryLead.id, link: `/app/projects/${T}?view=files` })
    expect(told[told.length - 1].title).toContain('moved "Home page copy (2)" to the Trash')
    expect((await notes(w.inventoryLead, 'FILE_CHANGED')).filter((n) => n.title.includes('Home page copy (2)'))).toHaveLength(0)
    await del(w.inventoryLead, copy.id).expect(204) // asked twice: nothing more happens
    expect(await notes(w.itadMember, 'FILE_CHANGED')).toHaveLength(before + 1)
  })

  it('it comes back by whoever deleted it, whoever wrote it or a project admin; for good stays with the admins', async () => {
    const page = await newPage(w.itadMember, 'Services')
    const third = await newPage(w.itadLead, 'About us')
    await del(w.inventoryLead, page.id).expect(204)
    await del(w.inventoryLead, third.id).expect(204)
    expect(await inTrash(w.inventoryLead, page.id)).toMatchObject({ canRestore: true, canPurge: false }) // deleted it
    expect(await inTrash(w.itadMember, page.id)).toMatchObject({ canRestore: true, canPurge: false }) // wrote it
    expect(await inTrash(w.itadMember, third.id)).toMatchObject({ canRestore: false, canPurge: false }) // neither
    expect(await inTrash(w.itadLead, page.id)).toMatchObject({ canRestore: true, canPurge: true })
    await request(app).delete(`/api/projects/files/trash/${page.id}`).set(...auth(w.inventoryLead)).expect(403)
    await request(app).delete(`/api/projects/files/trash/${page.id}`).set(...auth(w.itadMember)).expect(403)
    const no = await post(w.itadMember, `/api/projects/files/trash/${third.id}/restore`).expect(403)
    expect(no.body.error).toContain('the person who wrote it')
    await post(w.inventoryMember, `/api/projects/files/trash/${page.id}/restore`).expect(403)
    await post(w.itadMember, `/api/projects/files/trash/${page.id}/restore`).expect(204)
    expect((await inContent(w.inventoryLead, page.id))?.canDelete).toBe(true)
    await post(w.inventoryLead, `/api/projects/files/trash/${third.id}/restore`).expect(204)
  })

  it('a link or an uploaded file stays with whoever added it and the project admins', async () => {
    const link = (await post(w.itadMember, `/api/projects/${T}/files/links`, { url: 'https://example.com/brief', name: 'The brief', folderId: null }).expect(201)).body.file
    const no = await del(w.inventoryLead, link.id).expect(403)
    expect(no.body.error).toBe('Only the person who added this or a project admin can delete it')
    await del(w.itadMember, link.id).expect(204)
  })

  it('a page behind a lock is deleted only by someone the lock is open to, and nobody is sent its name', async () => {
    const secret = await newPage(w.itadMember, 'Price list 2027')
    const access = (userIds: string[], locked = true) => request(app).put(`/api/projects/files/folders/${secret.folderId}/access`).set(...auth(w.itadLead)).send({ locked, userIds }).expect(204)
    await access([w.itadMember.id])
    await del(w.inventoryLead, secret.id).expect(404)
    await access([w.itadMember.id, w.inventoryLead.id])
    const before = (await notes(w.itadMember, 'FILE_CHANGED')).length
    await del(w.inventoryLead, secret.id).expect(204)
    expect(await notes(w.itadMember, 'FILE_CHANGED')).toHaveLength(before)
    await access([], false)
  })

  it('a page handed to someone: its task leaves the board with it and they are told', async () => {
    const page = await newPage(w.itadMember, 'Contact page')
    await post(w.itadMember, `/api/projects/files/${page.id}/assign`, { userId: w.itadLead.id }).expect(200)
    const task = await prisma.pmTask.findFirstOrThrow({ where: { fileId: page.id } })
    expect(task.deletedAt).toBeNull()
    const before = (await notes(w.itadLead, 'FILE_CHANGED')).length
    await del(w.inventoryLead, page.id).expect(204)
    expect((await prisma.pmTask.findUniqueOrThrow({ where: { id: task.id } })).deletedAt).not.toBeNull()
    expect(await notes(w.itadLead, 'FILE_CHANGED')).toHaveLength(before + 1)
  })

  it('nothing is deleted from an archived project', async () => {
    const page = await newPage(w.itadMember, 'Blog one')
    await request(app).post(`/api/projects/${T}/archive`).set(...auth(w.superAdmin)).send({ archived: true }).expect(200)
    expect((await inContent(w.inventoryLead, page.id))?.canDelete).toBe(false)
    const no = await del(w.inventoryLead, page.id).expect(403)
    expect(no.body.error).toBe('This project is archived, so nothing in it can be deleted')
    await del(w.itadMember, page.id).expect(403)
  })
})
