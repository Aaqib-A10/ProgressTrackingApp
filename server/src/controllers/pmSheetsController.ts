import type { Response } from 'express'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../lib/prisma'
import type { AuthedRequest } from '../middleware/auth'
import { HttpError, loadProjectCtx, type ProjectCtx } from '../lib/pm/access'
import { parse, viewer } from '../lib/pm/http'
import { isOn } from '../lib/flags'
import { recordActivity } from '../lib/audit'
import { fetchGoogle, googleId } from '../lib/pm/docImport'
import {
  SHEETS_PER_PROJECT, SHEET_EDITING_MS, SHEET_TRASH_DAYS, SheetError, blankWorkbook, cleanSheetName, cleanWorkbook, keepVersion, saveSheet, sheetEditingNow, trashDaysLeft,
  type CleanSheet,
} from '../lib/pm/sheets'

/**
 * /api/projects/:key/sheets and /api/projects/workbooks/:id/* — the spreadsheets of a project (its Sheets tab).
 * lib/pm/sheets.ts has the rules. Everyone in the project opens every sheet; members and project admins
 * write; viewers, and everyone in an archived project, read.
 */

const PERSON = { select: { id: true, name: true } } as const
const META = {
  id: true, projectId: true, name: true, revision: true, bytes: true, tabs: true, cells: true, createdAt: true, updatedAt: true, deletedAt: true,
  createdById: true, updatedById: true, editingById: true, editingAt: true, deletedById: true,
  createdBy: PERSON, updatedBy: PERSON, editingBy: PERSON, deletedBy: PERSON,
} as const
type Meta = Prisma.PmSheetGetPayload<{ select: typeof META }>

async function sheetsOn(companyId: string): Promise<void> {
  if (!(await isOn('project-sheets', companyId))) throw new HttpError(404, 'Sheets are switched off for this company')
}

/** A SheetError is the person's to put right (422), not a crash. */
async function sheetErrors<T>(fn: () => Promise<T> | T): Promise<T> {
  try { return await fn() } catch (e) { if (e instanceof SheetError) throw new HttpError(422, e.message); throw e }
}

const mayWrite = (ctx: ProjectCtx): boolean => ctx.canContribute && ctx.project.status === 'ACTIVE'
const whyNot = (ctx: ProjectCtx, what: string): string => (ctx.project.status !== 'ACTIVE' ? 'This project is archived' : `Viewers cannot ${what}`)
/** For good: whoever made the sheet, and the project admins. */
const mayPurge = (ctx: ProjectCtx, sheet: { createdById: string }): boolean => ctx.canManage || (mayWrite(ctx) && sheet.createdById === ctx.me.id)

async function projectAccess(req: AuthedRequest): Promise<ProjectCtx> {
  const ctx = await loadProjectCtx(req.params.key, viewer(req))
  await sheetsOn(ctx.project.companyId)
  return ctx
}

/** The sheet and the project it is in, for someone who is in that project (404 otherwise). */
async function sheetAccess(req: AuthedRequest, opts: { trashed?: boolean } = {}): Promise<{ ctx: ProjectCtx; sheet: Meta }> {
  const me = viewer(req)
  const sheet = await prisma.pmSheet.findUnique({ where: { id: String(req.params.id) }, select: META })
  if (!sheet) throw new HttpError(404, 'Sheet not found')
  const ctx = await loadProjectCtx(sheet.projectId, me).catch((e) => { if (e instanceof HttpError && e.status === 404) throw new HttpError(404, 'Sheet not found'); throw e })
  await sheetsOn(ctx.project.companyId)
  if (!!sheet.deletedAt !== !!opts.trashed) throw new HttpError(404, opts.trashed ? 'This sheet is not in the Trash' : 'This sheet is in the Trash')
  return { ctx, sheet }
}

const editingOf = (s: Meta) => (sheetEditingNow(s) ? { by: s.editingBy, at: s.editingAt!.toISOString() } : null)

function sheetOut(s: Meta, ctx: ProjectCtx) {
  const editing = editingOf(s)
  return {
    id: s.id, name: s.name, revision: s.revision, bytes: s.bytes, tabs: s.tabs, cells: s.cells,
    createdAt: s.createdAt.toISOString(), createdBy: s.createdBy, updatedAt: s.updatedAt.toISOString(), updatedBy: s.updatedBy,
    editing: editing && editing.by?.id !== ctx.me.id ? editing : null,
    canWrite: mayWrite(ctx), canDelete: mayWrite(ctx), canPurge: mayPurge(ctx, s),
  }
}
const projectOut = (ctx: ProjectCtx) => ({ id: ctx.project.id, key: ctx.project.key, name: ctx.project.name, status: ctx.project.status })

/** A name nobody else in the project's Sheets has: "Backlinks", "Backlinks (2)" ... */
async function freeName(projectId: string, wanted: string, exceptId?: string): Promise<string> {
  const taken = new Set((await prisma.pmSheet.findMany({ where: { projectId, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } })).map((s) => s.name.toLowerCase()))
  if (!taken.has(wanted.toLowerCase())) return wanted
  for (let n = 2; n < 1000; n++) {
    const tail = ` (${n})`
    const name = `${wanted.slice(0, 200 - tail.length)}${tail}`
    if (!taken.has(name.toLowerCase())) return name
  }
  return `${wanted.slice(0, 180)} (${Date.now()})`
}

const fullWords = (n: number) => `A project takes ${n} sheets at most (the Trash counts). Delete some you no longer need.`

// ---------- The list ----------

/** GET /api/projects/:key/sheets — the project's sheets, the newest change first. */
export async function listSheets(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectAccess(req)
  const [rows, trash] = await Promise.all([
    prisma.pmSheet.findMany({ where: { projectId: ctx.project.id, deletedAt: null }, select: META, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] }),
    prisma.pmSheet.count({ where: { projectId: ctx.project.id, deletedAt: { not: null } } }),
  ])
  res.json({ project: projectOut(ctx), perms: { canAdd: mayWrite(ctx), canManage: ctx.canManage }, sheets: rows.map((s) => sheetOut(s, ctx)), trash, trashDays: SHEET_TRASH_DAYS })
}

const createSchema = z.object({
  name: z.string().trim().min(1, 'Give the sheet a name').max(200),
  /** A workbook read from an Excel or CSV file in the browser. Left out: an empty sheet. */
  data: z.unknown().optional(),
})

/** POST /api/projects/:key/sheets — a new sheet: empty, or with what was read from a file. */
export async function createSheet(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectAccess(req)
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'add sheets'))
  const body = parse(createSchema, req.body)
  const wanted = cleanSheetName(body.name)
  if (!wanted) throw new HttpError(422, 'Give the sheet a name')
  if ((await prisma.pmSheet.count({ where: { projectId: ctx.project.id } })) >= SHEETS_PER_PROJECT) throw new HttpError(409, fullWords(SHEETS_PER_PROJECT))
  const name = await freeName(ctx.project.id, wanted)
  const clean: CleanSheet = await sheetErrors(() => cleanWorkbook(body.data === undefined || body.data === null ? blankWorkbook(name) : body.data))
  const imported = body.data !== undefined && body.data !== null
  const sheet = await prisma.pmSheet.create({
    data: {
      projectId: ctx.project.id, name, data: clean.data as Prisma.InputJsonValue, bytes: clean.bytes, tabs: clean.stats.tabs, cells: clean.stats.cells,
      textContent: clean.stats.text || null, createdById: ctx.me.id, updatedById: ctx.me.id,
    },
    select: META,
  })
  await recordActivity(ctx.me.id, 'CREATE', 'PmSheet', sheet.id, { after: { summary: `${imported ? 'Imported' : 'Made'} the sheet "${name}" in ${ctx.project.key} Sheets` } })
  res.status(201).json({ sheet: sheetOut(sheet, ctx) })
}

const linkSchema = z.object({ url: z.string().trim().min(1, 'Paste the link of the Google Sheet').max(2000) })

/**
 * POST /api/projects/:key/sheets/import/google {url} — a Google Sheet by its link, as the Excel file Google
 * gives for it. Nothing is saved: the browser reads the file like one picked from the computer, then makes
 * the sheet. The Google Sheet has to be shared with "anyone with the link".
 */
const GOOGLE_SHEET_MAX = 15 * 1024 * 1024
export async function importGoogleSheet(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectAccess(req)
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'add sheets'))
  const { url } = parse(linkSchema, req.body)
  const id = googleId(url, 'spreadsheets')
  if (!id) throw new HttpError(422, 'That is not the address of a Google Sheet (it looks like docs.google.com/spreadsheets/d/...)')
  const got = await fetchGoogle('spreadsheets', id)
  if (got.buf.length > GOOGLE_SHEET_MAX) throw new HttpError(413, 'That Google Sheet is too big to bring in (over 15 MB). Split it into smaller sheets in Google first.')
  res.json({ name: got.name ? cleanSheetName(got.name) || null : null, file: got.buf.toString('base64') })
}

// ---------- One sheet ----------

/** GET /api/projects/workbooks/:id — the sheet with its whole workbook, to open in the editor. */
export async function openSheet(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  const row = await prisma.pmSheet.findUnique({ where: { id: sheet.id }, select: { data: true, revision: true } })
  if (!row) throw new HttpError(404, 'Sheet not found')
  res.json({ project: projectOut(ctx), sheet: { ...sheetOut(sheet, ctx), revision: row.revision }, data: row.data })
}

/** GET /api/projects/workbooks/:id/state — small: has it changed, who is working in it (asked every few seconds by an open sheet). */
export async function sheetState(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  const o = sheetOut(sheet, ctx)
  res.json({ revision: o.revision, name: o.name, updatedAt: o.updatedAt, updatedBy: o.updatedBy, editing: o.editing, canWrite: o.canWrite })
}

/** Give the sheet back, if this person still has it. One row by its id, so Metra reads one sheet again and not all of them. */
async function freeSheet(sheetId: string, userId: string): Promise<void> {
  await prisma.pmSheet.update({ where: { id: sheetId, editingById: userId }, data: { editingById: null, editingAt: null }, select: { id: true } }).catch(() => null)
}

const refuseWriter = (res: Response, s: Meta): void => {
  res.status(423).json({ error: `${s.editingBy?.name ?? 'Someone else'} is working in this sheet now`, by: s.editingBy, at: s.editingAt?.toISOString() })
}

const saveSchema = z.object({
  data: z.unknown(),
  /** The version this work started from. */
  base: z.number().int().min(0),
  /** Write over what is there even though it changed meanwhile (what was there is kept as an earlier version). */
  force: z.boolean().optional(),
})

/** PUT /api/projects/workbooks/:id — save the workbook. */
export async function saveSheetNow(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'change sheets'))
  const body = parse(saveSchema, req.body)
  const other = sheetEditingNow(sheet)
  if (other && other !== ctx.me.id) return refuseWriter(res, sheet)
  const clean = await sheetErrors(() => cleanWorkbook(body.data))
  const r = await sheetErrors(() => saveSheet(sheet.id, ctx.me.id, clean, { base: body.base, force: body.force }))
  if (!r.ok) {
    if (r.taken) return refuseWriter(res, (await prisma.pmSheet.findUnique({ where: { id: sheet.id }, select: META })) ?? sheet)
    const by = r.updatedById ? await prisma.user.findUnique({ where: { id: r.updatedById }, select: { id: true, name: true } }) : null
    res.status(409).json({ error: 'This sheet was changed somewhere else since you opened it', by, at: r.updatedAt.toISOString(), revision: r.revision })
    return
  }
  res.json({ revision: r.revision, savedAt: r.savedAt.toISOString(), bytes: r.bytes, tabs: r.tabs, cells: r.cells })
}

const editingSchema = z.object({ take: z.boolean().optional(), stop: z.boolean().optional() })

/** POST /api/projects/workbooks/:id/editing — "I am working in it" (every 30 seconds), take it over, or give it back. */
export async function setSheetEditing(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  const body = parse(editingSchema, req.body ?? {})
  if (body.stop) {
    await freeSheet(sheet.id, ctx.me.id)
    res.json({ ok: true, revision: sheet.revision })
    return
  }
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'change sheets'))
  const other = sheetEditingNow(sheet)
  if (other && other !== ctx.me.id && !body.take) return refuseWriter(res, sheet)
  // Straight to the table: a sign of life every 30 seconds is not a change to the sheet, so Metra is not sent to
  // read the sheet again each time (lib/prisma reports every write made through the models). The time is the
  // server's own clock, written as UTC like every other time in the table.
  // Only while it is free, this person's own, or left alone for too long (two people asking in the same breath:
  // one gets it, the other is told). Taking over asks no question.
  const at = new Date()
  const stale = new Date(at.getTime() - SHEET_EDITING_MS)
  const got = body.take
    ? await prisma.$executeRaw`UPDATE "PmSheet" SET "editingById" = ${ctx.me.id}, "editingAt" = ${at.toISOString()}::timestamp WHERE "id" = ${sheet.id}`
    : await prisma.$executeRaw`UPDATE "PmSheet" SET "editingById" = ${ctx.me.id}, "editingAt" = ${at.toISOString()}::timestamp WHERE "id" = ${sheet.id} AND ("editingById" IS NULL OR "editingById" = ${ctx.me.id} OR "editingAt" IS NULL OR "editingAt" < ${stale.toISOString()}::timestamp)`
  if (!got) return refuseWriter(res, (await prisma.pmSheet.findUnique({ where: { id: sheet.id }, select: META })) ?? sheet)
  if (other && other !== ctx.me.id) await recordActivity(ctx.me.id, 'UPDATE', 'PmSheet', sheet.id, { after: { summary: `Took over the sheet "${sheet.name}" of ${ctx.project.key} Sheets from ${sheet.editingBy?.name ?? 'someone'}` } })
  res.json({ ok: true, revision: sheet.revision })
}

const renameSchema = z.object({ name: z.string().trim().min(1, 'Give the sheet a name').max(200) })

/** PATCH /api/projects/workbooks/:id — rename. */
export async function renameSheet(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'rename sheets'))
  const wanted = cleanSheetName(parse(renameSchema, req.body).name)
  if (!wanted) throw new HttpError(422, 'Give the sheet a name')
  if (wanted === sheet.name) { res.json({ sheet: sheetOut(sheet, ctx) }); return }
  if (wanted.toLowerCase() !== sheet.name.toLowerCase() && (await freeName(ctx.project.id, wanted, sheet.id)) !== wanted) throw new HttpError(409, `This project already has a sheet named "${wanted}"`)
  const saved = await prisma.pmSheet.update({ where: { id: sheet.id }, data: { name: wanted }, select: META })
  await recordActivity(ctx.me.id, 'UPDATE', 'PmSheet', sheet.id, { before: { summary: sheet.name }, after: { summary: `Renamed the sheet "${sheet.name}" to "${wanted}" in ${ctx.project.key} Sheets` } })
  res.json({ sheet: sheetOut(saved, ctx) })
}

/** POST /api/projects/workbooks/:id/copy — a second sheet with the same content ("Copy of ..."). */
export async function copySheet(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'add sheets'))
  if ((await prisma.pmSheet.count({ where: { projectId: ctx.project.id } })) >= SHEETS_PER_PROJECT) throw new HttpError(409, fullWords(SHEETS_PER_PROJECT))
  const from = await prisma.pmSheet.findUnique({ where: { id: sheet.id }, select: { data: true, bytes: true, tabs: true, cells: true, textContent: true } })
  if (!from) throw new HttpError(404, 'Sheet not found')
  const name = await freeName(ctx.project.id, cleanSheetName(`Copy of ${sheet.name}`))
  const made = await prisma.pmSheet.create({
    data: { projectId: ctx.project.id, name, data: from.data as Prisma.InputJsonValue, bytes: from.bytes, tabs: from.tabs, cells: from.cells, textContent: from.textContent, createdById: ctx.me.id, updatedById: ctx.me.id },
    select: META,
  })
  await recordActivity(ctx.me.id, 'CREATE', 'PmSheet', made.id, { after: { summary: `Made "${name}" as a copy of the sheet "${sheet.name}" in ${ctx.project.key} Sheets` } })
  res.status(201).json({ sheet: sheetOut(made, ctx) })
}

// ---------- Trash ----------

/** DELETE /api/projects/workbooks/:id — to the Trash (30 days). */
export async function trashSheet(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'delete sheets'))
  const other = sheetEditingNow(sheet)
  if (other && other !== ctx.me.id) return refuseWriter(res, sheet)
  await prisma.pmSheet.update({ where: { id: sheet.id }, data: { deletedAt: new Date(), deletedById: ctx.me.id, editingById: null, editingAt: null }, select: { id: true } })
  await recordActivity(ctx.me.id, 'DELETE', 'PmSheet', sheet.id, { before: { summary: `Moved the sheet "${sheet.name}" of ${ctx.project.key} Sheets to the Trash` } })
  res.json({ ok: true, days: SHEET_TRASH_DAYS })
}

/** GET /api/projects/:key/sheets/trash — what is in the Trash of the project's Sheets. */
export async function listSheetTrash(req: AuthedRequest, res: Response): Promise<void> {
  const ctx = await projectAccess(req)
  const rows = await prisma.pmSheet.findMany({ where: { projectId: ctx.project.id, deletedAt: { not: null } }, select: META, orderBy: { deletedAt: 'desc' } })
  res.json({
    days: SHEET_TRASH_DAYS,
    items: rows.map((s) => ({
      id: s.id, name: s.name, tabs: s.tabs, cells: s.cells, deletedAt: s.deletedAt!.toISOString(), deletedBy: s.deletedBy, daysLeft: trashDaysLeft(s.deletedAt!),
      canRestore: mayWrite(ctx), canPurge: mayPurge(ctx, s),
    })),
  })
}

/** POST /api/projects/workbooks/:id/restore — back out of the Trash. */
export async function restoreSheet(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req, { trashed: true })
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'put sheets back'))
  const name = await freeName(ctx.project.id, sheet.name, sheet.id)
  const saved = await prisma.pmSheet.update({ where: { id: sheet.id }, data: { deletedAt: null, deletedById: null, name }, select: META })
  await recordActivity(ctx.me.id, 'UPDATE', 'PmSheet', sheet.id, { after: { summary: `Put the sheet "${name}" of ${ctx.project.key} Sheets back from the Trash` } })
  res.json({ sheet: sheetOut(saved, ctx) })
}

/** DELETE /api/projects/workbooks/:id/purge — out of the Trash for good. */
export async function purgeSheet(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req, { trashed: true })
  if (!mayPurge(ctx, sheet)) throw new HttpError(403, 'Only whoever made this sheet, or a project admin, can delete it for good')
  await prisma.pmSheet.delete({ where: { id: sheet.id }, select: { id: true } })
  await recordActivity(ctx.me.id, 'DELETE', 'PmSheet', sheet.id, { before: { summary: `Deleted the sheet "${sheet.name}" of ${ctx.project.key} Sheets for good` } })
  res.json({ ok: true })
}

// ---------- Earlier versions ----------

/** GET /api/projects/workbooks/:id/versions — the earlier versions that were kept, the newest first. */
export async function listSheetVersions(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  const rows = await prisma.pmSheetVersion.findMany({
    where: { sheetId: sheet.id }, orderBy: { createdAt: 'desc' },
    select: { id: true, revision: true, tabs: true, cells: true, bytes: true, savedAt: true, label: true, savedBy: PERSON },
  })
  res.json({
    current: { revision: sheet.revision, tabs: sheet.tabs, cells: sheet.cells, savedAt: sheet.updatedAt.toISOString(), savedBy: sheet.updatedBy },
    versions: rows.map((v) => ({ id: v.id, revision: v.revision, tabs: v.tabs, cells: v.cells, bytes: v.bytes, savedAt: v.savedAt.toISOString(), savedBy: v.savedBy, label: v.label })),
    canRestore: mayWrite(ctx),
  })
}

async function versionOf(sheetId: string, versionId: string) {
  const v = await prisma.pmSheetVersion.findFirst({ where: { id: versionId, sheetId }, select: { id: true, revision: true, data: true, tabs: true, cells: true, savedAt: true, savedBy: PERSON } })
  if (!v) throw new HttpError(404, 'That version is no longer kept')
  return v
}

/** GET /api/projects/workbooks/:id/versions/:versionId — one earlier version, to look at. */
export async function getSheetVersion(req: AuthedRequest, res: Response): Promise<void> {
  const { sheet } = await sheetAccess(req)
  const v = await versionOf(sheet.id, String(req.params.versionId))
  res.json({ id: v.id, revision: v.revision, tabs: v.tabs, cells: v.cells, savedAt: v.savedAt.toISOString(), savedBy: v.savedBy, data: v.data })
}

/** POST /api/projects/workbooks/:id/versions/:versionId/restore — put an earlier version back (what is there now is kept first). */
export async function restoreSheetVersion(req: AuthedRequest, res: Response): Promise<void> {
  const { ctx, sheet } = await sheetAccess(req)
  if (!mayWrite(ctx)) throw new HttpError(403, whyNot(ctx, 'change sheets'))
  const other = sheetEditingNow(sheet)
  if (other && other !== ctx.me.id) return refuseWriter(res, sheet)
  const v = await versionOf(sheet.id, String(req.params.versionId))
  const clean = await sheetErrors(() => cleanWorkbook(v.data))
  await keepVersion({ id: sheet.id, revision: sheet.revision, cells: sheet.cells, updatedById: sheet.updatedById, updatedAt: sheet.updatedAt }, ctx.me.id, { always: true })
  const r = await sheetErrors(() => saveSheet(sheet.id, ctx.me.id, clean, { base: sheet.revision }))
  if (!r.ok) throw new HttpError(409, 'This sheet was changed just now. Open it again and try once more.')
  // Putting a version back is not "working in it": the sheet is free for whoever opens it next.
  await freeSheet(sheet.id, ctx.me.id)
  await recordActivity(ctx.me.id, 'UPDATE', 'PmSheet', sheet.id, { after: { summary: `Put the sheet "${sheet.name}" of ${ctx.project.key} Sheets back to how it was on ${v.savedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC` } })
  res.json({ revision: r.revision, savedAt: r.savedAt.toISOString() })
}
