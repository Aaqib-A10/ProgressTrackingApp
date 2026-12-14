import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import request from 'supertest'
import { app, prisma, auth, seedWorld, type SeededWorld } from './helpers'
import { setCompanyFlag, resetFlagCache } from '../lib/flags'
import { HOME_COMPANY_ID } from '../lib/company'
import { SHEET_MAX_BYTES, purgeOldSheetTrash } from '../lib/pm/sheets'
import { projectContents } from '../lib/pm/deleteProject'
import { SOURCES } from '../lib/metra/sources'

// Sheets of a project: spreadsheets kept whole, one writer at a time, earlier versions, a 30-day Trash.
//
// Roles:  itadLead = project ADMIN  ·  itadMember = MEMBER (makes the sheet)
//         inventoryMember = VIEWER  ·  leadgenLead = not in the project

let w: SeededWorld
const K = 'LINKS'
type Who = SeededWorld['itadMember']

const get = (who: Who, url: string) => request(app).get(url).set(...auth(who))
const post = (who: Who, url: string, body?: object) => request(app).post(url).set(...auth(who)).send(body ?? {})
const put = (who: Who, url: string, body: object) => request(app).put(url).set(...auth(who)).send(body)
const del = (who: Who, url: string) => request(app).delete(url).set(...auth(who))
const one = (id: string) => `/api/projects/workbooks/${id}`

const cell = (v: string | number) => ({ v, t: typeof v === 'number' ? 2 : 1 })
/** A workbook with one tab: a heading row and the rows given. */
const book = (rows: (string | number)[][], extra: object = {}) => ({
  id: '', name: 'x', appVersion: '', locale: 'enUS', styles: {}, sheetOrder: ['s1'],
  sheets: { s1: { id: 's1', name: 'Backlinks', rowCount: 1000, columnCount: 26, cellData: Object.fromEntries([['Site', 'DA', 'Status'], ...rows].map((r, i) => [i, Object.fromEntries(r.map((v, c) => [c, cell(v)]))])) } },
  ...extra,
})

beforeAll(async () => {
  w = await seedWorld()
  await setCompanyFlag('project-sheets', HOME_COMPANY_ID, true, 'test')
  resetFlagCache()
  await request(app).post('/api/projects').set(...auth(w.superAdmin)).send({
    name: 'Link building', key: K,
    members: [{ userId: w.itadLead.id, role: 'ADMIN' }, { userId: w.itadMember.id, role: 'MEMBER' }, { userId: w.inventoryMember.id, role: 'VIEWER' }],
  }).expect(201)
})
afterAll(async () => {
  await setCompanyFlag('project-sheets', HOME_COMPANY_ID, null, 'test')
  await prisma.$disconnect()
})

describe('project sheets', () => {
  let id = ''

  it('a member makes a sheet; a second one of the same name gets a number; viewers and outsiders cannot', async () => {
    const r = await post(w.itadMember, `/api/projects/${K}/sheets`, { name: '  Backlinks  ' }).expect(201)
    id = r.body.sheet.id
    expect(r.body.sheet).toMatchObject({ name: 'Backlinks', revision: 1, tabs: 1, cells: 0, canWrite: true, canDelete: true, canPurge: true, editing: null })
    const again = await post(w.itadMember, `/api/projects/${K}/sheets`, { name: 'backlinks' }).expect(201)
    expect(again.body.sheet.name).toBe('backlinks (2)')
    await post(w.inventoryMember, `/api/projects/${K}/sheets`, { name: 'Mine' }).expect(403)
    await post(w.leadgenLead, `/api/projects/${K}/sheets`, { name: 'Mine' }).expect(404)
    await post(w.itadMember, `/api/projects/${K}/sheets`, { name: '   ' }).expect(422)

    const list = await get(w.inventoryMember, `/api/projects/${K}/sheets`).expect(200)
    expect(list.body.perms).toEqual({ canAdd: false, canManage: false })
    expect(list.body.sheets.map((s: { name: string }) => s.name).sort()).toEqual(['Backlinks', 'backlinks (2)'])
    await get(w.leadgenLead, `/api/projects/${K}/sheets`).expect(404)

    const open = await get(w.inventoryMember, one(id)).expect(200)
    expect(open.body.sheet.canWrite).toBe(false)
    expect(open.body.data.sheets['sheet-1'].name).toBe('Sheet1')
    await get(w.leadgenLead, one(id)).expect(404)
    await get(w.leadgenLead, `${one(id)}/state`).expect(404)
  })

  it('saving keeps the whole workbook, counts it, and reads its words out; a viewer cannot save', async () => {
    const r = await put(w.itadMember, one(id), { data: book([['acme.com', 55, 'Live'], ['example.org', 12, 'Pending']]), base: 1 }).expect(200)
    expect(r.body).toMatchObject({ revision: 2, tabs: 1, cells: 9 })
    const row = await prisma.pmSheet.findUniqueOrThrow({ where: { id } })
    expect(row.textContent).toContain('Tab "Backlinks":')
    expect(row.textContent).toContain('Columns (row 1): Site | DA | Status')
    expect(row.textContent).toContain('Row 2: Site: acme.com | DA: 55 | Status: Live')
    expect(row.editingById).toBe(w.itadMember.id)
    const open = await get(w.itadMember, one(id)).expect(200)
    expect(open.body.data.sheets.s1.cellData['1']['0'].v).toBe('acme.com')
    expect(open.body.sheet.editing).toBeNull() // it is me
    await put(w.inventoryMember, one(id), { data: book([]), base: 2 }).expect(403)
    await put(w.leadgenLead, one(id), { data: book([]), base: 2 }).expect(404)
  })

  it('one writer at a time: someone else is refused with the name, can take over, and then the first one is refused', async () => {
    const st = await get(w.itadLead, `${one(id)}/state`).expect(200)
    expect(st.body).toMatchObject({ revision: 2, canWrite: true, editing: { by: { id: w.itadMember.id } } })
    const no = await put(w.itadLead, one(id), { data: book([['x.com', 1, 'New']]), base: 2 }).expect(423)
    expect(no.body.by.id).toBe(w.itadMember.id)
    await post(w.itadLead, `${one(id)}/editing`).expect(423)
    await del(w.itadLead, one(id)).expect(423)
    await post(w.inventoryMember, `${one(id)}/editing`, { take: true }).expect(403)

    await post(w.itadLead, `${one(id)}/editing`, { take: true }).expect(200)
    const back = await put(w.itadMember, one(id), { data: book([['mine.com', 2, 'New']]), base: 2 }).expect(423)
    expect(back.body.by.id).toBe(w.itadLead.id)
    const r = await put(w.itadLead, one(id), { data: book([['acme.com', 55, 'Live'], ['x.com', 1, 'New']]), base: 2 }).expect(200)
    expect(r.body.revision).toBe(3)
    // What the member had saved was someone else's work about to be written over: it was kept.
    const versions = await get(w.itadMember, `${one(id)}/versions`).expect(200)
    expect(versions.body.versions.map((v: { revision: number }) => v.revision)).toEqual([2])
    expect(versions.body.versions[0].savedBy.id).toBe(w.itadMember.id)

    await post(w.itadLead, `${one(id)}/editing`, { stop: true }).expect(200)
    expect((await get(w.itadMember, `${one(id)}/state`).expect(200)).body.editing).toBeNull()
    // A sign of life older than 90 seconds no longer holds the sheet.
    await prisma.pmSheet.update({ where: { id }, data: { editingById: w.itadLead.id, editingAt: new Date(Date.now() - 91_000) } })
    await post(w.itadMember, `${one(id)}/editing`).expect(200)
  })

  it('two people asking for a free sheet in the same breath: one gets it and the other is told who; another company sees nothing of it', async () => {
    await post(w.itadMember, `${one(id)}/editing`, { stop: true }).expect(200)
    const [a, b] = await Promise.all([post(w.itadMember, `${one(id)}/editing`), post(w.itadLead, `${one(id)}/editing`)])
    expect([a.status, b.status].sort()).toEqual([200, 423])
    const winner = a.status === 200 ? w.itadMember : w.itadLead
    expect((a.status === 423 ? a : b).body.by.id).toBe(winner.id)
    // As it was, for what follows: the member has the sheet.
    await post(winner, `${one(id)}/editing`, { stop: true }).expect(200)
    await post(w.itadMember, `${one(id)}/editing`).expect(200)

    const O = 'sheets-other-co'
    await prisma.company.deleteMany({ where: { id: O } })
    await prisma.company.create({ data: { id: O, name: 'Other Sheets Co', slug: O, status: 'ACTIVE', plan: 'business', timeZone: 'UTC' } })
    const boss = await prisma.user.create({ data: { companyId: O, name: 'Other Boss', email: 'other.boss@othersheets.local.test', role: 'SUPER_ADMIN', status: 'ACTIVE', isActive: true } })
    await get(boss, `/api/projects/${K}/sheets`).expect(404)
    await get(boss, one(id)).expect(404)
    await get(boss, `${one(id)}/state`).expect(404)
    await get(boss, `${one(id)}/versions`).expect(404)
    await put(boss, one(id), { data: book([['theirs.com', 1, 'x']]), base: 3, force: true }).expect(404)
    await post(boss, `${one(id)}/editing`, { take: true }).expect(404)
    await post(boss, `${one(id)}/copy`).expect(404)
    await del(boss, one(id)).expect(404)
    expect((await prisma.pmSheet.findUniqueOrThrow({ where: { id }, select: { revision: true, deletedAt: true, editingById: true } }))).toEqual({ revision: 3, deletedAt: null, editingById: w.itadMember.id })
    await prisma.company.delete({ where: { id: O } })
  })

  it('a save that started from an older version is refused and says who changed it; "keep mine" writes over and keeps theirs', async () => {
    const stale = await put(w.itadMember, one(id), { data: book([['old.com', 1, 'Old']]), base: 2 }).expect(409)
    expect(stale.body).toMatchObject({ revision: 3, by: { id: w.itadLead.id } })
    expect((await prisma.pmSheet.findUniqueOrThrow({ where: { id } })).revision).toBe(3)
    const forced = await put(w.itadMember, one(id), { data: book([['old.com', 1, 'Old']]), base: 2, force: true }).expect(200)
    expect(forced.body.revision).toBe(4)
    const versions = await get(w.itadMember, `${one(id)}/versions`).expect(200)
    expect(versions.body.versions.map((v: { revision: number }) => v.revision)).toEqual([3, 2])
    expect(versions.body.current).toMatchObject({ revision: 4, savedBy: { id: w.itadMember.id } })
  })

  it('an earlier version can be looked at and put back; what was there is kept first; a viewer only looks', async () => {
    const versions = (await get(w.inventoryMember, `${one(id)}/versions`).expect(200)).body
    expect(versions.canRestore).toBe(false)
    const v2 = versions.versions.find((v: { revision: number }) => v.revision === 2)
    const got = await get(w.inventoryMember, `${one(id)}/versions/${v2.id}`).expect(200)
    expect(got.body.data.sheets.s1.cellData['2']['0'].v).toBe('example.org')
    await post(w.inventoryMember, `${one(id)}/versions/${v2.id}/restore`).expect(403)
    await get(w.itadMember, `${one(id)}/versions/nope`).expect(404)
    // A version belongs to its own sheet: it is not read or put back through another one.
    const other = (await get(w.itadMember, `/api/projects/${K}/sheets`).expect(200)).body.sheets.find((s: { name: string }) => s.name === 'backlinks (2)')
    await get(w.itadMember, `${one(other.id)}/versions/${v2.id}`).expect(404)
    await post(w.itadMember, `${one(other.id)}/versions/${v2.id}/restore`).expect(404)

    const r = await post(w.itadMember, `${one(id)}/versions/${v2.id}/restore`).expect(200)
    expect(r.body.revision).toBe(5)
    const open = await get(w.itadLead, one(id)).expect(200)
    expect(open.body.data.sheets.s1.cellData['2']['0'].v).toBe('example.org')
    expect(open.body.sheet.editing).toBeNull() // putting a version back is not working in it
    const after = (await get(w.itadMember, `${one(id)}/versions`).expect(200)).body.versions.map((v: { revision: number }) => v.revision)
    expect(after).toEqual([4, 3, 2])
  })

  it('what cannot be kept is refused in words, and a link that would run code is emptied', async () => {
    await put(w.itadMember, one(id), { data: 'nope', base: 5 }).expect(422)
    await put(w.itadMember, one(id), { data: { sheets: {} }, base: 5 }).expect(422)
    await put(w.itadMember, one(id), { data: book([]) }).expect(422)
    const big = await put(w.itadMember, one(id), { data: book([['a'.repeat(SHEET_MAX_BYTES + 10), 1, 'x']]), base: 5 })
    expect([413, 422]).toContain(big.status)
    expect((await prisma.pmSheet.findUniqueOrThrow({ where: { id } })).revision).toBe(5)

    const bad = book([['acme.com', 1, 'x']], { resources: [{ name: 'SHEET_HYPER_LINK_PLUGIN', data: JSON.stringify({ s1: [{ id: 'a', row: 1, column: 0, payload: 'javascript:alert(1)' }] }) }] })
    ;(bad.sheets.s1.cellData as Record<string, Record<string, unknown>>)['1']['0'] = { t: 1, p: { body: { dataStream: 'acme.com\r\n', customRanges: [{ startIndex: 0, endIndex: 7, rangeType: 0, rangeId: 'r1', properties: { url: ' JavaScript:alert(1)' } }] } } }
    await put(w.itadMember, one(id), { data: bad, base: 5 }).expect(200)
    const saved = JSON.stringify((await get(w.itadMember, one(id)).expect(200)).body.data)
    expect(saved.toLowerCase()).not.toContain('javascript:')
    expect(saved).toContain('acme.com')
  })

  it('rename and copy', async () => {
    const r = await request(app).patch(one(id)).set(...auth(w.itadMember)).send({ name: 'Backlinks 2026' }).expect(200)
    expect(r.body.sheet.name).toBe('Backlinks 2026')
    await request(app).patch(one(id)).set(...auth(w.inventoryMember)).send({ name: 'No' }).expect(403)
    const c = await post(w.itadLead, `${one(id)}/copy`).expect(201)
    expect(c.body.sheet).toMatchObject({ name: 'Copy of Backlinks 2026', revision: 1, cells: 6 })
    expect((await get(w.itadLead, one(c.body.sheet.id)).expect(200)).body.data.sheets.s1.cellData['1']['0']).toBeTruthy()
    await post(w.inventoryMember, `${one(id)}/copy`).expect(403)
    await del(w.itadLead, one(c.body.sheet.id)).expect(200)
  })

  it('Metra reads a sheet for the people of its project, and the project counts its sheets', async () => {
    const src = SOURCES.find((s) => s.type === 'PM_SHEET')!
    const project = await prisma.pmProject.findFirstOrThrow({ where: { key: K } })
    const chunks = (await src.build([id])).get(id)!
    expect(chunks.length).toBeGreaterThan(0)
    expect(chunks[0].labels).toEqual([`proj:${project.id}`, 'sa'])
    expect(chunks[0].link).toBe(`/app/projects/${K}/sheets/${id}`)
    expect(chunks.map((c) => c.text).join('\n')).toContain('Site: acme.com')
    expect((await projectContents(project.id)).sheets).toBe(2)
  })

  it('the Trash: deleted sheets can be put back for 30 days; for good only by whoever made it or a project admin', async () => {
    await del(w.inventoryMember, one(id)).expect(403)
    await post(w.itadMember, `${one(id)}/editing`, { stop: true }).expect(200)
    await del(w.itadLead, one(id)).expect(200)
    await get(w.itadMember, one(id)).expect(404)
    expect((await get(w.itadMember, `/api/projects/${K}/sheets`).expect(200)).body.trash).toBe(2)
    const src = SOURCES.find((s) => s.type === 'PM_SHEET')!
    expect((await src.build([id])).get(id)).toEqual([])

    const trash = await get(w.inventoryMember, `/api/projects/${K}/sheets/trash`).expect(200)
    const mine = trash.body.items.find((t: { id: string }) => t.id === id)
    expect(mine).toMatchObject({ name: 'Backlinks 2026', daysLeft: 30, canRestore: false, canPurge: false })
    await post(w.inventoryMember, `${one(id)}/restore`).expect(403)
    // A new sheet took the name meanwhile: the one that comes back gets a number.
    const taken = await post(w.itadLead, `/api/projects/${K}/sheets`, { name: 'Backlinks 2026' }).expect(201)
    const back = await post(w.itadMember, `${one(id)}/restore`).expect(200)
    expect(back.body.sheet.name).toBe('Backlinks 2026 (2)')
    expect((await get(w.itadMember, `${one(id)}/versions`).expect(200)).body.versions.length).toBeGreaterThan(0)

    // The lead's own sheet: the member (not its maker, not an admin) cannot delete it for good.
    await del(w.itadMember, one(taken.body.sheet.id)).expect(200)
    await del(w.itadMember, `${one(taken.body.sheet.id)}/purge`).expect(403)
    await del(w.itadLead, `${one(taken.body.sheet.id)}/purge`).expect(200)
    await del(w.itadLead, `${one(id)}/purge`).expect(404) // not in the Trash

    await del(w.itadMember, one(id)).expect(200)
    await prisma.pmSheet.update({ where: { id }, data: { deletedAt: new Date(Date.now() - 31 * 86_400_000) } })
    expect(await purgeOldSheetTrash()).toBe(1)
    expect(await prisma.pmSheet.findUnique({ where: { id } })).toBeNull()
    expect(await prisma.pmSheetVersion.count({ where: { sheetId: id } })).toBe(0)
  })

  it('a Google link that is not a Google Sheet is refused before anything is fetched', async () => {
    await post(w.itadMember, `/api/projects/${K}/sheets/import/google`, { url: 'https://example.com/spreadsheets/d/abc' }).expect(422)
    await post(w.inventoryMember, `/api/projects/${K}/sheets/import/google`, { url: 'https://docs.google.com/spreadsheets/d/1Example-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/edit' }).expect(403)
  })

  it('an archived project keeps its sheets readable and takes no changes; with the switch off nothing opens', async () => {
    const made = await post(w.itadMember, `/api/projects/${K}/sheets`, { name: 'Keywords', data: book([['seo.com', 3, 'New']]) }).expect(201)
    expect(made.body.sheet).toMatchObject({ cells: 6, revision: 1 })
    await post(w.superAdmin, `/api/projects/${K}/archive`, { archived: true }).expect(200)
    const open = await get(w.itadLead, one(made.body.sheet.id)).expect(200)
    expect(open.body.sheet).toMatchObject({ canWrite: false, canDelete: false })
    await put(w.itadLead, one(made.body.sheet.id), { data: book([]), base: 1 }).expect(403)
    await post(w.itadLead, `/api/projects/${K}/sheets`, { name: 'New' }).expect(403)
    await post(w.superAdmin, `/api/projects/${K}/archive`, { archived: false }).expect(200)

    await setCompanyFlag('project-sheets', HOME_COMPANY_ID, false, 'test')
    resetFlagCache()
    await get(w.itadLead, `/api/projects/${K}/sheets`).expect(404)
    await get(w.itadLead, one(made.body.sheet.id)).expect(404)
    await put(w.itadLead, one(made.body.sheet.id), { data: book([]), base: 1 }).expect(404)
    await setCompanyFlag('project-sheets', HOME_COMPANY_ID, true, 'test')
    resetFlagCache()
  })

  it("the company's data export holds every sheet and every kept version once, read a few at a time", async () => {
    // More than one read's worth (they are read five at a time), each with something in it.
    for (let i = 0; i < 7; i++) {
      const made = await post(w.itadMember, `/api/projects/${K}/sheets`, { name: `Export ${i}`, data: book([[`site-${i}.example`, i, 'Live']]) }).expect(201)
      expect(made.body.sheet.cells).toBeGreaterThan(0)
    }
    const r = await request(app).get('/api/company/export').set(...auth(w.superAdmin)).expect(200)
    const file = JSON.parse(r.text) as { tables: Record<string, { id: string; name?: string; companyId: string }[]> }
    const inDb = (await prisma.pmSheet.findMany({ select: { id: true } })).map((x) => x.id).sort()
    const versionsInDb = (await prisma.pmSheetVersion.findMany({ select: { id: true } })).map((x) => x.id).sort()
    expect(inDb.length).toBeGreaterThan(5)
    expect(file.tables.PmSheet.map((x) => x.id).sort()).toEqual(inDb)
    expect(file.tables.PmSheetVersion.map((x) => x.id).sort()).toEqual(versionsInDb)
    expect(file.tables.PmSheet.filter((x) => /^Export \d$/.test(x.name ?? '')).length).toBe(7)
    expect(r.text).toContain('site-6.example')
  })

  it('a deleted project takes its sheets and their versions with it', async () => {
    const project = await prisma.pmProject.findFirstOrThrow({ where: { key: K } })
    expect(await prisma.pmSheet.count({ where: { projectId: project.id } })).toBeGreaterThan(0)
    const had = await get(w.superAdmin, `/api/projects/${K}/contents`).expect(200)
    expect(had.body.contents.sheets).toBeGreaterThan(0)
    await post(w.superAdmin, `/api/projects/${K}/delete`, { confirm: 'Link building' }).expect(204)
    expect(await prisma.pmProject.findUnique({ where: { id: project.id } })).toBeNull()
    expect(await prisma.pmSheet.count({ where: { projectId: project.id } })).toBe(0)
  })
})
