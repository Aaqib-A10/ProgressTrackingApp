import { useEffect, useMemo, useState } from 'react'
import { DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { CalendarRange, ChevronDown, ChevronRight, Columns3, GripVertical, Pencil, Play, Plus, Target, Trash2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { TextField } from '../../../components/ui/Input'
import { useToast } from '../../../components/ui/Toast'
import { AvatarStack, fieldCls } from '../../../components/projects/pmUi'
import { ParentChip, PointsBadge, TypeIcon, daysLeft, fmtPoints, sprintDates, sprintDay, toDayInput } from '../../../components/projects/agileUi'
import { errMsg, projectsApi, type Sprint, type TaskCard } from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'

/**
 * Backlog: where a project that works in sprints plans its work. The running sprint and the planned
 * ones are listed above the backlog; a task is dragged from one to another (or ticked and moved),
 * and a project admin makes, starts and completes sprints. Completed sprints are kept below as a record.
 */

const BACKLOG = 'backlog'
const ORDER = { TODO: 0, IN_PROGRESS: 1, DONE: 2 } as const
const today = () => toDayInput(new Date().toISOString())
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`)
  d.setDate(d.getDate() + n)
  return toDayInput(d.toISOString())
}

/** The list under the pointer takes the drop (the lists differ a lot in height); with no pointer, the one the row overlaps. */
const collision: CollisionDetection = (args) => { const hit = pointerWithin(args); return hit.length ? hit : rectIntersection(args) }

type Dialog = { kind: 'create' } | { kind: 'edit' | 'start' | 'complete' | 'delete'; sprint: Sprint } | null

export function SprintsView({ projectKey, tasks, allTasks, sprints, canManage, canPlan, filtered, onOpen, onChanged, onAddTask, onShowSprint }: {
  projectKey: string
  /** The project's tasks that pass the page's search and filters. */
  tasks: TaskCard[]
  /** Every task of the project: what a sprint really holds, whatever the search hides. */
  allTasks: TaskCard[]
  sprints: Sprint[]
  /** Project admins make, start, complete and delete sprints. */
  canManage: boolean
  /** Anyone who may move cards plans tasks into sprints. */
  canPlan: boolean
  /** A search or filter is on: the lists show only part of each sprint. */
  filtered: boolean
  onOpen: (code: string) => void
  /** Something changed on the server: read the board again. */
  onChanged: () => void
  onAddTask: (sprintId: string | null) => void
  /** Open the board on one sprint. */
  onShowSprint: (id: string) => void
}) {
  const { addToast } = useToast()
  // Where a task was just dropped, until the server's answer arrives.
  const [override, setOverride] = useState<Map<string, string | null>>(new Map())
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [dialog, setDialog] = useState<Dialog>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [showPast, setShowPast] = useState(false)
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }))

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  // Forget a drop once the server says the same; forget ticks of tasks that are gone.
  useEffect(() => {
    setOverride((m) => { const n = new Map([...m].filter(([id, to]) => byId.has(id) && (byId.get(id)!.sprintId ?? null) !== to)); return n.size === m.size ? m : n })
    setSel((s) => { const n = new Set([...s].filter((id) => byId.has(id))); return n.size === s.size ? s : n })
  }, [byId])

  const sprintOf = (t: TaskCard) => (override.has(t.id) ? override.get(t.id)! : t.sprintId)
  const open = sprints.filter((s) => s.state !== 'DONE')
  const past = sprints.filter((s) => s.state === 'DONE')
  const running = open.find((s) => s.state === 'ACTIVE') ?? null
  const sorted = (list: TaskCard[]) => [...list].sort((a, b) => ORDER[a.category] - ORDER[b.category] || a.position - b.position || a.code.localeCompare(b.code, undefined, { numeric: true }))
  const inSprint = (id: string) => sorted(tasks.filter((t) => sprintOf(t) === id))
  /** Everything in the sprint, also what the search or a filter hides: starting and completing count all of it. */
  const wholeSprint = (id: string) => allTasks.filter((t) => sprintOf(t) === id)
  // The backlog is what is still to do: finished work that was never in a sprint is not waiting for one.
  const backlog = sorted(tasks.filter((t) => !sprintOf(t) && t.category !== 'DONE'))

  async function move(ids: string[], to: string | null) {
    const moving = ids.map((id) => byId.get(id)).filter((t): t is TaskCard => !!t && (sprintOf(t) ?? null) !== to)
    if (!moving.length) return
    setOverride((m) => { const n = new Map(m); for (const t of moving) n.set(t.id, to); return n })
    setSel(new Set())
    try {
      await projectsApi.planTasks(projectKey, moving.map((t) => t.code), to)
      onChanged()
    } catch (e) {
      setOverride((m) => { const n = new Map(m); for (const t of moving) n.delete(t.id); return n })
      addToast({ type: 'error', message: errMsg(e, 'Could not move the task') })
    }
  }

  function onDragStart(e: DragStartEvent) { setDragId(String(e.active.id)) }
  function onDragEnd(e: DragEndEvent) {
    const id = String(e.active.id)
    setDragId(null)
    if (!e.over) return
    const to = String(e.over.id) === BACKLOG ? null : String(e.over.id)
    // Dragging one of several ticked tasks moves them all.
    void move(sel.has(id) ? [...sel] : [id], to)
  }

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const fold = (id: string) => setClosed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const dragging = dragId ? byId.get(dragId) ?? null : null
  const velocity = (() => {
    const last = past.filter((s) => s.summary).slice(0, 3)
    return last.length ? last.reduce((t, s) => t + (s.summary?.pointsDone ?? 0), 0) / last.length : null
  })()

  return (
    <div className="space-y-3">
      <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
        {open.map((s) => {
          const list = inSprint(s.id)
          const empty = wholeSprint(s.id).length === 0
          const left = daysLeft(s)
          return (
            <Section key={s.id} id={s.id} canDrop={canPlan} folded={closed.has(s.id)} onFold={() => fold(s.id)} tasks={list}
              title={s.name}
              badge={s.state === 'ACTIVE' ? <span className="rounded-md bg-blue-subtle px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-blue-ink">Running</span> : null}
              meta={<><CalendarRange size={13} className="shrink-0" />{sprintDates(s)}{left != null && <span className={cn(left < 0 && 'font-medium text-danger-ink')}>· {left < 0 ? `ended ${-left} day${left === -1 ? '' : 's'} ago` : left === 0 ? 'ends today' : `${left} day${left === 1 ? '' : 's'} left`}</span>}</>}
              goal={s.goal}
              actions={
                <>
                  {s.state === 'ACTIVE' && <Button size="sm" variant="secondary" leadingIcon={<Columns3 size={14} />} onClick={() => onShowSprint(s.id)}>Open board</Button>}
                  {canManage && s.state === 'ACTIVE' && <Button size="sm" onClick={() => setDialog({ kind: 'complete', sprint: s })}>Complete sprint</Button>}
                  {canManage && s.state === 'PLANNED' && (
                    <Button size="sm" variant={running ? 'secondary' : 'primary'} leadingIcon={<Play size={13} />} disabled={!!running || empty}
                      title={running ? `${running.name} is still running. Complete it first.` : empty ? 'Put at least one task in the sprint first' : 'Start this sprint'}
                      onClick={() => setDialog({ kind: 'start', sprint: s })}>Start sprint</Button>
                  )}
                  {canManage && <IconBtn label={`Edit ${s.name}`} onClick={() => setDialog({ kind: 'edit', sprint: s })}><Pencil size={14} /></IconBtn>}
                  {canManage && s.state === 'PLANNED' && <IconBtn label={`Delete ${s.name}`} onClick={() => setDialog({ kind: 'delete', sprint: s })}><Trash2 size={14} /></IconBtn>}
                </>
              }
              empty={canPlan ? 'Drag tasks here from the backlog, or tick them and choose where to move them.' : 'Nothing planned in this sprint yet.'}
              sel={sel} onToggle={canPlan ? toggle : null} onOpen={onOpen} canDrag={canPlan} dragId={dragId}
              onAdd={canPlan ? () => onAddTask(s.id) : null}
            />
          )
        })}

        <Section id={BACKLOG} canDrop={canPlan} folded={closed.has(BACKLOG)} onFold={() => fold(BACKLOG)} tasks={backlog}
          title="Backlog"
          meta={<>Work that is in no sprint yet</>}
          actions={canManage ? <Button size="sm" variant="secondary" leadingIcon={<Plus size={14} />} onClick={() => setDialog({ kind: 'create' })}>Create sprint</Button> : null}
          empty={filtered ? 'No backlog tasks match these filters.' : open.length ? 'The backlog is empty: everything is planned.' : canManage ? 'No tasks are waiting. Add a task, then create a sprint and drag tasks into it.' : 'No tasks are waiting.'}
          sel={sel} onToggle={canPlan ? toggle : null} onOpen={onOpen} canDrag={canPlan} dragId={dragId}
          onAdd={canPlan ? () => onAddTask(null) : null}
        />

        <DragOverlay dropAnimation={null}>
          {dragging && (
            <div className="flex w-[min(560px,80vw)] items-center gap-2.5 rounded-lg border border-line-strong bg-card px-3 py-2 shadow-overlay">
              <TypeIcon type={dragging.type} size={15} />
              <span className="font-mono text-[11.5px] text-ink-faint">{dragging.code}</span>
              <span className="min-w-0 flex-1 truncate text-body-md text-ink">{dragging.title}</span>
              {sel.has(dragging.id) && sel.size > 1 && <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-on">{sel.size}</span>}
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {open.length === 0 && past.length === 0 && (
        <p className="rounded-lg border border-dashed border-line-strong bg-card px-4 py-3 text-body-sm text-ink-muted">
          A sprint is one or two weeks of work the team takes on. {canManage ? 'Create a sprint, drag tasks from the backlog into it, then start it: the board then shows that sprint.' : 'A project admin creates the first sprint.'}
        </p>
      )}

      {past.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-line bg-card">
          <button type="button" onClick={() => setShowPast((v) => !v)} className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left hover:bg-slate-50" aria-expanded={showPast}>
            {showPast ? <ChevronDown size={15} className="text-ink-faint" /> : <ChevronRight size={15} className="text-ink-faint" />}
            <span className="text-[13.5px] font-semibold text-ink">Completed sprints</span>
            <span className="text-body-sm text-ink-muted">{past.length}</span>
            {velocity != null && <span className="ml-auto text-body-sm text-ink-muted">About <b className="font-semibold tabular-nums text-ink">{fmtPoints(Math.round(velocity * 10) / 10)}</b> points finished per sprint</span>}
          </button>
          {showPast && (
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full min-w-[560px] text-body-sm">
                <thead className="text-ink-muted">
                  <tr className="border-b border-line">
                    <th scope="col" className="h-9 px-3.5 text-left font-normal">Sprint</th>
                    <th scope="col" className="h-9 px-3 text-left font-normal">Dates</th>
                    <th scope="col" className="h-9 px-3 text-right font-normal">Tasks finished</th>
                    <th scope="col" className="h-9 px-3 text-right font-normal">Points finished</th>
                    <th scope="col" className="h-9 px-3.5 text-left font-normal">Not finished</th>
                  </tr>
                </thead>
                <tbody>
                  {past.map((s) => {
                    const c = s.summary ?? { ...s.counts, carried: 0, carriedTo: null }
                    return (
                      <tr key={s.id} className="border-b border-line last:border-0">
                        <td className="px-3.5 py-2 font-medium text-ink">{s.name}{s.goal && <span className="block max-w-[280px] truncate font-normal text-ink-muted" title={s.goal}>{s.goal}</span>}</td>
                        <td className="px-3 py-2 text-ink-muted">{sprintDates(s)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink">{c.done} of {c.tasks}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-ink">{fmtPoints(c.pointsDone)} of {fmtPoints(c.points)}</td>
                        <td className="px-3.5 py-2 text-ink-muted">{c.carried ? `${c.carried} moved to ${c.carriedTo ?? 'the backlog'}` : 'Nothing'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Several tasks ticked: move them together. */}
      {sel.size > 0 && (
        <div className="sticky bottom-3 z-10 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl border border-line-strong bg-card px-3 py-2 shadow-overlay">
          <span className="text-body-sm font-medium text-ink">{sel.size} selected</span>
          <select value="" onChange={(e) => { if (e.target.value) void move([...sel], e.target.value === BACKLOG ? null : e.target.value) }} className={cn(fieldCls, 'h-8 w-auto text-body-sm')} aria-label="Move the selected tasks to">
            <option value="">Move to…</option>
            {open.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'ACTIVE' ? ' (running)' : ''}</option>)}
            <option value={BACKLOG}>Backlog</option>
          </select>
          <button type="button" onClick={() => setSel(new Set())} className="h-8 rounded-btn px-2 text-body-sm text-ink-muted hover:bg-slate-100 hover:text-ink">Clear</button>
        </div>
      )}

      {dialog?.kind === 'create' && <SprintForm projectKey={projectKey} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onChanged() }} />}
      {dialog?.kind === 'edit' && <SprintForm projectKey={projectKey} sprint={dialog.sprint} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onChanged() }} />}
      {dialog?.kind === 'start' && <StartSprint sprint={dialog.sprint} tasks={wholeSprint(dialog.sprint.id)} onClose={() => setDialog(null)} onDone={(id) => { setDialog(null); onChanged(); onShowSprint(id) }} />}
      {dialog?.kind === 'complete' && <CompleteSprint sprint={dialog.sprint} tasks={allTasks.filter((t) => t.sprintId === dialog.sprint.id)} others={open.filter((s) => s.id !== dialog.sprint.id)} onClose={() => setDialog(null)} onDone={() => { setDialog(null); setShowPast(true); onChanged() }} />}
      {dialog?.kind === 'delete' && <DeleteSprint sprint={dialog.sprint} count={dialog.sprint.counts.tasks} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onChanged() }} />}
    </div>
  )
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} title={label} aria-label={label} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink">{children}</button>
}

/** Points still to do, in progress and finished, as three small counts. */
function PointPills({ tasks }: { tasks: TaskCard[] }) {
  const sum = (cat: TaskCard['category']) => tasks.filter((t) => t.category === cat).reduce((n, t) => n + (t.points ?? 0), 0)
  const pill = 'inline-flex h-5 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums'
  return (
    <span className="hidden items-center gap-1 sm:inline-flex" aria-label="Story points: to do, in progress, finished">
      <span className={cn(pill, 'bg-slate-100 text-ink-muted')} title="Points still to do">{fmtPoints(sum('TODO'))}</span>
      <span className={cn(pill, 'bg-blue-subtle text-blue-ink')} title="Points in progress">{fmtPoints(sum('IN_PROGRESS'))}</span>
      <span className={cn(pill, 'bg-success-muted text-success-ink')} title="Points finished">{fmtPoints(sum('DONE'))}</span>
    </span>
  )
}

function Section({ id, title, badge, meta, goal, actions, tasks, empty, folded, onFold, canDrop, canDrag, sel, onToggle, onOpen, onAdd, dragId }: {
  id: string
  title: string
  badge?: React.ReactNode
  meta: React.ReactNode
  goal?: string | null
  actions: React.ReactNode
  tasks: TaskCard[]
  empty: string
  folded: boolean
  onFold: () => void
  canDrop: boolean
  canDrag: boolean
  sel: Set<string>
  onToggle: ((id: string) => void) | null
  onOpen: (code: string) => void
  onAdd: (() => void) | null
  dragId: string | null
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !canDrop })
  return (
    <section ref={setNodeRef} className={cn('overflow-hidden rounded-xl border bg-card transition-shadow', isOver && dragId ? 'border-primary/60 ring-[3px] ring-primary/15' : 'border-line')} aria-label={title}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5">
        <button type="button" onClick={onFold} className="inline-flex min-w-0 items-center gap-2 text-left" aria-expanded={!folded}>
          {folded ? <ChevronRight size={15} className="shrink-0 text-ink-faint" /> : <ChevronDown size={15} className="shrink-0 text-ink-faint" />}
          <span className="truncate text-[13.5px] font-semibold text-ink">{title}</span>
        </button>
        {badge}
        <span className="inline-flex min-w-0 items-center gap-1.5 text-body-sm text-ink-muted">{meta}</span>
        <span className="text-body-sm tabular-nums text-ink-faint">{tasks.length} task{tasks.length === 1 ? '' : 's'}</span>
        <span className="ml-auto flex flex-wrap items-center gap-1.5"><PointPills tasks={tasks} />{actions}</span>
      </header>
      {goal && !folded && <p className="flex items-start gap-1.5 px-3.5 pb-2 text-body-sm text-ink-muted"><Target size={13} className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{goal}</span></p>}
      {!folded && (
        <div className="border-t border-line">
          {tasks.length === 0
            ? <p className={cn('m-2 rounded-lg border border-dashed px-3 py-5 text-center text-body-sm', isOver && dragId ? 'border-primary/50 text-primary-ink' : 'border-line-strong text-ink-muted')}>{empty}</p>
            : <ul className="divide-y divide-line">{tasks.map((t) => <Row key={t.id} task={t} canDrag={canDrag} checked={sel.has(t.id)} onToggle={onToggle} onOpen={onOpen} ghost={dragId === t.id || (!!dragId && sel.has(dragId) && sel.has(t.id))} />)}</ul>}
          {onAdd && <button type="button" onClick={onAdd} className="flex w-full items-center gap-1.5 border-t border-line px-3.5 py-2 text-left text-body-sm font-medium text-ink-muted hover:bg-slate-50 hover:text-ink"><Plus size={14} /> Add task</button>}
        </div>
      )}
    </section>
  )
}

function Row({ task, canDrag, checked, onToggle, onOpen, ghost }: { task: TaskCard; canDrag: boolean; checked: boolean; onToggle: ((id: string) => void) | null; onOpen: (code: string) => void; ghost: boolean }) {
  const { setNodeRef, attributes, listeners } = useDraggable({ id: task.id, disabled: !canDrag })
  return (
    <li ref={setNodeRef} className={cn('group flex items-center gap-2 px-2.5 py-1.5 hover:bg-slate-50', checked && 'bg-primary/[0.04]', ghost && 'opacity-40')}>
      {canDrag && <button type="button" {...attributes} {...listeners} className="hidden h-6 w-4 shrink-0 cursor-grab touch-none items-center justify-center text-ink-faint opacity-0 group-hover:opacity-100 focus:opacity-100 sm:inline-flex" aria-label={`Drag ${task.code}`}><GripVertical size={14} /></button>}
      {onToggle && <input type="checkbox" checked={checked} onChange={() => onToggle(task.id)} className="h-4 w-4 shrink-0 accent-primary" aria-label={`Select ${task.code}`} />}
      <button type="button" onClick={() => onOpen(task.code)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
        <TypeIcon type={task.type} size={15} />
        <span className="shrink-0 font-mono text-[11.5px] text-ink-faint">{task.code}</span>
        <span className={cn('min-w-0 flex-1 truncate text-body-md text-ink', task.category === 'DONE' && 'text-ink-faint line-through')}>{task.title}</span>
      </button>
      {task.parent && <ParentChip parent={task.parent} className="hidden max-w-[160px] shrink-0 md:inline-flex" />}
      <span className={cn('hidden shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide sm:inline', task.category === 'DONE' ? 'bg-success-muted text-success-ink' : task.category === 'TODO' ? 'bg-slate-100 text-ink-muted' : 'bg-blue-subtle text-blue-ink')}>{task.status}</span>
      <span className="flex w-8 shrink-0 justify-center"><PointsBadge points={task.points} /></span>
      <span className="flex w-[52px] shrink-0 justify-end">{task.assignees.length > 0 ? <AvatarStack people={task.assignees} max={2} size={20} /> : <span className="h-5 w-5 rounded-full border border-dashed border-line-strong" title="Nobody yet" />}</span>
    </li>
  )
}

// ---------- Dialogs ----------

function SprintForm({ projectKey, sprint, onClose, onDone }: { projectKey: string; sprint?: Sprint; onClose: () => void; onDone: () => void }) {
  const { addToast } = useToast()
  const [name, setName] = useState(sprint?.name ?? '')
  const [goal, setGoal] = useState(sprint?.goal ?? '')
  const was = { start: sprintDay(sprint, 'start'), end: sprintDay(sprint, 'end') }
  const [start, setStart] = useState(was.start)
  const [end, setEnd] = useState(was.end)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save() {
    if (busy) return
    if (start && end && end < start) { setError('The end date is before the start date'); return }
    setBusy(true); setError('')
    try {
      const words = { ...(name.trim() ? { name: name.trim() } : {}), goal: goal.trim() || null }
      // An edit sends a date only when it was changed here, so renaming a sprint never moves its dates.
      if (sprint) await projectsApi.updateSprint(sprint.id, { ...words, ...(start !== was.start ? { startAt: start || null } : {}), ...(end !== was.end ? { endAt: end || null } : {}) })
      else await projectsApi.createSprint(projectKey, { ...words, startAt: start || null, endAt: end || null })
      addToast({ type: 'success', message: sprint ? 'Sprint saved' : 'Sprint created' })
      onDone()
    } catch (e) { setError(errMsg(e, 'Could not save the sprint')) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={sprint ? `Edit ${sprint.name}` : 'Create sprint'} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy}>{busy ? 'Saving…' : sprint ? 'Save' : 'Create sprint'}</Button></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={sprint ? '' : `Leave empty for "${projectKey} Sprint" and the next number`} autoFocus />
        <div>
          <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="sp-goal">Goal <span className="font-normal text-ink-muted">(what the team wants to have finished)</span></label>
          <textarea id="sp-goal" value={goal} onChange={(e) => setGoal(e.target.value)} rows={2} maxLength={1000} className={cn(fieldCls, 'h-auto py-2')} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="sp-start">Start date</label><input id="sp-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} className={fieldCls} /></div>
          <div><label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="sp-end">End date</label><input id="sp-end" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} className={fieldCls} /></div>
        </div>
        {!sprint && <p className="text-body-sm text-ink-muted">Dates can wait: they are asked again when the sprint starts.</p>}
        {error && <p className="text-body-sm text-danger-ink">{error}</p>}
      </form>
    </Modal>
  )
}

function StartSprint({ sprint, tasks, onClose, onDone }: { sprint: Sprint; tasks: TaskCard[]; onClose: () => void; onDone: (id: string) => void }) {
  const { addToast } = useToast()
  const [start, setStart] = useState(sprintDay(sprint, 'start') || today())
  const [weeks, setWeeks] = useState<number | 'custom'>(sprint.endAt ? 'custom' : 2)
  const [end, setEnd] = useState(sprintDay(sprint, 'end') || addDays(sprintDay(sprint, 'start') || today(), 13))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const points = tasks.reduce((n, t) => n + (t.points ?? 0), 0)
  const unsized = tasks.filter((t) => t.points == null && t.type !== 'EPIC').length
  const setLen = (w: number | 'custom', from = start) => { setWeeks(w); if (w !== 'custom' && from) setEnd(addDays(from, w * 7 - 1)) }
  async function go() {
    if (busy) return
    if (!start || !end) { setError('Choose the start and end dates'); return }
    if (end < start) { setError('The end date is before the start date'); return }
    setBusy(true); setError('')
    try {
      await projectsApi.startSprint(sprint.id, { startAt: start, endAt: end })
      addToast({ type: 'success', message: `${sprint.name} started` })
      onDone(sprint.id)
    } catch (e) { setError(errMsg(e, 'Could not start the sprint')) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Start ${sprint.name}`} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go} disabled={busy} leadingIcon={<Play size={14} />}>{busy ? 'Starting…' : 'Start sprint'}</Button></>}>
      <div className="space-y-4">
        <p className="text-body-md text-ink"><b className="font-semibold tabular-nums">{tasks.length}</b> task{tasks.length === 1 ? '' : 's'}, <b className="font-semibold tabular-nums">{fmtPoints(points)}</b> story points.{unsized > 0 && <span className="text-ink-muted"> {unsized} {unsized === 1 ? 'has' : 'have'} no points yet.</span>}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ss-len">How long</label>
            <select id="ss-len" value={weeks} onChange={(e) => setLen(e.target.value === 'custom' ? 'custom' : Number(e.target.value))} className={fieldCls}>
              {[1, 2, 3, 4].map((w) => <option key={w} value={w}>{w} week{w === 1 ? '' : 's'}</option>)}
              <option value="custom">Other dates</option>
            </select>
          </div>
          <div><label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ss-start">Start date</label><input id="ss-start" type="date" value={start} onChange={(e) => { setStart(e.target.value); setLen(weeks, e.target.value) }} className={fieldCls} /></div>
          <div><label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ss-end">End date</label><input id="ss-end" type="date" value={end} min={start || undefined} onChange={(e) => { setEnd(e.target.value); setWeeks('custom') }} className={fieldCls} /></div>
        </div>
        <p className="text-body-sm text-ink-muted">The board will show this sprint. Tasks can still be added to it or taken out while it runs.</p>
        {error && <p className="text-body-sm text-danger-ink">{error}</p>}
      </div>
    </Modal>
  )
}

export function CompleteSprint({ sprint, tasks, others, onClose, onDone }: { sprint: Sprint; tasks: TaskCard[]; others: Sprint[]; onClose: () => void; onDone: () => void }) {
  const { addToast } = useToast()
  const [to, setTo] = useState(BACKLOG)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Counted by the server from every task of the sprint (the page's filters may hide some).
  const c = sprint.counts
  const openCount = c.tasks - c.done
  const openTasks = tasks.filter((t) => t.category !== 'DONE')
  async function go() {
    if (busy) return
    setBusy(true); setError('')
    try {
      const r = await projectsApi.completeSprint(sprint.id, to === BACKLOG ? null : to)
      addToast({ type: 'success', message: `${sprint.name} completed: ${r.summary.done} of ${r.summary.tasks} tasks finished` })
      onDone()
    } catch (e) { setError(errMsg(e, 'Could not complete the sprint')) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Complete ${sprint.name}`} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={go} disabled={busy}>{busy ? 'Completing…' : 'Complete sprint'}</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-line bg-success-muted/40 px-3 py-2.5"><p className="text-[22px] font-semibold tabular-nums leading-none text-ink">{c.done}</p><p className="mt-1 text-body-sm text-ink-muted">finished · {fmtPoints(c.pointsDone)} points</p></div>
          <div className="rounded-lg border border-line px-3 py-2.5"><p className="text-[22px] font-semibold tabular-nums leading-none text-ink">{openCount}</p><p className="mt-1 text-body-sm text-ink-muted">not finished · {fmtPoints(c.points - c.pointsDone)} points</p></div>
        </div>
        {openCount > 0 ? (
          <div>
            <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="cs-to">Move the {openCount} unfinished task{openCount === 1 ? '' : 's'} to</label>
            <select id="cs-to" value={to} onChange={(e) => setTo(e.target.value)} className={fieldCls}>
              <option value={BACKLOG}>The backlog</option>
              {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {openTasks.length > 0 && (
              <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-body-sm text-ink-muted">
                {openTasks.slice(0, 30).map((t) => <li key={t.id} className="flex items-center gap-2"><TypeIcon type={t.type} size={13} /><span className="font-mono text-[11.5px]">{t.code}</span><span className="truncate">{t.title}</span></li>)}
              </ul>
            )}
          </div>
        ) : <p className="text-body-md text-ink">Everything in this sprint is finished.</p>}
        <p className="text-body-sm text-ink-muted">A completed sprint is kept as a record with its numbers. Nothing more can be added to it.</p>
        {error && <p className="text-body-sm text-danger-ink">{error}</p>}
      </div>
    </Modal>
  )
}

function DeleteSprint({ sprint, count, onClose, onDone }: { sprint: Sprint; count: number; onClose: () => void; onDone: () => void }) {
  const { addToast } = useToast()
  const [busy, setBusy] = useState(false)
  async function go() {
    if (busy) return
    setBusy(true)
    try { await projectsApi.deleteSprint(sprint.id); addToast({ type: 'success', message: `${sprint.name} deleted` }); onDone() } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not delete the sprint') }); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Delete ${sprint.name}?`} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" onClick={go} disabled={busy}>Delete sprint</Button></>}>
      <p className="text-body-md text-ink">{count > 0 ? `Its ${count} task${count === 1 ? '' : 's'} go back to the backlog. No task is deleted.` : 'It has no tasks in it.'}</p>
    </Modal>
  )
}
