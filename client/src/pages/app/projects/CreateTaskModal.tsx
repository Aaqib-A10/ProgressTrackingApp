import { useMemo, useRef, useState } from 'react'
import { Paperclip, Plus, Upload, X } from 'lucide-react'
import { useAuth } from '../../../lib/auth'
import { Modal } from '../../../components/ui/Modal'
import { Button } from '../../../components/ui/Button'
import { TextField } from '../../../components/ui/Input'
import { useToast } from '../../../components/ui/Toast'
import { LabelPicker, PeoplePicker } from '../../../components/projects/Pickers'
import { PRIORITIES, PRIORITY_META, PersonAvatar, PriorityGlyph, fieldCls, fmtBytes, fromLocalInput } from '../../../components/projects/pmUi'
import { PointsInput, TASK_TYPES, TYPE_META, TypeIcon } from '../../../components/projects/agileUi'
import { errMsg, projectsApi, type BoardColumn, type Label, type PmPriority, type ProjectMember, type Sprint, type TaskCard, type TaskType } from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'

/** The three lines of a user story, for the description of a Story. */
const STORY_TEMPLATE = ['As a (who is it for),', 'I want (what they need),', 'so that (why it matters).'].join(String.fromCharCode(10))

export function CreateTaskModal({ projectKey, columns, members, labels, defaultColumnId, agile = false, sprints = [], tasks = [], defaultParentId, defaultSprintId, onClose, onCreated, onLabelCreated }: {
  projectKey: string
  columns: BoardColumn[]
  members: ProjectMember[]
  labels: Label[]
  defaultColumnId?: string
  /** The project uses task types, story points, subtasks and sprints: the form shows those fields. */
  agile?: boolean
  sprints?: Sprint[]
  /** The project's tasks, to pick a parent from. */
  tasks?: TaskCard[]
  defaultParentId?: string
  defaultSprintId?: string | null
  onClose: () => void
  onCreated: (t: TaskCard) => void
  onLabelCreated: (l: Label) => void
}) {
  const { addToast } = useToast()
  const def = defaultColumnId ?? columns.find((c) => c.isDefault)?.id ?? columns[0]?.id
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [assignees, setAssignees] = useState<string[]>([])
  const { user } = useAuth()
  const [start, setStart] = useState('')
  const [due, setDue] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const MAX = 25 * 1024 * 1024
  const [priority, setPriority] = useState<PmPriority>('MEDIUM')
  const [labelIds, setLabelIds] = useState<string[]>([])
  const [columnId, setColumnId] = useState(def)
  const [checklist, setChecklist] = useState<string[]>([])
  const [newItem, setNewItem] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [type, setType] = useState<TaskType>('TASK')
  const [points, setPoints] = useState<number | null>(null)
  const [parentId, setParentId] = useState(defaultParentId ?? '')
  const [sprintId, setSprintId] = useState(defaultSprintId ?? '')
  const [acceptance, setAcceptance] = useState('')

  // A parent may be an epic, or a task that is not already a subtask of a subtask (three levels at most).
  const parents = useMemo(() => {
    const byId = new Map(tasks.map((t) => [t.id, t]))
    return tasks
      .filter((t) => !(t.parent && byId.get(t.parent.id)?.parent) && (t.category !== 'DONE' || t.id === defaultParentId))
      .sort((a, b) => Number(b.type === 'EPIC') - Number(a.type === 'EPIC') || a.code.localeCompare(b.code, undefined, { numeric: true }))
  }, [tasks, defaultParentId])
  const openSprints = sprints.filter((sp) => sp.state !== 'DONE')

  function addFiles(list: File[]) {
    const tooBig = list.filter((f) => f.size > MAX)
    if (tooBig.length) setError(`${tooBig.map((f) => f.name).join(', ')} ${tooBig.length > 1 ? 'are' : 'is'} over 25 MB`)
    setFiles((cur) => [...cur, ...list.filter((f) => f.size <= MAX)].slice(0, 20))
  }

  const people = members.filter((m) => m.role !== 'VIEWER' || assignees.includes(m.id)).map((m) => ({ id: m.id, name: m.name }))

  async function submit(again = false) {
    if (busy) return // Enter pressed twice
    if (!title.trim()) { setError('Give the task a title'); return }
    if (start && due && new Date(due) < new Date(start)) { setError('The end date must be after the start date'); return }
    setBusy(true)
    setError('')
    try {
      const items = newItem.trim() ? [...checklist, newItem.trim()] : checklist
      const r = await projectsApi.createTask(projectKey, { title: title.trim(), description: description.trim() || null, assigneeIds: assignees, startAt: fromLocalInput(start), dueAt: fromLocalInput(due), priority, labelIds, columnId, checklist: items, ...(agile ? { type, points, parentId: type === 'EPIC' ? null : parentId || null, ...(sprintId || !parentId ? { sprintId: sprintId || null } : {}), acceptance: acceptance.trim() || null } : {}) })
      let failed = 0
      for (const f of files) {
        try { await projectsApi.uploadAttachment(r.task.code, f) } catch { failed++ }
      }
      const task = files.length ? (await projectsApi.task(r.task.code)).task : r.task
      onCreated(task)
      addToast(failed
        ? { type: 'error', message: `${r.task.code} created, but ${failed} file${failed > 1 ? 's' : ''} could not be uploaded` }
        : { type: 'success', message: `${r.task.code} created${files.length ? ` with ${files.length} file${files.length > 1 ? 's' : ''}` : ''}` })
      if (again) { setTitle(''); setDescription(''); setChecklist([]); setNewItem(''); setFiles([]); setAcceptance(''); setPoints(null) }
      else onClose()
    } catch (e) {
      setError(errMsg(e, 'Could not create the task'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={agile ? `New ${TYPE_META[type].label.toLowerCase()}` : 'New task'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="secondary" onClick={() => submit(true)} disabled={busy}>Create and add another</Button>
          <Button onClick={() => submit(false)} disabled={busy}>{busy ? (files.length ? 'Uploading…' : 'Creating…') : agile ? `Create ${TYPE_META[type].label.toLowerCase()}` : 'Create task'}</Button>
        </>
      }
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(false) }}>
        {agile && (
          <div>
            <span className="mb-1 block text-body-sm font-medium text-ink">Type</span>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-4" role="radiogroup" aria-label="Type">
              {TASK_TYPES.map((t) => (
                <button type="button" key={t} role="radio" aria-checked={type === t} title={TYPE_META[t].hint} onClick={() => { setType(t); if (t === 'EPIC') setParentId('') }}
                  className={cn('flex h-9 items-center justify-center gap-2 rounded-btn border text-body-sm font-medium transition-colors', type === t ? 'border-primary/50 bg-primary/[0.07] text-primary-ink' : 'border-line bg-card text-ink-muted hover:border-line-strong hover:text-ink')}>
                  <TypeIcon type={t} size={16} />{TYPE_META[t].label}
                </button>
              ))}
            </div>
          </div>
        )}
        <TextField label="Title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={agile && type === 'STORY' ? 'What can the user do when this is finished?' : agile && type === 'BUG' ? 'What is broken?' : 'What needs to be done?'} autoFocus maxLength={255} />
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="block text-body-sm font-medium text-ink" htmlFor="ct-desc">Description</label>
            {agile && type === 'STORY' && !description.trim() && <button type="button" onClick={() => setDescription(STORY_TEMPLATE)} className="text-body-sm font-medium text-primary-ink hover:underline">Use the user story lines</button>}
          </div>
          <textarea id="ct-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={4} className={cn(fieldCls, 'h-auto py-2')} placeholder={agile ? (type === 'BUG' ? 'What happens, what should happen, and the steps to see it' : 'Details and links') : 'Details, links, acceptance criteria'} />
        </div>
        {agile && (
          <div>
            <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ct-acc">Acceptance criteria <span className="font-normal text-ink-muted">(what must be true for it to count as done)</span></label>
            <textarea id="ct-acc" value={acceptance} onChange={(e) => setAcceptance(e.target.value)} rows={3} maxLength={10000} className={cn(fieldCls, 'h-auto py-2')} placeholder="One per line" />
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className="mb-1 block text-body-sm font-medium text-ink">Assigned by</span>
            <div className="flex h-9 items-center gap-2 rounded-btn border border-line bg-slate-50 px-3 text-body-md text-ink">
              {user && <PersonAvatar person={{ id: user.id, name: user.name }} size={22} />}
              <span className="truncate">{user?.name ?? 'You'}</span>
              <span className="text-body-sm text-ink-muted">(you)</span>
            </div>
          </div>
          <div>
            <span className="mb-1 block text-body-sm font-medium text-ink">Assign to</span>
            <PeoplePicker people={people} value={assignees} onChange={setAssignees} />
          </div>
          <div>
            <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ct-start">Start date</label>
            <input id="ct-start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ct-due">End date <span className="font-normal text-ink-muted">(due)</span></label>
            <input id="ct-due" type="datetime-local" value={due} min={start || undefined} onChange={(e) => setDue(e.target.value)} className={fieldCls} />
          </div>
          <div>
            <span className="mb-1 block text-body-sm font-medium text-ink">Priority</span>
            <div className="flex gap-1">
              {PRIORITIES.map((p) => (
                <button type="button" key={p} onClick={() => setPriority(p)} className={cn('flex h-9 flex-1 items-center justify-center gap-1.5 rounded-btn border text-body-sm font-medium transition-colors', priority === p ? 'border-primary/50 bg-primary/[0.06] text-ink ring-[3px] ring-primary/10' : 'border-line text-ink-muted hover:bg-slate-50')}>
                  <PriorityGlyph priority={p} size={13} />{PRIORITY_META[p].label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ct-col">Status</label>
            <select id="ct-col" value={columnId} onChange={(e) => setColumnId(e.target.value)} className={fieldCls}>
              {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
        {agile && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ct-pts">Story points <span className="font-normal text-ink-muted">(how big it is)</span></label>
              <PointsInput id="ct-pts" value={points} onChange={setPoints} />
            </div>
            {type !== 'EPIC' && (
              <div>
                <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ct-parent">Part of <span className="font-normal text-ink-muted">(parent)</span></label>
                <select id="ct-parent" value={parentId} onChange={(e) => setParentId(e.target.value)} className={fieldCls}>
                  <option value="">Nothing, it stands on its own</option>
                  {parents.map((t) => <option key={t.id} value={t.id}>{t.code} · {TYPE_META[t.type]?.label ?? 'Task'} · {t.title.length > 60 ? `${t.title.slice(0, 60)}…` : t.title}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="mb-1 block text-body-sm font-medium text-ink" htmlFor="ct-sprint">Sprint</label>
              <select id="ct-sprint" value={sprintId} onChange={(e) => setSprintId(e.target.value)} className={fieldCls}>
                <option value="">{parentId ? 'The same as its parent' : 'Backlog (no sprint yet)'}</option>
                {openSprints.map((sp) => <option key={sp.id} value={sp.id}>{sp.name}{sp.state === 'ACTIVE' ? ' (running)' : ''}</option>)}
              </select>
            </div>
          </div>
        )}
        <div>
          <span className="mb-1 block text-body-sm font-medium text-ink">Labels</span>
          <LabelPicker
            labels={labels}
            value={labelIds}
            onChange={setLabelIds}
            onCreate={async (name) => {
              try { const r = await projectsApi.createLabel(projectKey, { name }); onLabelCreated(r.label); return r.label } catch (e) { addToast({ type: 'error', message: errMsg(e) }); return null }
            }}
          />
        </div>
        <div>
          <span className="mb-1 block text-body-sm font-medium text-ink">Attachments <span className="font-normal text-ink-muted">(PDF, Word, Excel, images, zip… up to 25 MB each)</span></span>
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); addFiles(Array.from(e.dataTransfer.files)) }}
            onClick={() => fileRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click() } }}
            className="flex cursor-pointer items-center justify-center gap-2 rounded-btn border border-dashed border-line px-3 py-3 text-body-sm text-ink-muted hover:border-primary hover:text-primary-ink"
          >
            <Upload size={15} /> Drop files here or click to choose
          </div>
          <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          {files.length > 0 && (
            <ul className="mt-2 space-y-1">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-btn bg-slate-50 px-2 py-1 text-body-sm">
                  <Paperclip size={13} className="text-ink-muted" />
                  <span className="min-w-0 flex-1 truncate text-ink" title={f.name}>{f.name}</span>
                  <span className="text-ink-muted">{fmtBytes(f.size)}</span>
                  <button type="button" onClick={() => setFiles((l) => l.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}><X size={14} className="text-ink-muted" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <span className="mb-1 block text-body-sm font-medium text-ink">Checklist <span className="font-normal text-ink-muted">(optional)</span></span>
          {checklist.length > 0 && (
            <ul className="mb-2 space-y-1">
              {checklist.map((c, i) => (
                <li key={i} className="flex items-center gap-2 rounded-btn bg-slate-50 px-2 py-1 text-body-sm">
                  <span className="flex-1">{c}</span>
                  <button type="button" onClick={() => setChecklist((l) => l.filter((_, j) => j !== i))} aria-label="Remove item"><X size={14} className="text-ink-muted" /></button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <input value={newItem} onChange={(e) => setNewItem(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (newItem.trim()) { setChecklist((l) => [...l, newItem.trim()]); setNewItem('') } } }} placeholder="Add an item and press Enter" className={fieldCls} />
            <Button type="button" variant="secondary" onClick={() => { if (newItem.trim()) { setChecklist((l) => [...l, newItem.trim()]); setNewItem('') } }} aria-label="Add checklist item"><Plus size={16} /></Button>
          </div>
        </div>
        {error && <p className="text-body-sm text-danger-ink">{error}</p>}
      </form>
    </Modal>
  )
}
