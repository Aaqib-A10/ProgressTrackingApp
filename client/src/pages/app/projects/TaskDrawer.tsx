import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { AlertTriangle, Bell, BellOff, Bot, CalendarClock, Check, CheckSquare, ClipboardCheck, Copy, Download, FileText, History, Link2, ListTree, MessageSquare, MessagesSquare, Paperclip, Pencil, Plus, Trash2, Upload, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { highlightMentions } from '../../../components/MentionBox'
import { AttachmentName, CommentFileList, TaskCommentBox } from './TaskCommentFiles'
import { LabelPicker, PeoplePicker } from '../../../components/projects/Pickers'
import { ReviewForm, ReviewItem } from '../../../components/projects/Reviews'
import { TaskExtras } from '../../../components/projects/TaskExtras'
import { TimeRows, taskTime } from '../../../components/time/TimeTracking'
import { POINT_CHOICES, PointsBadge, SubtaskProgress, TASK_TYPES, TYPE_META, TypeIcon, fmtPoints } from '../../../components/projects/agileUi'
import { flagOn } from '../../../lib/flags'
import { PRIORITIES, PRIORITY_META, PersonAvatar, PriorityGlyph, StatusIcon, fieldCls, fmtAgo, fmtBytes, fmtDateTime, fmtSpan, fromLocalInput, toLocalInput } from '../../../components/projects/pmUi'
import { errMsg, projectsApi, type ActivityRow, type BoardColumn, type Label, type PmPriority, type ProjectMember, type Sprint, type TaskCard, type TaskDetail, type TaskPerms, type TaskType, taskPageLink } from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'
import { copyText } from '../../../lib/workLogApi'

/** Section titles, property labels and the quiet inline fields of the properties panel. */
const secCls = 'flex items-center gap-1.5 text-[13px] font-semibold text-ink'
const dtCls = 'text-body-sm text-ink-muted'
const propCls = 'h-8 cursor-pointer rounded-md border border-transparent bg-transparent px-2.5 text-body-md text-ink hover:border-line hover:bg-card focus:border-primary focus:bg-card focus:outline-none focus:ring-[3px] focus:ring-primary/15 disabled:cursor-default disabled:hover:border-transparent disabled:hover:bg-transparent'

/**
 * Task window, centred and large (deep link: /app/projects/:key?task=CODE): the work on the
 * left (title, description, checklist, files, reviews, comments), the details on the right
 * (status, people, dates, priority, labels, watchers). One column on phones. Every field
 * saves on change; permissions come from the server so the UI matches exactly
 * what the API will accept.
 */
export function TaskDrawer({ code, columns, members, labels, meId, sprints: sprintsProp, tasks: tasksProp, onClose, onChanged, onDeleted, onLabelCreated }: {
  code: string
  columns: BoardColumn[]
  members: ProjectMember[]
  labels: Label[]
  meId: string
  /** The project's sprints and tasks (to pick a sprint and a parent). Read from the project when not given. */
  sprints?: Sprint[]
  tasks?: TaskCard[]
  onClose: () => void
  onChanged: (card: TaskCard) => void
  onDeleted: (code: string) => void
  onLabelCreated: (l: Label) => void
}) {
  const { addToast } = useToast()
  const navigate = useNavigate()
  const [task, setTask] = useState<TaskDetail | null>(null)
  const [perms, setPerms] = useState<TaskPerms | null>(null)
  const [missing, setMissing] = useState(false)
  const [tab, setTab] = useState<'comments' | 'activity'>('comments')
  const [activity, setActivity] = useState<ActivityRow[] | null>(null)
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [editingDesc, setEditingDesc] = useState(false)
  const [newItem, setNewItem] = useState('')
  const addingItem = useRef(false)
  const [uploading, setUploading] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [extOpen, setExtOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Deleting a comment or a file is asked first: what is asked, and what a yes does.
  const [ask, setAsk] = useState<{ title: string; text: string; yes: string; run: () => Promise<unknown> } | null>(null)
  const [asking, setAsking] = useState(false)
  const askDeleteFile = (a: TaskDetail['attachments'][number]) => {
    // Its comment, when that is still there; a comment that was only this file goes with it.
    const of = a.commentId ? task?.comments.find((c) => c.id === a.commentId) : undefined
    const alone = !!of && !of.body.trim() && !task?.attachments.some((x) => x.commentId === a.commentId && x.id !== a.id)
    setAsk({
    title: 'Delete this file?',
    text: `"${a.originalName}" is removed from the task${of ? ' and from its comment' : ''} for everyone. ${alone ? 'The comment has nothing else in it, so it goes too. ' : ''}It cannot be brought back.`,
    yes: 'Delete file',
    run: async () => {
      await projectsApi.deleteAttachment(a.id)
      addToast({ type: 'success', message: `${a.originalName} deleted` })
      await load()
      await projectsApi.task(code).then((r) => onChanged(r.task)).catch(() => undefined)
    },
    })
  }
  const [acc, setAcc] = useState('')
  const [editingAcc, setEditingAcc] = useState(false)
  const [newSub, setNewSub] = useState('')
  const addingSub = useRef(false)
  const [fetched, setFetched] = useState<{ key: string; sprints: Sprint[]; tasks: TaskCard[] } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const timeSource = useMemo(() => taskTime(code), [code])

  // What is being written right now is not replaced when the task is read again (time was logged, a comment added).
  const writing = useRef({ desc: false, acc: false })
  writing.current = { desc: editingDesc, acc: editingAcc }
  const load = () =>
    projectsApi.task(code)
      .then((r) => {
        setTask({ ...r.task, reviews: r.task.reviews ?? [], comments: r.task.comments ?? [], attachments: r.task.attachments ?? [], checklist: r.task.checklist ?? [] }); setPerms(r.perms); setMissing(false)
        const inTitle = document.activeElement instanceof HTMLElement && document.activeElement.dataset.field === 'task-title'
        if (!inTitle) setTitle(r.task.title)
        if (!writing.current.desc) setDesc(r.task.description ?? '')
        if (!writing.current.acc) setAcc(r.task.acceptance ?? '')
      })
      .catch(() => setMissing(true))

  useEffect(() => { setTask(null); setActivity(null); setTab('comments'); setAsk(null); setReviewOpen(false); setEditingAcc(false); setEditingDesc(false); setNewSub(''); load() }, [code]) // eslint-disable-line react-hooks/exhaustive-deps
  // Opened away from its board (My Tasks): read the project's sprints and tasks once, for the Sprint and Part of fields.
  const agileKey = task?.agile ? task.projectKey : ''
  useEffect(() => {
    if (!agileKey || (sprintsProp && tasksProp) || fetched?.key === agileKey) return
    let live = true
    projectsApi.board(agileKey).then((b) => { if (live) setFetched({ key: agileKey, sprints: b.sprints, tasks: b.tasks }) }).catch(() => undefined)
    return () => { live = false }
  }, [agileKey, sprintsProp, tasksProp, fetched?.key])
  useEffect(() => { if (tab === 'activity') projectsApi.activity(code).then((r) => setActivity(r.activity)).catch(() => setActivity([])) }, [tab, code, task?.updatedAt])
  // Keep the latest onClose in a ref: the board re-renders every few seconds (live refresh),
  // and re-running a focus effect on each render pulled the cursor out of the comment box.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !extOpen && !confirmDelete && !ask) onCloseRef.current() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [extOpen, confirmDelete, ask])
  // Focus the panel once when a task opens, never while someone is typing in it.
  useEffect(() => {
    if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus()
  }, [code])

  async function patch(body: Parameters<typeof projectsApi.updateTask>[1]) {
    try {
      const r = await projectsApi.updateTask(code, body)
      onChanged(r.task)
      await load()
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not save') })
      await load()
    }
  }

  async function move(columnId: string) {
    try {
      const r = await projectsApi.moveTask(code, columnId, null, null)
      onChanged(r.task)
      await load()
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not move') }) }
  }

  const people = members.map((m) => ({ id: m.id, name: m.name }))
  const canEdit = !!perms?.canEdit
  const sprints = sprintsProp ?? fetched?.sprints ?? []
  const projectTasks = tasksProp ?? fetched?.tasks ?? []
  const openTask = (c: string) => navigate(`?task=${encodeURIComponent(c)}`, { replace: true })
  // A subtask of a subtask is the deepest level: nothing more can hang under it.
  const deepest = !!(task?.parent && projectTasks.find((t) => t.id === task.parent!.id)?.parent)

  async function addSubtask() {
    const text = newSub.trim()
    if (!text || !task || addingSub.current) return
    addingSub.current = true
    try {
      const r = await projectsApi.createTask(task.projectKey, { title: text, parentId: task.id })
      onChanged(r.task)
      setNewSub('')
      await load()
      onChanged((await projectsApi.task(code)).task)
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not add the subtask') }) } finally { addingSub.current = false }
  }
  const status = task ? columns.find((c) => c.id === task.columnId) : null

  const body = (() => {
    if (missing) return <div className="p-8 text-center text-body-md text-ink-muted">This task doesn't exist or you don't have access to it.</div>
    if (!task || !perms) return <div className="space-y-3 p-6">{Array.from({ length: 6 }, (_, i) => <div key={i} className="h-6 animate-pulse rounded bg-slate-100" />)}</div>
    const overdueMs = task.isOverdue && task.dueAt ? Date.now() - new Date(task.dueAt).getTime() : 0
    const pendingExt = task.extensionRequests.find((x) => x.status === 'PENDING')
    return (
      <div className="flex flex-col lg:grid lg:h-full lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-7 p-5 sm:p-7 lg:overflow-y-auto lg:px-10 lg:py-8">
        {task.isOverdue && (
          <div className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger/[0.06] px-3 py-2 text-body-sm text-danger-ink">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span><b>Overdue by {fmtSpan(overdueMs)}.</b> Due {fmtDateTime(task.dueAt!)}.{perms.canRequestExtension && !pendingExt ? ' Update the status or request an extension.' : ''}</span>
          </div>
        )}

        {/* What it is, and what it is part of */}
        {task.agile && (
          <div className="-mb-4 flex flex-wrap items-center gap-2 text-body-sm text-ink-muted">
            {task.parent && (
              <>
                <button type="button" onClick={() => openTask(task.parent!.code)} className="inline-flex max-w-[60%] items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-slate-100 hover:text-ink" title={`Open ${task.parent.code}`}>
                  <TypeIcon type={task.parent.type} size={14} /><span className="font-mono text-[12px]">{task.parent.code}</span><span className="truncate">{task.parent.title}</span>
                </button>
                <span className="text-ink-faint">/</span>
              </>
            )}
            <span className="inline-flex items-center gap-1.5"><TypeIcon type={task.type} size={14} /><span className="font-mono text-[12px]">{task.code}</span></span>
            <PointsBadge points={task.points} />
          </div>
        )}

        {/* Title */}
        {canEdit ? (
          <textarea
            data-field="task-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { if (title.trim() && title !== task.title) patch({ title: title.trim() }); else setTitle(task.title) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLTextAreaElement).blur() } }}
            rows={1}
            aria-label="Task title"
            className="-mx-1.5 w-[calc(100%+0.75rem)] resize-none rounded-md border-0 bg-transparent px-1.5 py-0.5 text-[22px] font-semibold leading-snug tracking-[-0.01em] text-ink shadow-none hover:bg-slate-100/70 focus:bg-transparent focus:outline-none focus:ring-0"
          />
        ) : <h2 className="text-[22px] font-semibold leading-snug tracking-[-0.01em] text-ink">{task.title}</h2>}

        {/* Description */}
        <section>
          <div className="mb-1 flex items-center justify-between">
            <h3 className={secCls}>Description</h3>
            {canEdit && !editingDesc && <button type="button" onClick={() => setEditingDesc(true)} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-body-sm font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"><Pencil size={13} /> Edit</button>}
          </div>
          {editingDesc ? (
            <div>
              <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={6} autoFocus className={cn(fieldCls, 'h-auto py-2')} />
              <div className="mt-2 flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => { setDesc(task.description ?? ''); setEditingDesc(false) }}>Cancel</Button>
                <Button size="sm" onClick={async () => { await patch({ description: desc.trim() || null }); setEditingDesc(false) }}>Save</Button>
              </div>
            </div>
          ) : task.description ? (
            <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-ink">{linkify(task.description)}</p>
          ) : <p className="text-body-sm text-ink-muted">{canEdit ? 'No description yet. Click Edit to add one.' : 'No description.'}</p>}
        </section>

        {/* Acceptance criteria */}
        {task.agile && (task.acceptance || canEdit) && (
          <section>
            <div className="mb-1 flex items-center justify-between">
              <h3 className={secCls}><ClipboardCheck size={14} />Acceptance criteria</h3>
              {canEdit && !editingAcc && <button type="button" onClick={() => setEditingAcc(true)} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-body-sm font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"><Pencil size={13} /> {task.acceptance ? 'Edit' : 'Add'}</button>}
            </div>
            {editingAcc ? (
              <div>
                <textarea value={acc} onChange={(e) => setAcc(e.target.value)} rows={4} autoFocus maxLength={10000} placeholder="What must be true for it to count as done, one per line" className={cn(fieldCls, 'h-auto py-2')} />
                <div className="mt-2 flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => { setAcc(task.acceptance ?? ''); setEditingAcc(false) }}>Cancel</Button>
                  <Button size="sm" onClick={async () => { await patch({ acceptance: acc.trim() || null }); setEditingAcc(false) }}>Save</Button>
                </div>
              </div>
            ) : task.acceptance ? (
              <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-ink">{linkify(task.acceptance)}</p>
            ) : <p className="text-body-sm text-ink-muted">Nothing written yet.</p>}
          </section>
        )}

        {/* Subtasks */}
        {task.agile && (task.subtaskList.length > 0 || (canEdit && !deepest)) && (
          <section>
            <div className="mb-1.5 flex items-center gap-2">
              <h3 className={secCls}><ListTree size={14} />{task.type === 'EPIC' ? 'In this epic' : 'Subtasks'}</h3>
              <SubtaskProgress done={task.subtasks.done} total={task.subtasks.total} />
            </div>
            {task.subtaskList.length > 0 && (
              <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
                {task.subtaskList.map((c) => (
                  <li key={c.id}>
                    <button type="button" onClick={() => openTask(c.code)} className="flex w-full items-center gap-2.5 bg-card px-3 py-2 text-left hover:bg-slate-50">
                      <TypeIcon type={c.type} size={15} />
                      <span className="shrink-0 font-mono text-[11.5px] text-ink-faint">{c.code}</span>
                      <span className={cn('min-w-0 flex-1 truncate text-body-md text-ink', c.category === 'DONE' && 'text-ink-faint line-through')}>{c.title}</span>
                      <PointsBadge points={c.points} />
                      <span className="hidden shrink-0 -space-x-1.5 sm:flex">{c.assignees.slice(0, 3).map((a) => <PersonAvatar key={a.id} person={a} size={20} ring />)}</span>
                      <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide', c.category === 'DONE' ? 'bg-success-muted text-success-ink' : c.category === 'TODO' ? 'bg-slate-100 text-ink-muted' : 'bg-blue-subtle text-blue-ink')}>{c.status}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {canEdit && !deepest && (
              <form className="mt-1.5 flex gap-2" onSubmit={(e) => { e.preventDefault(); void addSubtask() }}>
                <input value={newSub} onChange={(e) => setNewSub(e.target.value)} maxLength={255} placeholder={task.type === 'EPIC' ? 'Add a task to this epic' : 'Add a subtask'} className={cn(fieldCls, 'h-8 text-body-sm')} />
                <Button size="sm" variant="secondary" type="submit" aria-label="Add subtask"><Plus size={14} /></Button>
              </form>
            )}
          </section>
        )}

        {/* Checklist */}
        <section>
          <div className="mb-1 flex items-center gap-2">
            <h3 className={secCls}><CheckSquare size={14} />Checklist</h3>
            {task.checklist.length > 0 && <span className="text-body-sm text-ink-muted">{task.checklist.filter((c) => c.isDone).length}/{task.checklist.length}</span>}
          </div>
          {task.checklist.length > 0 && (
            <div className="mb-2 h-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-success transition-all duration-300" style={{ width: `${(task.checklist.filter((c) => c.isDone).length / task.checklist.length) * 100}%` }} /></div>
          )}
          <ul className="space-y-1">
            {task.checklist.map((c) => (
              <li key={c.id} className="group -mx-2 flex items-center gap-2.5 rounded-md px-2 py-1 hover:bg-slate-100/70">
                <input type="checkbox" checked={c.isDone} disabled={!canEdit} onChange={() => {
                  // Tick at once, then save (and put it back if saving fails).
                  setTask((t) => (t ? { ...t, checklist: t.checklist.map((x) => (x.id === c.id ? { ...x, isDone: !c.isDone } : x)) } : t))
                  projectsApi.updateChecklist(c.id, { isDone: !c.isDone }).then(() => projectsApi.task(code).then((r) => onChanged(r.task))).catch((e) => { addToast({ type: 'error', message: errMsg(e) }); void load() })
                }} className="h-4 w-4 accent-primary" aria-label={c.text} />
                <span className={cn('flex-1 text-body-md text-ink', c.isDone && 'text-ink-faint line-through')}>{c.text}</span>
                {canEdit && <button type="button" onClick={() => projectsApi.deleteChecklist(c.id).then(load).catch((e) => addToast({ type: 'error', message: errMsg(e) }))} className="opacity-0 group-hover:opacity-100" aria-label="Delete item"><X size={14} className="text-ink-muted" /></button>}
              </li>
            ))}
          </ul>
          {canEdit && (
            <form className="mt-1 flex gap-2" onSubmit={async (e) => {
              e.preventDefault()
              const text = newItem.trim()
              if (!text || addingItem.current) return // Enter pressed twice
              addingItem.current = true
              try { await projectsApi.addChecklist(code, text); setNewItem(''); await load(); const r = await projectsApi.task(code); onChanged(r.task) } catch (err) { addToast({ type: 'error', message: errMsg(err) }) } finally { addingItem.current = false }
            }}>
              <input value={newItem} onChange={(e) => setNewItem(e.target.value)} placeholder="Add an item" className={cn(fieldCls, 'h-8 text-body-sm')} />
              <Button size="sm" variant="secondary" type="submit" aria-label="Add item"><Plus size={14} /></Button>
            </form>
          )}
        </section>

        {/* What it waits on, and time spent */}
        {flagOn('project-extras') && <TaskExtras code={code} canEdit={canEdit} onOpenTask={(c) => navigate(`?task=${encodeURIComponent(c)}`)} />}

        {/* Attachments */}
        <section
          onDragOver={(e) => { if (perms.canMove) e.preventDefault() }}
          onDrop={(e) => { e.preventDefault(); if (perms.canMove) uploadMany(Array.from(e.dataTransfer.files)) }}
        >
          <div className="mb-1 flex items-center justify-between">
            <h3 className={secCls}><Paperclip size={14} />Attachments{task.attachments.length > 0 && <span className="font-normal text-ink-faint">{task.attachments.length}</span>}</h3>
            {perms.canMove && <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-body-sm font-medium text-ink-muted hover:bg-slate-100 hover:text-ink" disabled={uploading}><Upload size={13} /> {uploading ? 'Uploading…' : 'Add file'}</button>}
            <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => { uploadMany(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          </div>
          {task.attachments.length === 0 ? <p className="text-body-sm text-ink-muted">{perms.canMove ? 'Drop a file here or use Add file (25 MB max).' : 'No files.'}</p> : (
            <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
              {task.attachments.map((a) => (
                <li key={a.id} className="flex items-center gap-2.5 px-3 py-2 text-body-sm hover:bg-slate-50">
                  <Paperclip size={14} className="text-ink-muted" />
                  <AttachmentName file={a} />
                  <span className="tabular-nums text-ink-faint">{fmtBytes(a.size)}</span>
                  <a href={(import.meta.env.VITE_API_URL ?? '/api') + a.downloadUrl.replace(/^\/api/, '')} className="text-ink-muted hover:text-primary-ink" aria-label={`Download ${a.originalName}`}><Download size={14} /></a>
                  {(a.uploadedBy.id === meId || perms.canManage) && <button type="button" onClick={() => askDeleteFile(a)} aria-label={`Delete ${a.originalName}`} title="Delete"><Trash2 size={14} className="text-ink-muted hover:text-danger-ink" /></button>}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Reviews */}
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h3 className={secCls}><ClipboardCheck size={14} />Reviews{task.reviews.length > 0 && <span className="font-normal text-ink-faint">{task.reviews.length}</span>}</h3>
            {!reviewOpen && <button type="button" onClick={() => setReviewOpen(true)} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-body-sm font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"><Plus size={13} /> Add review</button>}
          </div>
          {reviewOpen && (
            <div className="mb-2">
              <ReviewForm
                onCancel={() => setReviewOpen(false)}
                onSubmit={async (v) => {
                  try { await projectsApi.addReview(code, v); setReviewOpen(false); await load(); const r = await projectsApi.task(code); onChanged(r.task); addToast({ type: 'success', message: 'Review posted' }); return true } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not post the review') }); return false }
                }}
              />
            </div>
          )}
          {task.reviews.length === 0 && !reviewOpen
            ? <p className="text-body-sm text-ink-muted">No reviews yet. Use Add review to approve the work or ask for changes.</p>
            : (
              <ul className="space-y-2">
                {task.reviews.map((rv) => (
                  <ReviewItem key={rv.id} review={rv} canDelete={rv.reviewer.id === meId || !!perms.canManage}
                    onDelete={() => projectsApi.deleteReview(rv.id).then(load).then(() => projectsApi.task(code).then((r) => onChanged(r.task))).catch((e) => addToast({ type: 'error', message: errMsg(e) }))} />
                ))}
              </ul>
            )}
        </section>

        {/* Comments / activity */}
        <section>
          <div className="mb-4 inline-flex rounded-lg bg-slate-100 p-0.5 ring-1 ring-inset ring-line/60">
            {(['comments', 'activity'] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)} className={cn('inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-body-sm font-medium transition-colors', tab === t ? 'bg-card text-ink shadow-[0_1px_2px_rgb(var(--shadow)/0.08),0_0_0_1px_rgb(var(--line-strong)/0.5)]' : 'text-ink-muted hover:text-ink')}>
                {t === 'comments' ? <><MessageSquare size={13} /> Comments{task.comments.length > 0 && <span className="text-ink-faint">{task.comments.length}</span>}</> : <><History size={13} /> Activity</>}
              </button>
            ))}
          </div>
          {tab === 'comments' ? (
            <div>
              {task.comments.length === 0 && <p className="py-2 text-body-sm text-ink-muted">No comments yet. Start the discussion below.</p>}
              <ul className="mb-4 space-y-4">
                {task.comments.map((c) => (
                  <Comment key={c.id} comment={c} files={task.attachments.filter((a) => a.commentId === c.id)} members={people} mine={c.author.id === meId} canDelete={c.author.id === meId || !!perms.canManage} onChanged={load}
                    onAskDelete={(files) => setAsk({ title: 'Delete this comment?', text: files > 0 ? `The comment is removed for everyone. Its ${files === 1 ? 'file stays' : `${files} files stay`} with the task, under Attachments.` : 'The comment is removed for everyone.', yes: 'Delete comment', run: async () => { await projectsApi.deleteComment(c.id); await load() } })}
                    canDeleteFile={(a) => a.uploadedBy.id === meId || !!perms.canManage} onDeleteFile={askDeleteFile} />
                ))}
              </ul>
              <TaskCommentBox key={code} code={code} members={people} canAttach={!!perms.canMove} onPosted={async () => { await load(); const r = await projectsApi.task(code); onChanged(r.task) }} />
            </div>
          ) : (
            <ActivityList rows={activity} columns={columns} people={people} labels={labels} />
          )}
        </section>
      </div>

      {/* Details panel: status, people, dates, priority, labels, watchers, extension. */}
      <aside className="space-y-5 border-t border-line bg-sidebar/60 p-5 sm:p-6 lg:overflow-y-auto lg:border-l lg:border-t-0">
        <h3 className="text-[12px] font-medium text-ink-faint">Properties</h3>
          {/* Fields */}
          <dl className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-body-md">
            <dt className={dtCls}>Status</dt>
            <dd className="relative">
              {status && <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"><StatusIcon name={status.name} category={status.category} color={status.color} size={14} /></span>}
              <select value={task.columnId} disabled={!perms.canMove} onChange={(e) => move(e.target.value)} className={cn(propCls, 'w-full pl-8')} aria-label="Status">
                {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </dd>
            {task.agile && (
              <>
                <dt className={dtCls}>Type</dt>
                <dd className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"><TypeIcon type={task.type} size={14} /></span>
                  <select value={task.type} disabled={!canEdit} onChange={(e) => patch({ type: e.target.value as TaskType })} className={cn(propCls, 'w-full pl-8')} aria-label="Type">
                    {TASK_TYPES.map((t) => <option key={t} value={t} disabled={t === 'EPIC' && !!task.parent}>{TYPE_META[t].label}</option>)}
                  </select>
                </dd>
                <dt className={dtCls}>Story points</dt>
                <dd>
                  <select value={task.points ?? ''} disabled={!canEdit} onChange={(e) => patch({ points: e.target.value === '' ? null : Number(e.target.value) })} className={cn(propCls, 'w-full tabular-nums')} aria-label="Story points">
                    <option value="">Not sized</option>
                    {[...new Set([...(task.points != null ? [task.points] : []), 0.5, ...POINT_CHOICES, 21])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{fmtPoints(n)}</option>)}
                  </select>
                </dd>
                <dt className={dtCls}>Sprint</dt>
                <dd>
                  <select value={task.sprintId ?? ''} disabled={!perms.canMove} onChange={(e) => patch({ sprintId: e.target.value || null })} className={cn(propCls, 'w-full')} aria-label="Sprint">
                    <option value="">Backlog (no sprint)</option>
                    {task.sprint && task.sprint.state === 'DONE' && <option value={task.sprint.id} disabled>{task.sprint.name} (completed)</option>}
                    {task.sprint && task.sprint.state !== 'DONE' && !sprints.some((sp) => sp.id === task.sprint!.id) && <option value={task.sprint.id}>{task.sprint.name}</option>}
                    {sprints.filter((sp) => sp.state !== 'DONE').map((sp) => <option key={sp.id} value={sp.id}>{sp.name}{sp.state === 'ACTIVE' ? ' (running)' : ''}</option>)}
                  </select>
                </dd>
                {task.type !== 'EPIC' && (
                  <>
                    <dt className={dtCls}>Part of</dt>
                    <dd>
                      <select value={task.parent?.id ?? ''} disabled={!canEdit} onChange={(e) => patch({ parentId: e.target.value || null })} className={cn(propCls, 'w-full')} aria-label="Part of (parent)">
                        <option value="">Nothing</option>
                        {task.parent && !projectTasks.some((t) => t.id === task.parent!.id) && <option value={task.parent.id}>{task.parent.code} · {task.parent.title}</option>}
                        {projectTasks.filter((t) => t.id !== task.id && t.parent?.id !== task.id && !(t.parent && projectTasks.find((x) => x.id === t.parent!.id)?.parent) && (t.category !== 'DONE' || t.id === task.parent?.id)).map((t) => <option key={t.id} value={t.id}>{t.code} · {t.title.length > 48 ? `${t.title.slice(0, 48)}…` : t.title}</option>)}
                      </select>
                    </dd>
                  </>
                )}
              </>
            )}
            {task.page && (
              <>
                <dt className={dtCls}>{task.page.role === 'REVIEW' ? 'To approve' : 'Handed over'}</dt>
                <dd className="flex h-8 items-center px-2.5">
                  <Link to={taskPageLink(task.projectKey, task.page)} className="inline-flex min-w-0 items-center gap-1.5 font-medium text-primary-ink hover:underline">
                    <FileText size={14} className="shrink-0" /><span className="truncate">{task.page.kind === 'DOC' ? 'Open the page' : 'Open it in Files'}</span>
                  </Link>
                </dd>
              </>
            )}
            <dt className={dtCls}>Assigned by</dt>
            <dd className="flex h-8 items-center gap-2 px-2.5 text-ink"><PersonAvatar person={task.createdBy} size={20} /><span className="truncate">{task.createdBy.name}</span> <span className="shrink-0 text-body-sm text-ink-faint">{fmtAgo(task.createdAt)}</span></dd>
            <dt className={dtCls}>Assigned to</dt>
            <dd><PeoplePicker quiet popoverWidth="w-full" people={people} value={task.assignees.map((a) => a.id)} onChange={(ids) => patch({ assigneeIds: ids })} disabled={!canEdit} /></dd>
            <dt className={dtCls}>Start date</dt>
            <dd><input type="datetime-local" defaultValue={toLocalInput(task.startAt)} key={`s${task.startAt}`} disabled={!canEdit} onBlur={(e) => { const v = fromLocalInput(e.target.value); if (v !== task.startAt) patch({ startAt: v }) }} className={cn(propCls, 'w-full')} aria-label="Start date" /></dd>
            <dt className={dtCls}>End date</dt>
            <dd className="flex items-center gap-2">
              <input type="datetime-local" defaultValue={toLocalInput(task.dueAt)} key={task.dueAt ?? 'none'} disabled={!perms.canChangeDue} onBlur={(e) => { const v = fromLocalInput(e.target.value); if (v !== task.dueAt) patch({ dueAt: v }) }} className={cn(propCls, 'w-full', task.isOverdue && 'text-danger-ink')} aria-label="End date (due)" />
              {perms.canChangeDue && task.dueAt && <button type="button" className="text-body-sm text-ink-muted hover:text-danger-ink" onClick={() => patch({ dueAt: null })}>Clear</button>}
            </dd>
            <dt className={dtCls}>Priority</dt>
            <dd className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"><PriorityGlyph priority={task.priority} size={14} /></span>
              <select value={task.priority} disabled={!canEdit} onChange={(e) => patch({ priority: e.target.value as PmPriority })} className={cn(propCls, 'w-full pl-8')} aria-label="Priority">
                {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_META[p].label}</option>)}
              </select>
            </dd>
            <dt className={dtCls}>Labels</dt>
            <dd>
              <LabelPicker quiet popoverWidth="w-full" labels={labels} value={task.labels.map((l) => l.id)} disabled={!canEdit} onChange={(ids) => patch({ labelIds: ids })}
                onCreate={async (name) => { try { const r = await projectsApi.createLabel(task.projectKey, { name }); onLabelCreated(r.label); return r.label } catch (e) { addToast({ type: 'error', message: errMsg(e) }); return null } }} />
            </dd>
            <TimeRows source={timeSource} canEdit={canEdit} dtCls={dtCls} fieldClassName={propCls} onChanged={load} />
            <dt className={dtCls}>Watching</dt>
            <dd className="flex items-center gap-2">
              <span className="flex -space-x-1.5">{task.watchers.slice(0, 6).map((w) => <PersonAvatar key={w.id} person={w} size={22} ring />)}</span>
              {task.watchers.some((w) => w.id === meId)
                ? <button type="button" className="inline-flex items-center gap-1 text-body-sm text-ink-muted hover:text-ink" onClick={() => projectsApi.watch(code, false).then(load)}><BellOff size={13} /> Stop watching</button>
                : <button type="button" className="inline-flex items-center gap-1 text-body-sm text-primary-ink" onClick={() => projectsApi.watch(code, true).then(load)}><Bell size={13} /> Watch</button>}
            </dd>
          </dl>

          {/* Extension */}
          {(pendingExt || perms.canRequestExtension) && (
            <div className="rounded-lg border border-line bg-card p-3 shadow-xs">
              {pendingExt ? (
                <div className="space-y-2 text-body-sm">
                  <p className="text-ink"><b>{pendingExt.requestedBy.name}</b> asked to move the due date to <b>{fmtDateTime(pendingExt.requestedDueAt)}</b>.</p>
                  <p className="text-ink-muted">"{pendingExt.reason}"</p>
                  {perms.canDecideExtension ? (
                    <DecideExtension id={pendingExt.id} onDone={async () => { await load(); const r = await projectsApi.task(code); onChanged(r.task) }} />
                  ) : <p className="text-ink-muted">Waiting for the assigner or a project admin to decide.</p>}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 text-body-sm">
                  <span className="text-ink-muted">Need more time?</span>
                  <Button size="sm" variant="secondary" leadingIcon={<CalendarClock size={14} />} onClick={() => setExtOpen(true)}>Request extension</Button>
                </div>
              )}
            </div>
          )}

      </aside>
      </div>
    )
  })()

  async function uploadMany(files: File[]) {
    if (!files.length) return
    setUploading(true)
    for (const f of files) {
      if (f.size > 25 * 1024 * 1024) { addToast({ type: 'error', message: `${f.name} is over 25 MB` }); continue }
      try { await projectsApi.uploadAttachment(code, f) } catch (e) { addToast({ type: 'error', message: `${f.name}: ${errMsg(e, 'upload failed')}` }) }
    }
    try { await load(); const r = await projectsApi.task(code); onChanged(r.task) } finally { setUploading(false) }
  }

  /** The whole ticket as text (what to do, where the work lives, checklist, files, comments) to paste into Claude. */
  async function copyForClaude() {
    try {
      const r = await projectsApi.taskBrief(code)
      await copyText(r.text)
      addToast({ type: 'success', message: `${code} copied for Claude. Paste it into Claude and say "do this".` })
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-center justify-center sm:p-4 lg:p-8">
      <div className="absolute inset-0 animate-fade-in bg-black/40 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={task ? `${task.code} ${task.title}` : 'Task'} className="relative flex h-full w-full max-w-6xl animate-scale-in flex-col overflow-hidden bg-card shadow-overlay focus:outline-none sm:h-[92vh] sm:rounded-xl sm:border sm:border-line">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4 sm:px-5">
          {task && <span className="truncate text-body-sm text-ink-muted">{task.projectName}</span>}
          {task && <span className="text-ink-faint">/</span>}
          <span className="font-mono text-body-sm font-medium text-ink">{code}</span>
          {status && (
            <span className="hidden h-6 items-center gap-1.5 rounded-md border border-line bg-card px-2 text-body-sm font-medium text-ink shadow-xs sm:inline-flex">
              <StatusIcon name={status.name} category={status.category} color={status.color} size={13} />{status.name}
            </span>
          )}
          <div className="ml-auto flex items-center gap-1">
            <IconBtn label="Copy link" onClick={() => { navigator.clipboard?.writeText(`${window.location.origin}/app/projects/${task?.projectKey ?? code.split('-')[0]}?task=${code}`); addToast({ type: 'success', message: 'Link copied' }) }}><Link2 size={16} /></IconBtn>
            <IconBtn label="Share to chat" onClick={() => navigate(`/app/chat?share=${encodeURIComponent(code)}`)}><MessagesSquare size={16} /></IconBtn>
            <IconBtn label="Copy code" onClick={() => { navigator.clipboard?.writeText(code); addToast({ type: 'success', message: `${code} copied` }) }}><Copy size={16} /></IconBtn>
            <button type="button" onClick={copyForClaude} title="Copy the whole ticket (description, checklist, files, comments) to paste into Claude"
              className="ml-1 mr-1 inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-card px-2.5 text-body-sm font-medium text-ink shadow-xs hover:bg-slate-50"><Bot size={14} /> <span className="hidden sm:inline">Copy for Claude</span></button>
            {perms?.canDelete && <IconBtn label="Delete task" onClick={() => setConfirmDelete(true)}><Trash2 size={16} /></IconBtn>}
            <IconBtn label="Close" onClick={onClose}><X size={18} /></IconBtn>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto lg:overflow-hidden">{body}</div>
      </div>

      {extOpen && task && <ExtensionModal code={code} dueAt={task.dueAt} onClose={() => setExtOpen(false)} onDone={() => { setExtOpen(false); load() }} />}
      {ask && (
        <Modal open onClose={() => { if (!asking) setAsk(null) }} title={ask.title} size="sm" footer={<><Button variant="secondary" disabled={asking} onClick={() => setAsk(null)}>Cancel</Button><Button variant="danger" disabled={asking} onClick={async () => { setAsking(true); try { await ask.run(); setAsk(null) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setAsking(false) } }}>{asking ? 'Deleting…' : ask.yes}</Button></>}>
          <p className="break-words text-body-md text-ink">{ask.text}</p>
        </Modal>
      )}
      {confirmDelete && (
        <Modal open onClose={() => setConfirmDelete(false)} title={`Delete ${code}?`} size="sm" footer={<><Button variant="secondary" onClick={() => setConfirmDelete(false)}>Cancel</Button><Button variant="danger" onClick={async () => { try { await projectsApi.deleteTask(code); onDeleted(code); addToast({ type: 'success', message: `${code} deleted` }) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }}>Delete</Button></>}>
          <p className="text-body-md text-ink">The task, its comments and files will be removed from the board.</p>
        </Modal>
      )}
    </div>,
    document.body,
  )
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} title={label} aria-label={label} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink">{children}</button>
}

function linkify(text: string): React.ReactNode[] {
  const parts = text.split(/(https?:\/\/[^\s)]+)/g)
  return parts.map((p, i) => (/^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer noopener" className="text-primary-ink underline">{p}</a> : p))
}

function Comment({ comment, files, members, mine, canDelete, onChanged, onAskDelete, canDeleteFile, onDeleteFile }: {
  comment: TaskDetail['comments'][number]; files: TaskDetail['attachments']; members: { id: string; name: string }[]; mine: boolean; canDelete: boolean; onChanged: () => void
  /** Ask before the comment is deleted (it is told how many files it has). */
  onAskDelete: (files: number) => void
  canDeleteFile: (a: TaskDetail['attachments'][number]) => boolean
  onDeleteFile: (a: TaskDetail['attachments'][number]) => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(comment.body)
  const { addToast } = useToast()
  return (
    <li className="group flex gap-3">
      <PersonAvatar person={comment.author} size={26} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-body-md font-medium text-ink">{comment.author.name}</span>
          <span className="text-body-sm text-ink-faint" title={fmtDateTime(comment.createdAt)}>{fmtAgo(comment.createdAt)}{comment.editedAt ? ' · edited' : ''}</span>
          <span className="ml-auto flex gap-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            {mine && !editing && <button type="button" onClick={() => setEditing(true)} className="text-body-sm text-ink-muted hover:text-ink">Edit</button>}
            {canDelete && !editing && <button type="button" onClick={() => onAskDelete(files.length)} className="text-body-sm text-ink-muted hover:text-danger-ink">Delete</button>}
          </span>
        </div>
        {editing ? (
          <div className="mt-1">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} className={cn(fieldCls, 'h-auto py-2 text-body-sm')} />
            <div className="mt-1 flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => { setText(comment.body); setEditing(false) }}>Cancel</Button>
              <Button size="sm" leadingIcon={<Check size={14} />} onClick={async () => { try { await projectsApi.editComment(comment.id, text); setEditing(false); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }}>Save</Button>
            </div>
          </div>
        ) : comment.body ? <p className="mt-0.5 whitespace-pre-wrap break-words text-body-md leading-relaxed text-ink">{highlightMentions(comment.body, comment.mentions, members)}</p> : null}
        {!editing && <CommentFileList files={files} canDelete={canDeleteFile} onDelete={onDeleteFile} />}
      </div>
    </li>
  )
}

const ACTION_TEXT: Record<string, string> = {
  created: 'created the task',
  title_changed: 'renamed the task',
  description_changed: 'updated the description',
  status_changed: 'moved the task',
  assigned: 'assigned',
  unassigned: 'unassigned',
  due_changed: 'changed the due date',
  priority_changed: 'changed the priority',
  label_added: 'added a label',
  label_removed: 'removed a label',
  comment_added: 'commented',
  review_added: 'reviewed the task',
  review_deleted: 'deleted a review',
  attachment_added: 'attached a file',
  attachment_removed: 'removed a file',
  checklist_updated: 'updated the checklist',
  extension_requested: 'requested an extension',
  extension_approved: 'approved the extension',
  extension_rejected: 'rejected the extension',
  became_overdue: 'Task became overdue',
  completed: 'completed the task',
  type_changed: 'changed the type',
  points_changed: 'changed the story points',
  acceptance_changed: 'updated the acceptance criteria',
  parent_changed: 'changed what it is part of',
  sprint_changed: 'moved it',
  reopened: 'reopened the task',
  restored: 'put the task back on the board',
  deleted: 'deleted the task',
}

function ActivityList({ rows, people }: { rows: ActivityRow[] | null; columns: BoardColumn[]; people: { id: string; name: string }[]; labels: Label[] }) {
  if (!rows) return <p className="py-2 text-body-sm text-ink-muted">Loading…</p>
  if (!rows.length) return <p className="py-2 text-body-sm text-ink-muted">No activity yet.</p>
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? 'someone'
  const detail = (r: ActivityRow): string => {
    const m = (r.meta ?? {}) as Record<string, unknown>
    if (r.action === 'status_changed') return ` from ${m.from} to ${m.to}`
    if (r.action === 'assigned' || r.action === 'unassigned') return ` ${((m.userIds as string[]) ?? []).map(name).join(', ')}`
    if (r.action === 'due_changed') return m.to ? ` to ${fmtDateTime(String(m.to))}` : ' (removed)'
    if (r.action === 'priority_changed') return ` from ${String(m.from).toLowerCase()} to ${String(m.to).toLowerCase()}`
    if (r.action === 'title_changed') return ` to "${m.to}"`
    if (r.action === 'type_changed') return ` from ${String(m.from).toLowerCase()} to ${String(m.to).toLowerCase()}`
    if (r.action === 'points_changed') return m.to == null ? ' (cleared)' : ` to ${m.to}`
    if (r.action === 'parent_changed') return m.to ? ` to ${m.to}` : ` (no longer part of ${m.from})`
    if (r.action === 'sprint_changed') return `${m.carried ? ' (not finished when the sprint was completed)' : ''} from ${m.from ?? 'the backlog'} to ${m.to ?? 'the backlog'}`
    if (r.action === 'attachment_added' || r.action === 'attachment_removed') return ` ${m.name}`
    if (r.action === 'review_added') return m.verdict === 'APPROVED' ? ': approved' : m.verdict === 'CHANGES_REQUESTED' ? ': changes requested' : ''
    return ''
  }
  return (
    <ul className="relative space-y-3 before:absolute before:bottom-2 before:left-[9.5px] before:top-2 before:w-px before:bg-line">
      {rows.map((r) => (
        <li key={r.id} className="relative flex items-start gap-2.5 text-body-sm">
          {r.user ? <PersonAvatar person={r.user} size={20} /> : <span className="flex h-5 w-5 items-center justify-center rounded-full bg-danger/10"><AlertTriangle size={11} className="text-danger-ink" /></span>}
          <span className="flex-1 pt-0.5 text-ink-muted">{r.user && <span className="font-medium text-ink">{r.user.name} </span>}{ACTION_TEXT[r.action] ?? r.action.replace(/_/g, ' ')}{detail(r)}</span>
          <span className="shrink-0 pt-0.5 text-ink-faint" title={fmtDateTime(r.createdAt)}>{fmtAgo(r.createdAt)}</span>
        </li>
      ))}
    </ul>
  )
}

function ExtensionModal({ code, dueAt, onClose, onDone }: { code: string; dueAt: string | null; onClose: () => void; onDone: () => void }) {
  const { addToast } = useToast()
  const [when, setWhen] = useState(toLocalInput(dueAt ? new Date(Math.max(Date.now(), new Date(dueAt).getTime()) + 86400000).toISOString() : null))
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal open onClose={onClose} title="Request more time" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !when || reason.trim().length < 3} onClick={async () => {
      setBusy(true)
      try { await projectsApi.requestExtension(code, fromLocalInput(when)!, reason.trim()); addToast({ type: 'success', message: 'Request sent' }); onDone() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
    }}>Send request</Button></>}>
      <div className="space-y-3">
        <p className="text-body-sm text-ink-muted">Current due date: {dueAt ? fmtDateTime(dueAt) : 'none'}. The person who assigned the task or a project admin will approve or reject it.</p>
        <div>
          <label className="mb-1 block text-body-sm font-semibold text-ink" htmlFor="ext-when">New due date</label>
          <input id="ext-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className={fieldCls} />
        </div>
        <div>
          <label className="mb-1 block text-body-sm font-semibold text-ink" htmlFor="ext-why">Reason</label>
          <textarea id="ext-why" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className={cn(fieldCls, 'h-auto py-2')} placeholder="What's holding it up?" />
        </div>
      </div>
    </Modal>
  )
}

function DecideExtension({ id, onDone }: { id: string; onDone: () => void }) {
  const { addToast } = useToast()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async (d: 'approve' | 'reject') => {
    setBusy(true)
    try { await projectsApi.decideExtension(id, d, note.trim() || undefined); addToast({ type: 'success', message: d === 'approve' ? 'Extension approved' : 'Extension rejected' }); onDone() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={cn(fieldCls, 'h-8 flex-1 text-body-sm')} />
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => go('reject')}>Reject</Button>
      <Button size="sm" disabled={busy} onClick={() => go('approve')}>Approve</Button>
    </div>
  )
}
