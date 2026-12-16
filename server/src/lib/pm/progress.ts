import { DateTime } from 'luxon'
import { prisma } from '../prisma'
import { taskMetrics } from './metrics'
import { revisionStats } from './docs'

/**
 * What got done in a period: by person, by project and by section of a project's content.
 * Read from what already happened (tasks finished, time logged, each step a page went through);
 * nobody types these numbers in.
 *
 *   tasks finished   = tasks moved to a Done column in the period (each person assigned gets it)
 *   pages started    = documents begun in the period (ones brought in from old files are not counted)
 *   sent / approved / sent back / published = the steps of the approval flow, counted once a page
 *                      per step in the period, and credited to whoever wrote the page
 *   reviews          = pages the person approved or sent back as the one who checks them
 *   words written    = words added in the person's own sittings in the period
 */

export interface Person { id: string; name: string }
export interface PersonProgress {
  userId: string; name: string
  open: number; overdue: number; tasksDone: number; onTimeRate: number | null; tasksCreated: number; minutes: number
  docsStarted: number; docsSent: number; docsApproved: number; docsSentBack: number; docsLive: number; words: number; reviews: number
}
export interface Totals { tasksDone: number; tasksCreated: number; minutes: number; docsStarted: number; docsSent: number; docsApproved: number; docsSentBack: number; docsLive: number; words: number }
/** `gone`: the page was deleted since (it is still counted, but cannot be opened). `to`: who it was sent to. `note`: what was said with the step. */
export interface PageLine { fileId: string | null; name: string; kind: string; project: { key: string; name: string }; section: string | null; writer: Person | null; by: Person; at: string; gone: boolean; to: string | null; note: string | null }
/** A page someone wrote in during the period: the words added, by whom, and when last. */
export interface WordsLine { fileId: string; name: string; project: { key: string; name: string }; section: string | null; words: number; by: Person[]; at: string; gone: boolean }
export interface TaskLine { code: string; title: string; project: { key: string; name: string }; assignees: Person[]; completedAt: string; dueAt: string | null; onTime: boolean | null }
export type Bucket = 'day' | 'week' | 'month'
export interface SeriesPoint { start: string; label: string; tasksDone: number; docsApproved: number; docsLive: number }

export interface Progress {
  totals: Totals
  onTimeRate: number | null
  bucket: Bucket
  series: SeriesPoint[]
  byPerson: PersonProgress[]
  byProject: { key: string; name: string; color: string; tasksDone: number; minutes: number; docsStarted: number; docsApproved: number; docsLive: number }[]
  bySection: { project: string; projectName: string; section: string; started: number; approved: number; live: number }[]
  published: PageLine[]
  approved: PageLine[]
  /** The pages behind the other numbers, so each number can be opened: begun, sent for approval, sent back, written in. */
  started: PageLine[]
  sent: PageLine[]
  sentBack: PageLine[]
  written: WordsLine[]
  tasks: TaskLine[]
  /** Some word counts were still being worked out when this was read (a very large period): the number is a floor. */
  wordsPartial: boolean
}

const STEPS = ['CREATED', 'SUBMITTED', 'APPROVED', 'CHANGES', 'LIVE'] as const
const LIST_MAX = 500
const WORDS_TO_WORK_OUT = 150

/** The pieces a period is cut into for the chart: days up to two weeks, weeks up to four months, then months. */
export function buckets(from: Date, to: Date, tz: string): { bucket: Bucket; points: { start: DateTime; label: string }[] } {
  const a = DateTime.fromJSDate(from, { zone: tz }).startOf('day')
  const b = DateTime.fromJSDate(to, { zone: tz }).startOf('day')
  const days = Math.round(b.diff(a, 'days').days) + 1
  const bucket: Bucket = days <= 14 ? 'day' : days <= 124 ? 'week' : 'month'
  const points: { start: DateTime; label: string }[] = []
  let cur = bucket === 'day' ? a : bucket === 'week' ? a.startOf('week') : a.startOf('month')
  while (cur <= b && points.length < 400) {
    points.push({ start: cur, label: bucket === 'day' ? cur.toFormat('ccc d') : bucket === 'week' ? `${cur.toFormat('d LLL')}` : cur.toFormat('LLL yyyy') })
    cur = cur.plus(bucket === 'day' ? { days: 1 } : bucket === 'week' ? { weeks: 1 } : { months: 1 })
  }
  return { bucket, points }
}

/** Which piece of the chart a moment falls in. */
export function bucketOf(at: Date, bucket: Bucket, tz: string): string {
  const d = DateTime.fromJSDate(at, { zone: tz })
  return (bucket === 'day' ? d.startOf('day') : bucket === 'week' ? d.startOf('week') : d.startOf('month')).toISODate()!
}

const zero = (): Totals => ({ tasksDone: 0, tasksCreated: 0, minutes: 0, docsStarted: 0, docsSent: 0, docsApproved: 0, docsSentBack: 0, docsLive: 0, words: 0 })

interface Loaded {
  done: { id: string; code: string; title: string; projectId: string; dueAt: Date | null; completedAt: Date; assignees: Person[] }[]
  created: { createdById: string; projectId: string }[]
  time: { userId: string; minutes: number; projectId: string }[]
  events: { type: string; actorId: string; fileId: string | null; fileName: string; fileKind: string; categoryName: string | null; at: Date; projectId: string; imported: boolean; writerId: string | null; gone: boolean; to: string | null; note: string | null }[]
  revisions: { id: string; fileId: string; number: number; authorId: string; added: number | null; projectId: string; savedAt: Date; fileName: string; section: string | null; gone: boolean }[]
}

const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)

async function load(projectIds: string[], from: Date, to: Date, light = false): Promise<Loaded> {
  const inRange = { gte: from, lte: to }
  const [done, created, time, events, revisions] = await Promise.all([
    prisma.pmTask.findMany({
      where: { projectId: { in: projectIds }, deletedAt: null, completedAt: inRange, column: { category: 'DONE' } },
      select: { id: true, code: true, title: true, projectId: true, dueAt: true, completedAt: true, assignees: { select: { user: { select: { id: true, name: true } } } } },
      orderBy: { completedAt: 'desc' },
    }),
    prisma.pmTask.findMany({ where: { projectId: { in: projectIds }, deletedAt: null, createdAt: inRange }, select: { createdById: true, projectId: true } }),
    prisma.pmTimeEntry.findMany({ where: { task: { projectId: { in: projectIds }, deletedAt: null }, startedAt: inRange, minutes: { gt: 0 } }, select: { userId: true, minutes: true, task: { select: { projectId: true } } } }),
    prisma.pmFileEvent.findMany({
      where: { projectId: { in: projectIds }, at: inRange, type: { in: [...STEPS] } },
      select: { type: true, actorId: true, fileId: true, fileName: true, fileKind: true, categoryName: true, at: true, projectId: true, data: true, note: true, file: { select: { uploadedById: true, deletedAt: true } } },
      orderBy: { at: 'desc' },
    }),
    light ? Promise.resolve([]) : prisma.pmDocRevision.findMany({
      where: { file: { projectId: { in: projectIds } }, kind: 'EDIT', savedAt: inRange },
      select: { id: true, fileId: true, number: true, authorId: true, added: true, savedAt: true, file: { select: { projectId: true, name: true, deletedAt: true, category: { select: { name: true } } } } },
    }),
  ])
  return {
    done: done.map((t) => ({ id: t.id, code: t.code, title: t.title, projectId: t.projectId, dueAt: t.dueAt, completedAt: t.completedAt!, assignees: t.assignees.map((a) => a.user) })),
    created,
    time: time.map((t) => ({ userId: t.userId, minutes: t.minutes, projectId: t.task.projectId })),
    events: events.map((e) => ({
      type: e.type, actorId: e.actorId, fileId: e.fileId, fileName: e.fileName, fileKind: e.fileKind, categoryName: e.categoryName, at: e.at, projectId: e.projectId,
      imported: !!(e.data && typeof e.data === 'object' && !Array.isArray(e.data) && (e.data as { imported?: unknown }).imported),
      // Whoever began the page wrote it; a page that was deleted for good is still counted, with no writer.
      writerId: e.file?.uploadedById ?? (e.type === 'CREATED' ? e.actorId : null),
      // Deleted for good, or in the Trash: counted all the same, but there is nothing to open.
      gone: !e.file || !!e.file.deletedAt,
      to: e.data && typeof e.data === 'object' && !Array.isArray(e.data) ? textOf((e.data as { to?: unknown }).to) : null,
      note: textOf(e.note),
    })),
    revisions: revisions.map((r) => ({ id: r.id, fileId: r.fileId, number: r.number, authorId: r.authorId, added: r.added, projectId: r.file.projectId, savedAt: r.savedAt, fileName: r.file.name, section: r.file.category?.name ?? null, gone: !!r.file.deletedAt })),
  }
}

/**
 * One step a page, counted once in the period (a page approved twice in a month is one approved page),
 * keeping the latest time it happened.
 */
function oncePerPage<T extends { type: string; fileId: string | null; fileName: string; projectId: string }>(events: T[], type: string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const e of events) {
    if (e.type !== type) continue
    const k = e.fileId ?? `${e.projectId}|${e.fileName}`
    if (seen.has(k)) continue
    seen.add(k); out.push(e)
  }
  return out
}

/** The headline numbers alone (used for the period before, to say "up" or "down"). */
export async function progressTotals(projectIds: string[], from: Date, to: Date, userId?: string | null): Promise<Totals> {
  const d = await load(projectIds, from, to, true)
  const t = zero()
  const mine = (id: string | null) => !userId || id === userId
  t.tasksDone = d.done.filter((x) => !userId || x.assignees.some((a) => a.id === userId)).length
  t.tasksCreated = d.created.filter((x) => mine(x.createdById)).length
  t.minutes = d.time.filter((x) => mine(x.userId)).reduce((s, x) => s + x.minutes, 0)
  t.docsStarted = oncePerPage(d.events, 'CREATED').filter((e) => !e.imported && mine(e.writerId)).length
  t.docsSent = oncePerPage(d.events, 'SUBMITTED').filter((e) => mine(e.writerId)).length
  t.docsApproved = oncePerPage(d.events, 'APPROVED').filter((e) => mine(e.writerId)).length
  t.docsSentBack = oncePerPage(d.events, 'CHANGES').filter((e) => mine(e.writerId)).length
  t.docsLive = oncePerPage(d.events, 'LIVE').filter((e) => mine(e.writerId)).length
  return t
}

export async function progress(projectIds: string[], from: Date, to: Date, tz: string, userId?: string | null): Promise<Progress> {
  const [d, base, projects] = await Promise.all([
    load(projectIds, from, to),
    taskMetrics(projectIds, from, to),
    prisma.pmProject.findMany({ where: { id: { in: projectIds } }, select: { id: true, key: true, name: true, color: true }, orderBy: { name: 'asc' } }),
  ])
  const projectOf = new Map(projects.map((p) => [p.id, p]))
  const mine = (id: string | null) => !userId || id === userId

  // Words added: worked out once a version and then kept, so only new sittings cost anything here.
  let toWorkOut = WORDS_TO_WORK_OUT
  let wordsPartial = false
  for (const r of d.revisions) {
    if (r.added != null) continue
    if (toWorkOut-- <= 0) { wordsPartial = true; continue }
    r.added = (await revisionStats(r.fileId, r.number)).added
  }

  const started = oncePerPage(d.events, 'CREATED').filter((e) => !e.imported)
  const sent = oncePerPage(d.events, 'SUBMITTED')
  const approvedEv = oncePerPage(d.events, 'APPROVED')
  const sentBack = oncePerPage(d.events, 'CHANGES')
  const live = oncePerPage(d.events, 'LIVE')

  // Everyone who appears anywhere in the period, and everyone with open work now.
  const ids = new Set<string>(base.byMember.map((m) => m.userId))
  for (const t of d.done) for (const a of t.assignees) ids.add(a.id)
  for (const x of d.created) ids.add(x.createdById)
  for (const x of d.time) ids.add(x.userId)
  for (const e of d.events) { ids.add(e.actorId); if (e.writerId) ids.add(e.writerId) }
  for (const r of d.revisions) ids.add(r.authorId)
  const users = await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })
  const nameOf = new Map(users.map((u) => [u.id, u.name]))
  const person = (id: string | null): Person | null => (id && nameOf.has(id) ? { id, name: nameOf.get(id)! } : null)

  const count = <T>(list: T[], who: (x: T) => string | null, id: string) => list.filter((x) => who(x) === id).length
  const byPerson: PersonProgress[] = users.filter((u) => mine(u.id)).map((u) => {
    const m = base.byMember.find((x) => x.userId === u.id)
    return {
      userId: u.id, name: u.name,
      open: m?.open ?? 0, overdue: m?.overdue ?? 0, onTimeRate: m?.onTimeRate ?? null,
      tasksDone: d.done.filter((t) => t.assignees.some((a) => a.id === u.id)).length,
      tasksCreated: count(d.created, (x) => x.createdById, u.id),
      minutes: d.time.filter((x) => x.userId === u.id).reduce((s, x) => s + x.minutes, 0),
      docsStarted: count(started, (e) => e.writerId, u.id),
      docsSent: count(sent, (e) => e.writerId, u.id),
      docsApproved: count(approvedEv, (e) => e.writerId, u.id),
      docsSentBack: count(sentBack, (e) => e.writerId, u.id),
      docsLive: count(live, (e) => e.writerId, u.id),
      words: d.revisions.filter((r) => r.authorId === u.id).reduce((s, r) => s + (r.added ?? 0), 0),
      reviews: d.events.filter((e) => (e.type === 'APPROVED' || e.type === 'CHANGES') && e.actorId === u.id).length,
    }
  }).filter((p) => userId || p.open || p.overdue || p.tasksDone || p.tasksCreated || p.minutes || p.docsStarted || p.docsSent || p.docsApproved || p.docsSentBack || p.docsLive || p.words || p.reviews)
    .sort((a, b) => (b.tasksDone + b.docsLive + b.docsApproved) - (a.tasksDone + a.docsLive + a.docsApproved) || a.name.localeCompare(b.name))

  const doneMine = d.done.filter((t) => !userId || t.assignees.some((a) => a.id === userId))
  const f = <T extends { writerId: string | null }>(list: T[]) => list.filter((e) => mine(e.writerId))
  const totals: Totals = {
    tasksDone: doneMine.length,
    tasksCreated: d.created.filter((x) => mine(x.createdById)).length,
    minutes: d.time.filter((x) => mine(x.userId)).reduce((s, x) => s + x.minutes, 0),
    docsStarted: f(started).length, docsSent: f(sent).length, docsApproved: f(approvedEv).length, docsSentBack: f(sentBack).length, docsLive: f(live).length,
    words: d.revisions.filter((r) => mine(r.authorId)).reduce((s, r) => s + (r.added ?? 0), 0),
  }
  const withDue = doneMine.filter((t) => t.dueAt)
  const onTimeRate = withDue.length ? Math.round((withDue.filter((t) => t.completedAt <= t.dueAt!).length / withDue.length) * 1000) / 10 : null

  const byProject = projects.map((p) => ({
    key: p.key, name: p.name, color: p.color,
    tasksDone: doneMine.filter((t) => t.projectId === p.id).length,
    minutes: d.time.filter((x) => x.projectId === p.id && mine(x.userId)).reduce((s, x) => s + x.minutes, 0),
    docsStarted: f(started).filter((e) => e.projectId === p.id).length,
    docsApproved: f(approvedEv).filter((e) => e.projectId === p.id).length,
    docsLive: f(live).filter((e) => e.projectId === p.id).length,
  }))

  const sections = new Map<string, { project: string; projectName: string; section: string; started: number; approved: number; live: number }>()
  const bump = (list: typeof started, field: 'started' | 'approved' | 'live') => {
    for (const e of f(list)) {
      const p = projectOf.get(e.projectId)
      if (!p) continue
      const section = e.categoryName ?? 'No section'
      const k = `${p.key}|${section.toLowerCase()}`
      if (!sections.has(k)) sections.set(k, { project: p.key, projectName: p.name, section, started: 0, approved: 0, live: 0 })
      sections.get(k)![field] += 1
    }
  }
  bump(started, 'started'); bump(approvedEv, 'approved'); bump(live, 'live')
  const bySection = [...sections.values()].sort((a, b) => a.projectName.localeCompare(b.projectName) || b.live - a.live || b.approved - a.approved || a.section.localeCompare(b.section))

  const line = (e: (typeof live)[number]): PageLine => {
    const p = projectOf.get(e.projectId)
    return { fileId: e.fileId, name: e.fileName, kind: e.fileKind, project: { key: p?.key ?? '', name: p?.name ?? '' }, section: e.categoryName, writer: person(e.writerId), by: person(e.actorId) ?? { id: e.actorId, name: 'Someone' }, at: e.at.toISOString(), gone: e.gone, to: e.to, note: e.note }
  }

  // The pages behind "words written": one line a page, with the words added to it by the people asked about.
  const pages = new Map<string, WordsLine & { ids: Set<string> }>()
  for (const r of d.revisions) {
    if (!mine(r.authorId) || !(r.added && r.added > 0)) continue
    const p = projectOf.get(r.projectId)
    const have = pages.get(r.fileId) ?? { fileId: r.fileId, name: r.fileName, project: { key: p?.key ?? '', name: p?.name ?? '' }, section: r.section, words: 0, by: [], at: r.savedAt.toISOString(), gone: r.gone, ids: new Set<string>() }
    have.words += r.added
    if (r.savedAt.toISOString() > have.at) have.at = r.savedAt.toISOString()
    if (!have.ids.has(r.authorId)) { have.ids.add(r.authorId); const who = person(r.authorId); if (who) have.by.push(who) }
    pages.set(r.fileId, have)
  }
  const written: WordsLine[] = [...pages.values()].map(({ ids: _ids, ...w }) => w).sort((a, b) => b.words - a.words || a.name.localeCompare(b.name))

  const { bucket, points } = buckets(from, to, tz)
  const tally = (dates: Date[]) => { const m = new Map<string, number>(); for (const x of dates) { const k = bucketOf(x, bucket, tz); m.set(k, (m.get(k) ?? 0) + 1) } return m }
  const sDone = tally(doneMine.map((t) => t.completedAt)), sApproved = tally(f(approvedEv).map((e) => e.at)), sLive = tally(f(live).map((e) => e.at))
  const series: SeriesPoint[] = points.map((p) => { const k = p.start.toISODate()!; return { start: k, label: p.label, tasksDone: sDone.get(k) ?? 0, docsApproved: sApproved.get(k) ?? 0, docsLive: sLive.get(k) ?? 0 } })

  return {
    totals, onTimeRate, bucket, series, byPerson, byProject, bySection,
    published: f(live).slice(0, LIST_MAX).map(line),
    approved: f(approvedEv).slice(0, LIST_MAX).map(line),
    started: f(started).slice(0, LIST_MAX).map(line),
    sent: f(sent).slice(0, LIST_MAX).map(line),
    sentBack: f(sentBack).slice(0, LIST_MAX).map(line),
    written: written.slice(0, LIST_MAX),
    tasks: doneMine.slice(0, LIST_MAX).map((t) => {
      const p = projectOf.get(t.projectId)
      return { code: t.code, title: t.title, project: { key: p?.key ?? '', name: p?.name ?? '' }, assignees: t.assignees, completedAt: t.completedAt.toISOString(), dueAt: t.dueAt?.toISOString() ?? null, onTime: t.dueAt ? t.completedAt <= t.dueAt : null }
    }),
    wordsPartial,
  }
}
