import { createContext, useContext } from 'react'
import { Bookmark, Bug, Check, Zap, type LucideIcon } from 'lucide-react'
import type { Sprint, TaskType } from '../../lib/projectsApi'
import { cn } from '../../lib/cn'
import { fieldCls } from './pmUi'

/**
 * The look of a project that works like Jira (task types, story points, subtasks, sprints).
 * A project that has it off never renders any of this: cards and forms ask `useAgile()` first.
 */

/** True inside a project that uses types, points, subtasks and sprints (BoardData.agile). */
export const AgileContext = createContext(false)
export const useAgile = () => useContext(AgileContext)

export const TASK_TYPES: TaskType[] = ['TASK', 'STORY', 'BUG', 'EPIC']
export const TYPE_META: Record<TaskType, { label: string; hint: string; icon: LucideIcon; cls: string }> = {
  TASK: { label: 'Task', hint: 'A piece of work', icon: Check, cls: 'bg-blue-vivid text-blue-on' },
  STORY: { label: 'Story', hint: 'Something a user can do when it is finished', icon: Bookmark, cls: 'bg-green-vivid text-green-on' },
  BUG: { label: 'Bug', hint: 'Something that is broken', icon: Bug, cls: 'bg-red-vivid text-red-on' },
  EPIC: { label: 'Epic', hint: 'A big piece of work made of several tasks', icon: Zap, cls: 'bg-purple-vivid text-purple-on' },
}

/** The small coloured square that says what kind of task this is. */
export function TypeIcon({ type, size = 16, className }: { type: TaskType; size?: number; className?: string }) {
  const m = TYPE_META[type] ?? TYPE_META.TASK
  const Icon = m.icon
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center rounded-[4px]', m.cls, className)} style={{ width: size, height: size }} title={m.label} aria-label={m.label}>
      <Icon size={Math.round(size * 0.68)} strokeWidth={2.6} />
    </span>
  )
}

/** Sizes most teams use. Anything from 0 to 100 can be typed. */
export const POINT_CHOICES = [1, 2, 3, 5, 8, 13]
export const fmtPoints = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))

export function PointsBadge({ points, className }: { points: number | null; className?: string }) {
  if (points == null) return null
  return <span className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-100 px-1.5 text-[11px] font-semibold tabular-nums text-ink-muted', className)} title={`${fmtPoints(points)} story point${points === 1 ? '' : 's'}`}>{fmtPoints(points)}</span>
}

/** Story points: the usual sizes as buttons, and a box for any other number. */
export function PointsInput({ value, onChange, disabled, id }: { value: number | null; onChange: (v: number | null) => void; disabled?: boolean; id?: string }) {
  return (
    <div className="flex items-center gap-1">
      {POINT_CHOICES.map((n) => (
        <button type="button" key={n} disabled={disabled} onClick={() => onChange(value === n ? null : n)} aria-pressed={value === n}
          className={cn('h-9 min-w-9 rounded-btn border px-2 text-body-sm font-medium tabular-nums transition-colors disabled:opacity-60', value === n ? 'border-primary/50 bg-primary/[0.07] text-primary-ink' : 'border-line bg-card text-ink-muted hover:border-line-strong hover:text-ink')}>
          {n}
        </button>
      ))}
      <input id={id} type="number" min={0} max={100} step={0.5} disabled={disabled} value={value != null && !POINT_CHOICES.includes(value) ? value : ''} placeholder="Other"
        onChange={(e) => { const n = Number(e.target.value); onChange(e.target.value === '' || !Number.isFinite(n) ? null : Math.max(0, Math.min(100, n))) }}
        className={cn(fieldCls, 'w-[76px] tabular-nums')} aria-label="Story points (other)" />
    </div>
  )
}

/** The task this one is part of, as a chip (an epic's name on its stories, a story's on its subtasks). */
export function ParentChip({ parent, className }: { parent: { code: string; title: string; type: TaskType }; className?: string }) {
  const epic = parent.type === 'EPIC'
  return (
    <span className={cn('inline-flex h-5 max-w-full items-center gap-1 rounded-md px-1.5 text-[11px] font-semibold', epic ? 'bg-purple-subtle text-purple-ink' : 'bg-slate-100 text-ink-muted', className)} title={`Part of ${parent.code}: ${parent.title}`}>
      <span className="truncate">{parent.title}</span>
    </span>
  )
}

/** How many of a task's subtasks are finished. */
export function SubtaskProgress({ done, total, className }: { done: number; total: number; className?: string }) {
  if (!total) return null
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[11px] tabular-nums', done === total ? 'text-success-ink' : 'text-ink-faint', className)} title={`${done} of ${total} subtasks finished`}>
      <span className="h-1 w-10 overflow-hidden rounded-full bg-slate-200"><span className="block h-full rounded-full bg-success" style={{ width: `${(done / total) * 100}%` }} /></span>
      {done}/{total}
    </span>
  )
}

const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
/** A day ("2026-12-14") is that calendar day wherever the viewer is; a moment is shown on the viewer's own clock. */
const dateOf = (v: string) => { const m = DAY.exec(v); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(v) }
export const fmtDay = (iso: string | null) => (iso ? dayFmt.format(dateOf(iso)) : null)

type SprintDays = Pick<Sprint, 'startAt' | 'endAt'> & Partial<Pick<Sprint, 'startDay' | 'endDay'>>
/** A sprint's start or end as a day ("2026-12-14"): the company's day when the server sent it, so it reads the same in every time zone. */
export function sprintDay(s: SprintDays | null | undefined, which: 'start' | 'end'): string {
  if (!s) return ''
  return (which === 'start' ? s.startDay : s.endDay) ?? toDayInput(which === 'start' ? s.startAt : s.endAt)
}

/** "9 Dec to 22 Dec", or the half that is known. */
export function sprintDates(s: SprintDays): string {
  const from = sprintDay(s, 'start'), to = sprintDay(s, 'end')
  if (from && to) return `${fmtDay(from)} to ${fmtDay(to)}`
  if (from) return `from ${fmtDay(from)}`
  if (to) return `until ${fmtDay(to)}`
  return 'no dates yet'
}

/** Whole days until a running sprint ends (0 = ends today, negative = past its end). */
export function daysLeft(s: Pick<Sprint, 'endAt' | 'state'> & Partial<Pick<Sprint, 'endDay'>>): number | null {
  if (s.state !== 'ACTIVE' || !s.endAt) return null
  // Counted in calendar days, so the answer does not change with the hour the sprint ends at.
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  return Math.round((day(dateOf(s.endDay ?? s.endAt)) - day(new Date())) / 86400000)
}

export const SPRINT_STATE_WORD: Record<Sprint['state'], string> = { ACTIVE: 'Running', PLANNED: 'Planned', DONE: 'Completed' }

/** A date input's value ("2026-12-14") from an ISO moment, in the viewer's own day. */
export function toDayInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
