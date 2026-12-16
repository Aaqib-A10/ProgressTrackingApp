import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Hand, Search, Wand2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fromLocalInput, toLocalInput } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { socialApi, type PostCard, type PostDetail, type Problem, type Project, type Step, type StepInput } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { STEP_LABEL, accountName, NetworkMark, when } from './socialUi'

/**
 * The steps of a post, each as one small window: hand it to a designer, say the design is ready,
 * send it to a chosen person for approval, approve it or ask for changes, schedule it, mark it
 * published, take it back to draft. The server decides who may take which step (`post.steps`);
 * these windows only ask what the step needs.
 */

type Choice = { id: string; name: string; hint?: string }

function PersonList({ people, value, onChange, label, empty }: { people: Choice[]; value: string | null; onChange: (id: string) => void; label: string; empty: string }) {
  const [q, setQ] = useState('')
  const term = q.trim().toLowerCase()
  const shown = term ? people.filter((p) => p.name.toLowerCase().includes(term)) : people
  if (!people.length) return <p className="rounded-btn border border-line px-3 py-2.5 text-body-sm text-ink-muted">{empty}</p>
  return (
    <div className="overflow-hidden rounded-btn border border-line">
      {people.length > 7 && (
        <div className="relative border-b border-line">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person" aria-label="Find a person" className="h-9 w-full bg-card pl-8 pr-3 text-body-md text-ink focus:outline-none" />
        </div>
      )}
      <div role="radiogroup" aria-label={label} className="max-h-52 overflow-y-auto py-1">
        {shown.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={value === p.id} onClick={() => onChange(p.id)}
            className={cn('flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-body-md text-ink transition-colors hover:bg-slate-50', value === p.id && 'bg-primary/10 hover:bg-primary/10')}>
            <PersonAvatar person={p} size={24} />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            {p.hint && <span className="shrink-0 text-[11px] text-ink-faint">{p.hint}</span>}
            <Check size={15} className={cn('shrink-0 text-primary-ink', value === p.id ? 'opacity-100' : 'opacity-0')} />
          </button>
        ))}
        {!shown.length && <p className="px-3 py-2 text-body-sm text-ink-muted">Nobody by that name in this project.</p>}
      </div>
    </div>
  )
}

const JOB_HINT: Record<string, string> = { DESIGN: 'Designer', SOCIAL: 'Social', REVIEW: 'Approver' }
const Label = ({ children }: { children: React.ReactNode }) => <span className="mb-1 block text-body-sm font-medium text-ink">{children}</span>

export function StepDialog({ post, step, project, onClose, onDone }: {
  post: PostCard | PostDetail
  step: Step
  project: Project
  onClose: () => void
  onDone: (post: PostDetail) => void
}) {
  const { addToast } = useToast()
  const meId = project.me.id
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  // BRIEF
  const [detail, setDetail] = useState<PostDetail | null>('brief' in post ? post : null)
  const [designerId, setDesignerId] = useState<string | null>(post.designer?.id ?? null)
  const [dueAt, setDueAt] = useState(toLocalInput(post.designDueAt))
  const [brief, setBrief] = useState('brief' in post ? post.brief ?? '' : '')
  const [briefSize, setBriefSize] = useState('brief' in post ? post.briefSize ?? '' : '')
  const [briefLink, setBriefLink] = useState('brief' in post ? post.briefLink ?? '' : '')
  // SUBMIT
  const [reviewerId, setReviewerId] = useState<string | null>(null)
  // CHANGES
  const [redo, setRedo] = useState(false)
  // SCHEDULE / PUBLISH
  const [at, setAt] = useState(() => (step === 'PUBLISH' ? toLocalInput(new Date().toISOString()) : toLocalInput(post.scheduledAt)))
  const [links, setLinks] = useState<Record<string, string>>({})
  const [now, setNow] = useState(false)
  const [problems, setProblems] = useState<Problem[] | null>(null)
  // SCHEDULE: who posts each account, and what a network would refuse.
  const byMetriq = post.accounts.filter((a) => a.auto && a.state !== 'SENT')
  const byHand = post.accounts.filter((a) => !a.auto)
  useEffect(() => {
    if (step !== 'SCHEDULE') return
    let on = true
    socialApi.check(post.id).then((r) => { if (on) setProblems(r.problems) }).catch(() => { if (on) setProblems([]) })
    return () => { on = false }
  }, [step, post.id])
  // SCHEDULE: the project's next free posting time, offered under the time box.
  const [queue, setQueue] = useState<{ next: string | null; slots: number } | null>(null)
  useEffect(() => {
    if (step !== 'SCHEDULE') return
    let on = true
    socialApi.schedule(project.slug).then((r) => { if (on) setQueue({ next: r.next, slots: r.slots.length }) }).catch(() => undefined)
    return () => { on = false }
  }, [step, project.slug])
  const refused = project.publish ? (problems ?? []).filter((p) => p.stops) : []
  const notes = (problems ?? []).filter((p) => !refused.includes(p))

  // A card of the board does not carry the brief: read the post, so what was written is not lost.
  useEffect(() => {
    if (step !== 'BRIEF' || detail) return
    let on = true
    socialApi.post(post.id).then((r) => {
      if (!on) return
      setDetail(r.post)
      setBrief(r.post.brief ?? '')
      setBriefSize(r.post.briefSize ?? '')
      setBriefLink(r.post.briefLink ?? '')
    }).catch((e) => { if (on) setError(errMsg(e)) })
    return () => { on = false }
  }, [step, detail, post.id])

  const designers = useMemo<Choice[]>(() => {
    const team = project.members.filter((m) => m.role !== 'VIEWER').map((m) => ({ id: m.id, name: m.name, hint: JOB_HINT[m.job], job: m.job }))
    const leads = project.approvers.filter((a) => a.role === 'MANAGER' && !team.some((t) => t.id === a.id)).map((a) => ({ id: a.id, name: a.name, hint: 'Lead', job: 'REVIEW' }))
    return [...team, ...leads].sort((a, b) => Number(b.job === 'DESIGN') - Number(a.job === 'DESIGN'))
  }, [project])
  const approvers = useMemo<Choice[]>(() => project.approvers.filter((a) => a.id !== meId)
    .map((a) => ({ id: a.id, name: a.name, hint: a.role === 'MANAGER' ? 'Runs the project' : JOB_HINT[a.job] }))
    .sort((a, b) => Number(b.hint === 'Approver' || b.hint === 'Runs the project') - Number(a.hint === 'Approver' || a.hint === 'Runs the project')), [project, meId])

  // Start on the person it was with last.
  useEffect(() => {
    if (step === 'BRIEF' && !designerId) {
      const only = designers.filter((d) => d.hint === 'Designer')
      if (only.length === 1) setDesignerId(only[0].id)
    }
    if (step === 'SUBMIT' && !reviewerId) {
      const last = [post.reviewer?.id, post.approvedBy?.id].find((id) => id && approvers.some((p) => p.id === id))
      if (last) setReviewerId(last)
      else if (approvers.length === 1) setReviewerId(approvers[0].id)
    }
  }, [step, designers, approvers]) // eslint-disable-line react-hooks/exhaustive-deps

  const reapprove = step === 'APPROVE' && post.changedAfterApproval
  const title = { BRIEF: post.designer ? 'Hand to a designer' : 'Hand to a designer', READY: 'The design is ready', SUBMIT: 'Send for approval', APPROVE: reapprove ? 'Approve the changes' : 'Approve this post', CHANGES: 'Ask for changes', SCHEDULE: post.stage === 'SCHEDULED' ? 'Move the time' : 'Schedule this post', PUBLISH: 'Mark as published', REOPEN: 'Take it back to draft' }[step]
  const pickedDesigner = designers.find((d) => d.id === designerId)
  const pickedReviewer = approvers.find((d) => d.id === reviewerId)
  const ready = step === 'BRIEF' ? !!designerId && (!!detail || 'brief' in post)
    : step === 'SUBMIT' ? !!reviewerId
    : step === 'CHANGES' ? note.trim().length > 0
    : step === 'SCHEDULE' ? (now || !!at) && problems != null && !refused.length
    : true
  const action = step === 'BRIEF' ? (pickedDesigner ? `Hand to ${pickedDesigner.name.split(' ')[0]}` : 'Hand over')
    : step === 'SUBMIT' ? (pickedReviewer ? `Send to ${pickedReviewer.name.split(' ')[0]}` : 'Send')
    : step === 'CHANGES' ? 'Send back'
    : step === 'REOPEN' ? 'Back to draft'
    : step === 'SCHEDULE' ? (now ? 'Post now' : 'Schedule')
    : STEP_LABEL[step]

  async function go() {
    setBusy(true)
    setError('')
    const body: StepInput = { step, note: note.trim() || null }
    if (step === 'BRIEF') Object.assign(body, { designerId, designDueAt: fromLocalInput(dueAt), brief: brief.trim() || null, briefSize: briefSize.trim() || null, briefLink: briefLink.trim() || null })
    if (step === 'SUBMIT') body.reviewerId = reviewerId
    if (step === 'CHANGES') body.redo = redo
    // "Now" is the server's now: the clock of this computer may be off.
    if (step === 'SCHEDULE') { if (now) body.now = true; else body.scheduledAt = fromLocalInput(at) }
    if (step === 'PUBLISH') {
      body.publishedAt = fromLocalInput(at)
      body.links = Object.entries(links).filter(([, url]) => url.trim()).map(([accountId, url]) => ({ accountId, url: url.trim() }))
    }
    try {
      const r = await socialApi.step(post.id, body)
      addToast({ type: 'success', message: {
        BRIEF: `Handed to ${pickedDesigner?.name ?? 'the designer'}`, READY: 'Marked ready', SUBMIT: `Sent to ${pickedReviewer?.name ?? 'the approver'} for approval`,
        APPROVE: 'Approved', CHANGES: 'Sent back with your note', SCHEDULE: now ? 'Being posted now' : 'Scheduled', PUBLISH: 'Marked as published', REOPEN: 'Back in draft',
      }[step] })
      onDone(r.post)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={title} size={step === 'BRIEF' || step === 'PUBLISH' || step === 'SCHEDULE' ? 'md' : 'sm'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={step === 'CHANGES' ? 'danger' : 'primary'} disabled={busy || !ready} onClick={go}>{busy ? 'Saving…' : action}</Button></>}>
      <div className="space-y-3">
        <p className="truncate text-body-md font-medium text-ink">{post.title}</p>

        {step === 'BRIEF' && (
          <>
            <div>
              <Label>Designer</Label>
              <PersonList people={designers} value={designerId} onChange={setDesignerId} label="Designer" empty="Nobody who can design is in this project yet. Add your graphic or UI/UX designer in the project's Settings, then hand the post to them." />
            </div>
            <label className="block">
              <Label>What to make</Label>
              <textarea value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={8000} rows={4} placeholder="The idea, the text on the picture, the mood, what must be in it" className={cn(fieldCls, 'h-auto resize-y py-2')} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <Label>Size or format</Label>
                <input value={briefSize} onChange={(e) => setBriefSize(e.target.value)} maxLength={120} placeholder="1080 × 1350, 5 slides" className={fieldCls} />
              </label>
              <label className="block">
                <Label>Due</Label>
                <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className={fieldCls} />
              </label>
            </div>
            <label className="block">
              <Label>Reference link (optional)</Label>
              <input value={briefLink} onChange={(e) => setBriefLink(e.target.value)} maxLength={1000} placeholder="https://" className={fieldCls} />
            </label>
          </>
        )}

        {step === 'READY' && <p className="text-body-md text-ink-muted">The writer is told that the creative of this round is ready to look at. Add the file or the link first if it is not on the post yet.</p>}

        {step === 'SUBMIT' && (
          <>
            <p className="text-body-md text-ink-muted">Choose who should approve this post. Only they are told that it waits for them.</p>
            <div>
              <Label>Send to</Label>
              <PersonList people={approvers} value={reviewerId} onChange={setReviewerId} label="Send to" empty="Nobody else can open this project yet. Add the approver in the project's Settings, then send the post to them." />
            </div>
          </>
        )}

        {step === 'APPROVE' && (
          <p className="text-body-md text-ink-muted">
            {reapprove ? 'This post was changed after it was approved. Approving it again says the changes are fine.' : post.stage === 'REVIEW' ? 'The post is ready to be scheduled once you approve it. Whoever sent it is told.' : 'You run this project, so you can approve the post without it being sent for approval.'}
          </p>
        )}

        {step === 'CHANGES' && post.designer && (
          <label className="flex items-start gap-2 rounded-btn border border-line px-3 py-2 text-body-md text-ink">
            <input type="checkbox" checked={redo} onChange={(e) => setRedo(e.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
            <span>The creative has to be made again<span className="block text-body-sm text-ink-muted">{post.designer.name} is told, and a new round opens for the new files.</span></span>
          </label>
        )}

        {step === 'SCHEDULE' && (
          <>
            {byMetriq.length > 0 && project.publish && (
              <div className="inline-flex overflow-hidden rounded-btn border border-line text-body-sm font-medium" role="group" aria-label="When it goes out">
                <button type="button" aria-pressed={!now} onClick={() => setNow(false)} className={cn('h-8 px-3', !now ? 'bg-primary/10 text-primary-ink' : 'bg-card text-ink-muted hover:text-ink')}>At a day and time</button>
                <button type="button" aria-pressed={now} onClick={() => setNow(true)} className={cn('h-8 border-l border-line px-3', now ? 'bg-primary/10 text-primary-ink' : 'bg-card text-ink-muted hover:text-ink')}>Now</button>
              </div>
            )}
            {!now && (
              <label className="block">
                <Label>Goes out on</Label>
                <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={fieldCls} />
                <span className="mt-1 block text-body-sm text-ink-muted">It shows on the calendar on this day, in your own time zone.</span>
                {queue && (queue.next
                  ? <span className="mt-1 block text-body-sm text-ink-muted">Next free posting time of this project: <button type="button" onClick={() => setAt(toLocalInput(queue.next))} className="font-medium text-primary-ink hover:underline">{when(queue.next)}</button></span>
                  : !queue.slots && <span className="mt-1 block text-body-sm text-ink-faint">This project has no posting times yet. With them set (Posting Schedule), a post can be put on the next free one.</span>)}
              </label>
            )}
            <div className="space-y-1.5 rounded-btn border border-line px-3 py-2 text-body-sm">
              {byMetriq.length > 0 && project.publish && (
                <p className="flex items-start gap-1.5 text-ink"><Wand2 size={14} className="mt-0.5 shrink-0 text-primary-ink" /><span><b className="font-medium">Metriq posts it {now ? 'now' : 'at that time'}</b> to {byMetriq.map((a) => accountName(a)).join(', ')}.</span></p>
              )}
              {(byHand.length > 0 || !project.publish) && (
                <p className="flex items-start gap-1.5 text-ink-muted"><Hand size={14} className="mt-0.5 shrink-0" /><span><b className="font-medium text-ink">Posted by hand</b>{project.publish || byHand.length ? `: ${(project.publish ? byHand : post.accounts).map((a) => accountName(a)).join(', ') || 'every account'}` : ''}. Whoever wrote the post is reminded at the time; publish it on the network, then mark it published here with its link.</span></p>
              )}
              {byMetriq.length > 0 && project.publish && !now && <p className="text-ink-muted">Changed after this, it is held until the changes are approved; left unapproved for 3 hours past its time, it is not posted and whoever scheduled it is told.</p>}
              {!post.accounts.length && <p className="text-ink-muted">This post goes to no account yet: pick its accounts on the post first.</p>}
            </div>
            {problems == null ? <div className="skeleton h-6 w-full" /> : (refused.length > 0 || notes.length > 0) && (
              <div className="space-y-1">
                {refused.length > 0 && <p className="text-body-sm font-medium text-danger-ink">It cannot be scheduled yet: put this right on the post first.</p>}
                <ul className="max-h-40 space-y-1 overflow-y-auto">
                  {[...refused, ...notes].map((p, i) => (
                    <li key={i} className={cn('flex items-start gap-1.5 text-body-sm', refused.includes(p) ? 'text-danger-ink' : 'text-warning-ink')}><AlertTriangle size={13} className="mt-0.5 shrink-0" /><span><NetworkMark platform={p.platform} size={14} className="mr-1 inline-block align-[-2px]" />{p.message}</span></li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {step === 'PUBLISH' && (
          <>
            <label className="block">
              <Label>Went out on</Label>
              <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={fieldCls} />
            </label>
            {post.accounts.length > 0 && (
              <div>
                <Label>Link to the post on each account (optional)</Label>
                <div className="space-y-1.5">
                  {post.accounts.map((a) => (
                    <div key={a.id} className="flex items-center gap-2">
                      <NetworkMark platform={a.platform} size={24} />
                      <input value={links[a.id] ?? ''} onChange={(e) => setLinks((l) => ({ ...l, [a.id]: e.target.value }))} placeholder={`${accountName(a)} — https://`} aria-label={`Link on ${accountName(a)}`} className={fieldCls} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {step === 'REOPEN' && <p className="text-body-md text-ink-muted">The post goes back to Draft{post.approvedBy ? ' and its approval is cleared: it will need to be approved again' : ''}. Its words, creative and history stay.</p>}

        {step !== 'READY' && (
          <label className="block">
            <Label>{step === 'CHANGES' ? 'What has to change' : step === 'BRIEF' ? 'A note for the designer (optional)' : step === 'SUBMIT' ? 'A note for them (optional)' : 'A note (optional)'}</Label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={step === 'CHANGES' ? 4 : 2} autoFocus={step === 'CHANGES'} className={cn(fieldCls, 'h-auto resize-y py-2')} />
          </label>
        )}
        {error && <p className="text-body-sm text-danger-ink" role="alert">{error}</p>}
      </div>
    </Modal>
  )
}

/** The steps a person may take with a post, as buttons: the next step stands out, the rest are quiet. */
const ORDER: Step[] = ['APPROVE', 'CHANGES', 'READY', 'SUBMIT', 'BRIEF', 'PUBLISH', 'SCHEDULE', 'REOPEN']

export function primaryStep(post: Pick<PostCard, 'steps' | 'stage' | 'designer' | 'designReadyAt' | 'reviewer' | 'changedAfterApproval' | 'assetCount'>, meId: string): Step | null {
  const can = (s: Step) => post.steps.includes(s)
  if (post.stage === 'REVIEW') return can('APPROVE') ? 'APPROVE' : null
  if ((post.stage === 'APPROVED' || post.stage === 'SCHEDULED') && post.changedAfterApproval && can('APPROVE')) return 'APPROVE'
  if (post.stage === 'DESIGN' || post.stage === 'CHANGES') {
    if (post.designer && !post.designReadyAt) return post.designer.id === meId && can('READY') ? 'READY' : can('SUBMIT') && post.stage === 'CHANGES' ? 'SUBMIT' : null
    return can('SUBMIT') ? 'SUBMIT' : null
  }
  if (post.stage === 'DRAFT') return can('BRIEF') && !post.assetCount ? 'BRIEF' : can('SUBMIT') ? 'SUBMIT' : null
  if (post.stage === 'APPROVED') return can('SCHEDULE') ? 'SCHEDULE' : null
  if (post.stage === 'SCHEDULED') return can('PUBLISH') ? 'PUBLISH' : null
  return null
}

export function StepButtons({ post, meId, onStep, size = 'sm' }: { post: PostCard | PostDetail; meId: string; onStep: (s: Step) => void; size?: 'sm' | 'md' }) {
  const first = primaryStep(post, meId)
  const rest = ORDER.filter((s) => post.steps.includes(s) && s !== first)
  if (!first && !rest.length) return null
  const label = (s: Step) => (s === 'APPROVE' && post.changedAfterApproval ? 'Approve the changes' : s === 'SCHEDULE' && post.stage === 'SCHEDULED' ? 'Move the time' : s === 'BRIEF' && post.designer ? 'Change the designer or brief' : STEP_LABEL[s])
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {first && <Button size={size} onClick={() => onStep(first)}>{label(first)}</Button>}
      {rest.map((s) => <Button key={s} size={size} variant={s === 'REOPEN' ? 'ghost' : 'secondary'} onClick={() => onStep(s)}>{label(s)}</Button>)}
    </div>
  )
}
