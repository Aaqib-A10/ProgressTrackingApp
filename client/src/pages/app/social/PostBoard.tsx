import { useMemo, useState } from 'react'
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { AlertTriangle, CalendarClock, Clock, Image as ImageIcon, MessageSquare, Plus } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { FORMATS, STAGES, assetHref, socialApi, type Format, type PostCard, type PostDetail, type Project, type Stage, type Step } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { FORMAT_LABEL, NetworkMark, NetworkRow, PillarChip, STAGE_META, StageChip, dateOnly, networkLabel, num, when } from './socialUi'

/**
 * The posts of a social project as a board (one column for each stage; a card dropped on another
 * column takes the step that leads there, and asks what the step needs), and as a list.
 */

const STEP_TO: Record<Stage, Step> = { DRAFT: 'REOPEN', DESIGN: 'BRIEF', REVIEW: 'SUBMIT', CHANGES: 'CHANGES', APPROVED: 'APPROVE', SCHEDULED: 'SCHEDULE', PUBLISHED: 'PUBLISH' }
const WHY_NOT: Partial<Record<Stage, string>> = {
  REVIEW: 'Only a post that is not approved yet can be sent for approval',
  CHANGES: 'Only the person asked to approve it, or whoever runs the project, sends a post back',
  APPROVED: 'Only the person it was sent to, or whoever runs the project, approves a post',
  SCHEDULED: 'A post is scheduled once it is approved',
  PUBLISHED: 'A post is marked published once it is approved',
  DESIGN: 'A post goes to the designer before it is approved',
  DRAFT: 'Only whoever runs the project takes an approved post back to draft',
}

/** What a card says about who the post waits for. */
/** How a published post did, in a few words: the first three numbers that were typed for it. */
function resultLine(r: NonNullable<PostCard['results']>): string {
  const parts: string[] = []
  if (r.reach != null) parts.push(`Reach ${num(r.reach)}`)
  if (r.views != null) parts.push(`${num(r.views)} views`)
  if (r.likes != null) parts.push(`${num(r.likes)} likes`)
  if (r.comments != null) parts.push(`${num(r.comments)} comments`)
  if (r.shares != null) parts.push(`${num(r.shares)} shares`)
  if (r.saves != null) parts.push(`${num(r.saves)} saves`)
  if (r.clicks != null) parts.push(`${num(r.clicks)} clicks`)
  return parts.slice(0, 3).join(' · ')
}

function waitingLine(p: PostCard): { text: string; tone?: 'danger' | 'warning' } | null {
  if (p.stage === 'DESIGN' || p.stage === 'CHANGES') {
    if (p.designer && !p.designReadyAt) {
      const late = !!p.designDueAt && new Date(p.designDueAt) < new Date()
      return { text: p.designDueAt ? `${p.designer.name.split(' ')[0]} · due ${dateOnly(p.designDueAt)}` : `With ${p.designer.name.split(' ')[0]}`, tone: late ? 'danger' : undefined }
    }
    if (p.designer && p.designReadyAt) return { text: 'Design ready' }
    if (p.stage === 'CHANGES') return { text: 'Sent back', tone: 'warning' }
  }
  if (p.stage === 'REVIEW') return { text: p.reviewer ? `Waiting for ${p.reviewer.name.split(' ')[0]}` : 'Waiting for approval' }
  if (p.stage === 'SCHEDULED' && p.scheduledAt) return { text: when(p.scheduledAt), tone: new Date(p.scheduledAt) < new Date() ? 'warning' : undefined }
  if (p.stage === 'PUBLISHED' && p.publishedAt) return { text: `Live ${fmtAgo(p.publishedAt)}` }
  if (p.stage === 'APPROVED') return { text: p.approvedBy ? `Approved by ${p.approvedBy.name.split(' ')[0]}` : 'Approved' }
  return null
}

export function PostCardView({ post, onOpen, showProject, showStage, className }: { post: PostCard; onOpen?: () => void; showProject?: boolean; showStage?: boolean; className?: string }) {
  const wait = waitingLine(post)
  return (
    <div role={onOpen ? 'button' : undefined} tabIndex={onOpen ? 0 : undefined} onClick={onOpen} onKeyDown={(e) => { if (onOpen && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen() } }}
      className={cn('group w-full rounded-lg border border-line bg-card text-left shadow-xs transition-[border-color,box-shadow] hover:border-line-strong hover:shadow-card focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40', onOpen && 'cursor-pointer', className)}>
      {post.cover && (
        <div className="aspect-[16/9] w-full overflow-hidden rounded-t-lg border-b border-line bg-slate-100">
          <img src={`${assetHref(post.cover)}?inline=1&w=480`} alt="" loading="lazy" decoding="async" draggable={false} className="h-full w-full object-cover" />
        </div>
      )}
      <div className="space-y-1.5 p-2.5">
        {(showProject || showStage) && (
          <div className="flex items-center justify-between gap-2">
            {showProject && <span className="truncate text-[11px] font-medium text-ink-muted">{post.project.name}</span>}
            {showStage && <StageChip stage={post.stage} />}
          </div>
        )}
        <p className="line-clamp-2 text-[13.5px] font-medium leading-[18px] text-ink">{post.title}</p>
        {post.preview && <p className="line-clamp-2 text-[12px] leading-[17px] text-ink-muted">{post.preview}</p>}
        <div className="flex flex-wrap items-center gap-1.5">
          <NetworkRow accounts={post.accounts} size={17} />
          <span className="rounded bg-slate-100 px-1.5 py-px text-[10.5px] font-medium text-ink-muted">{FORMAT_LABEL[post.format] ?? post.format}</span>
          <PillarChip pillar={post.pillar} />
        </div>
        {post.changedAfterApproval && <p className="flex items-center gap-1 text-[11.5px] font-medium text-warning-ink"><AlertTriangle size={12} /> Changed after approval</p>}
        {post.sendFailed && <p className="flex items-center gap-1 text-[11.5px] font-medium text-danger-ink"><AlertTriangle size={12} /> Not posted: open it to see why</p>}
        {post.stage === 'SCHEDULED' && !post.sendFailed && post.accounts.some((a) => a.auto) && <p className="text-[11.5px] text-ink-muted">{post.accounts.every((a) => a.auto) ? 'Metriq posts it' : `Metriq posts ${post.accounts.filter((a) => a.auto).length} of ${post.accounts.length}; the rest by hand`}</p>}
        {post.stage === 'PUBLISHED' && post.results && <p className="overflow-hidden text-ellipsis whitespace-nowrap text-[11.5px] tabular-nums text-ink-muted">{resultLine(post.results)}</p>}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className={cn('flex min-w-0 items-center gap-1 truncate text-[11.5px]', wait?.tone === 'danger' ? 'font-medium text-danger-ink' : wait?.tone === 'warning' ? 'text-warning-ink' : 'text-ink-muted')}>
            {wait && (post.stage === 'SCHEDULED' ? <CalendarClock size={12} className="shrink-0" /> : wait.tone === 'danger' ? <Clock size={12} className="shrink-0" /> : null)}
            <span className="truncate">{wait?.tone === 'danger' ? `Late · ${wait.text}` : wait?.text ?? (post.scheduledAt ? `Planned ${dateOnly(post.scheduledAt)}` : '')}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-ink-faint">
            {post.assetCount > 0 && !post.cover && <span className="inline-flex items-center gap-0.5"><ImageIcon size={11} />{post.assetCount}</span>}
            {post.round > 1 && <span title={`Round ${post.round} of the creative`}>R{post.round}</span>}
            {post.comments > 0 && <span className="inline-flex items-center gap-0.5"><MessageSquare size={11} />{post.comments}</span>}
            {(post.stage === 'DESIGN' || post.stage === 'CHANGES') && post.designer ? <PersonAvatar person={post.designer} size={18} /> : post.owner ? <PersonAvatar person={post.owner} size={18} /> : null}
          </span>
        </div>
      </div>
    </div>
  )
}

// ---------- Board ----------

function DragCard({ post, onOpen }: { post: PostCard; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: post.id, disabled: post.steps.length === 0 })
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} className={cn('touch-manipulation', isDragging && 'opacity-40')}>
      <PostCardView post={post} onOpen={onOpen} />
    </div>
  )
}

function Column({ stage, posts, onOpen, onAdd, dragging, last = false }: { stage: Stage; posts: PostCard[]; onOpen: (id: string) => void; onAdd?: () => void; dragging: PostCard | null; /** The last column: room under its last post, clear of the Ask Metra button in the corner. */ last?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage })
  const meta = STAGE_META[stage]
  const target = !!dragging && dragging.stage !== stage
  const allowed = target && dragging!.steps.includes(STEP_TO[stage])
  return (
    <div ref={setNodeRef} className={cn('flex w-[264px] shrink-0 flex-col rounded-card border bg-slate-50/70 transition-colors', isOver && target ? (allowed ? 'border-primary/50 bg-primary/[0.06]' : 'border-danger/40 bg-danger/[0.05]') : 'border-line')}>
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-2.5">
        <span className={cn('h-2 w-2 rounded-full', meta.dot)} />
        <span className="text-[13px] font-semibold text-ink">{meta.label}</span>
        <span className="text-[12px] tabular-nums text-ink-faint">{posts.length}</span>
        {onAdd && <button type="button" onClick={onAdd} className="ml-auto rounded-md p-1 text-ink-muted hover:bg-slate-200 hover:text-ink" aria-label="New post" title="New post"><Plus size={14} /></button>}
      </div>
      <div className={cn('flex min-h-[80px] flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2', last && 'md:pb-24')}>
        {posts.map((p) => <DragCard key={p.id} post={p} onOpen={() => onOpen(p.id)} />)}
        {!posts.length && <p className="px-2 py-5 text-center text-[12px] text-ink-faint">{isOver && target ? (allowed ? `Drop to move to ${meta.label.toLowerCase()}` : 'Cannot move here') : meta.hint}</p>}
      </div>
    </div>
  )
}

export function PostBoard({ posts, onOpen, onStep, onAdd }: { posts: PostCard[]; onOpen: (id: string) => void; onStep: (post: PostCard, step: Step) => void; onAdd?: () => void }) {
  const { addToast } = useToast()
  const [active, setActive] = useState<PostCard | null>(null)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  )
  const byStage = useMemo(() => {
    const m = Object.fromEntries(STAGES.map((s) => [s, [] as PostCard[]])) as Record<Stage, PostCard[]>
    for (const p of posts) (m[p.stage] ?? m.DRAFT).push(p)
    // Scheduled posts in the order they go out; published ones newest first.
    m.SCHEDULED.sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''))
    m.PUBLISHED.sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
    return m
  }, [posts])

  function start(e: DragStartEvent) { setActive(posts.find((p) => p.id === e.active.id) ?? null) }
  function end(e: DragEndEvent) {
    const post = active
    setActive(null)
    const to = e.over?.id as Stage | undefined
    if (!post || !to || to === post.stage) return
    const step = STEP_TO[to]
    if (!post.steps.includes(step)) { addToast({ type: 'error', message: WHY_NOT[to] ?? 'You cannot move this post there' }); return }
    onStep(post, step)
  }

  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={start} onDragEnd={end} onDragCancel={() => setActive(null)}>
      {/* From tablets up, as tall as the place the page gives the board (down to the bottom of the screen): the columns stretch to it and their posts scroll inside them. */}
      <div className="flex gap-3 overflow-x-auto pb-3 md:h-full" style={{ minHeight: 320 }}>
        {STAGES.map((s, i) => <Column key={s} last={i === STAGES.length - 1} stage={s} posts={byStage[s]} onOpen={onOpen} onAdd={s === 'DRAFT' ? onAdd : undefined} dragging={active} />)}
      </div>
      <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' }}>
        {active && <PostCardView post={active} className="w-[248px] rotate-1 shadow-overlay" />}
      </DragOverlay>
    </DndContext>
  )
}

// ---------- List ----------

export function PostList({ posts, onOpen, showProject }: { posts: PostCard[]; onOpen: (id: string) => void; showProject?: boolean }) {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-card">
      <div className="hidden grid-cols-[minmax(0,2.4fr)_130px_120px_minmax(0,1fr)_minmax(0,1fr)_120px] items-center gap-4 border-b border-line bg-slate-50/70 px-4 py-2 text-[11.5px] font-medium text-ink-muted md:grid">
        <span>Post</span><span>Stage</span><span>Accounts</span><span>With</span><span>Pillar</span><span>Date</span>
      </div>
      {posts.map((p) => {
        const wait = waitingLine(p)
        const date = p.publishedAt ?? p.scheduledAt
        return (
          <div key={p.id} role="button" tabIndex={0} onClick={() => onOpen(p.id)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(p.id) }}
            className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-line px-4 py-2.5 last:border-b-0 hover:bg-slate-50 focus:outline-none focus-visible:bg-slate-50 md:grid-cols-[minmax(0,2.4fr)_130px_120px_minmax(0,1fr)_minmax(0,1fr)_120px]">
            <div className="flex min-w-0 items-center gap-3">
              {p.cover ? <img src={`${assetHref(p.cover)}?inline=1&w=160`} alt="" loading="lazy" className="h-9 w-9 shrink-0 rounded-md border border-line object-cover" /> : <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line bg-slate-50 text-ink-faint"><ImageIcon size={15} /></span>}
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-medium text-ink">{p.title}</p>
                <p className="truncate text-[11.5px] text-ink-muted">{showProject ? `${p.project.name} · ` : ''}{FORMAT_LABEL[p.format] ?? p.format}{p.changedAfterApproval ? ' · changed after approval' : ''}{p.sendFailed && <span className="font-medium text-danger-ink"> · not posted</span>}</p>
              </div>
            </div>
            <span><StageChip stage={p.stage} /></span>
            <span className="hidden md:block"><NetworkRow accounts={p.accounts} max={4} /></span>
            <span className={cn('hidden truncate text-[12.5px] md:block', wait?.tone === 'danger' ? 'font-medium text-danger-ink' : 'text-ink-muted')}>{wait?.tone === 'danger' ? `Late · ${wait.text}` : wait?.text ?? (p.owner?.name ?? '')}</span>
            <span className="hidden min-w-0 md:block"><PillarChip pillar={p.pillar} /></span>
            <span className="hidden text-[12px] tabular-nums text-ink-muted md:block">{date ? when(date) : '–'}</span>
          </div>
        )
      })}
      {!posts.length && <p className="px-4 py-10 text-center text-body-md text-ink-muted">No posts match.</p>}
    </div>
  )
}

// ---------- New post ----------

export function NewPostDialog({ project, day, onClose, onCreated }: { project: Project; day?: string | null; onClose: () => void; onCreated: (post: PostDetail) => void }) {
  const accounts = project.accounts.filter((a) => a.status !== 'ARCHIVED')
  const [title, setTitle] = useState('')
  const [format, setFormat] = useState<Format>('IMAGE')
  const [accountIds, setAccountIds] = useState<string[]>(accounts.length === 1 ? [accounts[0].id] : [])
  const [pillarId, setPillarId] = useState('')
  const [caption, setCaption] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const r = await socialApi.createPost(project.slug, {
        title: title.trim(), format, accountIds, pillarId: pillarId || null, caption: caption || null,
        // Planned from a day of the calendar: 9 in the morning of that day, to be moved when it is scheduled.
        scheduledAt: day ? new Date(`${day}T09:00:00`).toISOString() : null,
      })
      onCreated(r.post)
    } catch (e) { setError(errMsg(e, 'Could not make the post')) } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title={day ? `New post for ${new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}` : 'New post'} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || title.trim().length < 1} onClick={() => void submit()}>{busy ? 'Making…' : 'Make the post'}</Button></>}>
      <form className="space-y-3.5" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void submit() }}>
        <label className="block">
          <span className="mb-1 block text-body-sm font-medium text-ink">What is it about?</span>
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="e.g. Data destruction myths, carousel" className={fieldCls} />
        </label>
        <div>
          <span className="mb-1 block text-body-sm font-medium text-ink">Goes to</span>
          {accounts.length === 0 ? <p className="text-body-sm text-ink-muted">This project has no account yet. You can add them in Settings and pick them on the post later.</p> : (
            <div className="flex flex-wrap gap-1.5">
              {accounts.map((a) => {
                const on = accountIds.includes(a.id)
                return (
                  <button key={a.id} type="button" aria-pressed={on} onClick={() => setAccountIds(on ? accountIds.filter((x) => x !== a.id) : [...accountIds, a.id])}
                    className={cn('inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-[12.5px] font-medium transition-colors', on ? 'border-primary/40 bg-primary/10 text-ink' : 'border-line bg-card text-ink-muted hover:border-line-strong')}>
                    <NetworkMark platform={a.platform} size={20} className="rounded-full" />{a.handle || networkLabel(a.platform)}
                  </button>
                )
              })}
            </div>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-body-sm font-medium text-ink">Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as Format)} className={fieldCls}>{FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select>
          </label>
          <label className="block">
            <span className="mb-1 block text-body-sm font-medium text-ink">Pillar</span>
            <select value={pillarId} onChange={(e) => setPillarId(e.target.value)} className={fieldCls}><option value="">None</option>{project.pillars.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-body-sm font-medium text-ink">Caption <span className="font-normal text-ink-muted">(you can write it later)</span></span>
          <textarea value={caption} onChange={(e) => setCaption(e.target.value)} rows={4} maxLength={40000} className={cn(fieldCls, 'h-auto resize-y py-2')} />
        </label>
        {error && <p className="text-body-sm text-danger-ink" role="alert">{error}</p>}
      </form>
    </Modal>
  )
}
