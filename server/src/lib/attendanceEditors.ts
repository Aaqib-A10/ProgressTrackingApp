import { prisma } from './prisma'

/**
 * Attendance lock (Dec 2026, asked by the e-commerce team lead): a department may name the people who alone
 * change its people's attendance: check-in and check-out times, breaks, leave and off days, work from home,
 * shifts, and the requests that change them (a missed check-in, work from home, leave). The list is
 * `Department.attendanceEditorIds`; empty means no lock, so team leads and Super Admins work as before.
 * Someone on the list may make these changes for that department's people even when their own active
 * department is another one. Reading attendance is not changed by this.
 */

export type AttendanceLock = { departmentId: string; departmentName: string; editorIds: string[]; editorNames: string[] }

/**
 * The locked departments of the company, each with the named people who can still act (active accounts).
 * A lock only holds for a person while someone other than that person can act on it: with every named
 * person switched off, or with the only named person asking about themselves, the usual rules (team leads,
 * Super Admins) decide, so a request is never stuck with nobody to decide it, nor approved by nobody.
 */
async function lockedDepartments(): Promise<AttendanceLock[]> {
  const depts = await prisma.department.findMany({ where: { NOT: { attendanceEditorIds: { isEmpty: true } } }, select: { id: true, name: true, attendanceEditorIds: true } })
  if (!depts.length) return []
  const people = await prisma.user.findMany({ where: { id: { in: depts.flatMap((d) => d.attendanceEditorIds) }, isActive: true, status: 'ACTIVE' }, select: { id: true, name: true } })
  const nameOf = new Map(people.map((p) => [p.id, p.name]))
  return depts.map((d) => {
    const editorIds = d.attendanceEditorIds.filter((id) => nameOf.has(id))
    return { departmentId: d.id, departmentName: d.name, editorIds, editorNames: editorIds.map((id) => nameOf.get(id)!) }
  })
}

/** Of the locked departments, those that hold for this person (one of their departments, someone else named). */
function locksFor(all: AttendanceLock[], userId: string, deptIds: (string | null)[]): AttendanceLock[] {
  const mine = new Set(deptIds.filter((x): x is string => !!x))
  return all.filter((l) => mine.has(l.departmentId) && l.editorIds.some((id) => id !== userId))
}

/** The locks that hold for a person: their active department and every department they belong to. */
export async function locksOf(userId: string): Promise<AttendanceLock[]> {
  const all = await lockedDepartments()
  if (!all.length) return []
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { departmentId: true, memberships: { select: { departmentId: true } } } })
  if (!u) return []
  return locksFor(all, userId, [u.departmentId, ...u.memberships.map((m) => m.departmentId)])
}

/**
 * May `meId` change the attendance of `targetId`?
 * - 'free': the person is in no locked department; the usual rules (team lead of the department, Super Admin) decide.
 * - 'editor': `meId` is on the list of a locked department of the person, and may change it.
 * - { refused }: locked, and `meId` is on none of its lists; the change is refused with this message.
 */
export async function attendanceEditCheck(meId: string, targetId: string): Promise<'free' | 'editor' | { refused: string }> {
  const locks = await locksOf(targetId)
  if (!locks.length) return 'free'
  if (locks.some((l) => l.editorIds.includes(meId))) return 'editor'
  return { refused: refusal(locks) }
}

export function refusal(locks: AttendanceLock[]): string {
  const names = [...new Set(locks.flatMap((l) => l.editorNames))]
  const depts = [...new Set(locks.map((l) => l.departmentName))].join(', ')
  return `In ${depts}, only ${names.length ? names.join(', ') : 'the people named under Company settings, Departments'} can change attendance, breaks and leave.`
}

/**
 * For many people at once (a team board, a list of requests): for each person a lock holds for,
 * 'editor' when `meId` is named for one of those locks, else 'shut' with the message saying who can.
 * People no lock holds for are left out (the usual rules decide).
 */
async function lockStatesWithWhy(meId: string, targetIds: string[]): Promise<Map<string, { state: 'editor' | 'shut'; why: string }>> {
  const out = new Map<string, { state: 'editor' | 'shut'; why: string }>()
  if (!targetIds.length) return out
  const all = await lockedDepartments()
  if (!all.length) return out
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(targetIds)] } }, select: { id: true, departmentId: true, memberships: { select: { departmentId: true } } } })
  const said = new Map<string, string>()
  for (const u of users) {
    const locks = locksFor(all, u.id, [u.departmentId, ...u.memberships.map((m) => m.departmentId)])
    if (!locks.length) continue
    if (locks.some((l) => l.editorIds.includes(meId))) { out.set(u.id, { state: 'editor', why: '' }); continue }
    const key = locks.map((l) => l.departmentId).sort().join(',')
    if (!said.has(key)) said.set(key, refusal(locks))
    out.set(u.id, { state: 'shut', why: said.get(key)! })
  }
  return out
}

export async function lockStates(meId: string, targetIds: string[]): Promise<Map<string, 'editor' | 'shut'>> {
  return new Map([...(await lockStatesWithWhy(meId, targetIds))].map(([id, v]) => [id, v.state]))
}

/** The departments whose attendance `meId` is named to change. */
export async function departmentsIEdit(meId: string): Promise<string[]> {
  return (await prisma.department.findMany({ where: { attendanceEditorIds: { has: meId } }, select: { id: true } })).map((d) => d.id)
}

/** The people who decide this person's attendance requests when a lock holds for them (else null: the usual rules). */
export async function lockedApprovers(targetId: string): Promise<string[] | null> {
  const locks = await locksOf(targetId)
  if (!locks.length) return null
  return [...new Set(locks.flatMap((l) => l.editorIds))].filter((id) => id !== targetId)
}

/** A team lead changing a whole department's shift: refused (with a message) when the department is locked and they are not on its list. */
export async function departmentEditRefusal(meId: string, departmentId: string | null): Promise<string | null> {
  if (!departmentId) return null
  const lock = (await lockedDepartments()).find((l) => l.departmentId === departmentId)
  if (!lock || !lock.editorIds.length || lock.editorIds.includes(meId)) return null
  return refusal([lock])
}

/** For a team board: why `meId` may not change each of these people's attendance (only those it applies to). */
export async function lockMessages(meId: string, targetIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const [id, v] of await lockStatesWithWhy(meId, targetIds)) if (v.state === 'shut') out.set(id, v.why)
  return out
}
