import { useState } from 'react'
import { Check, CheckCircle2, ChevronDown, Globe, Send, Undo2, UserRound, X } from 'lucide-react'
import { Button } from '../../../../components/ui/Button'
import { Modal } from '../../../../components/ui/Modal'
import { useToast } from '../../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtDateTime } from '../../../../components/projects/pmUi'
import { errMsg, pageTaskWords, projectsApi, type FileStatus, type PersonRef, type PmFileItem } from '../../../../lib/projectsApi'
import { cn } from '../../../../lib/cn'
import { FloatingMenu, LiveDialog, MenuButton, StatusPill, statusOf } from '../FileStatus'
import { SendForApproval } from '../SendForApproval'

/**
 * The steps a document goes through, as buttons: send for approval → approve (or ask for changes)
 * → hand over to whoever builds the page → live. Whoever sends it picks the person who approves it.
 * The server decides who may do which step
 * (file.statusChoices); these only show what it allows. Used on the document's page and in the
 * Content tab.
 */

type Step = { status: FileStatus; label: string; title: string; intro: string; confirm: string; noteLabel: string; noteRequired?: boolean; icon: JSX.Element; variant: 'primary' | 'secondary' }

const SEND = (changes: boolean): Step => ({
  status: 'IN_REVIEW', variant: 'primary', icon: <Send size={14} />,
  label: changes ? 'Send changes for approval' : 'Send for approval',
  title: changes ? 'Send the changes for approval' : 'Send for approval',
  intro: '',
  confirm: 'Send', noteLabel: 'A note for them (optional)',
})
const APPROVE = (changes: boolean): Step => ({
  status: 'APPROVED', variant: 'primary', icon: <CheckCircle2 size={14} />,
  label: changes ? 'Approve changes' : 'Approve',
  title: changes ? 'Approve the changes' : 'Approve',
  intro: 'The text as it is now is marked as approved by you. The people who wrote it, and whoever it is handed to, are told.',
  confirm: 'Approve', noteLabel: 'A note (optional)',
})
const BACK: Step = {
  status: 'CHANGES', variant: 'secondary', icon: <Undo2 size={14} />, label: 'Ask for changes', title: 'Ask for changes',
  intro: 'It goes back to the people who wrote it, with your note.', confirm: 'Send back', noteLabel: 'What should change?', noteRequired: true,
}
const LIVE: Step = {
  status: 'LIVE', variant: 'primary', icon: <Globe size={14} />, label: 'Mark as live', title: 'Mark as live',
  intro: 'Say that the approved text is now on the website. The people who wrote it and who approved it are told.', confirm: 'Mark as live', noteLabel: 'A note (optional)',
}

/** The next steps this person may take on this file now. */
export function nextSteps(file: PmFileItem): Step[] {
  const can = new Set(file.statusChoices ?? [])
  const st = file.status ?? null
  const changed = !!file.doc && ((st === 'APPROVED' && file.doc.changedSinceApproval) || (st === 'LIVE' && (file.doc.changedSinceLive || file.doc.changedSinceApproval)))
  const out: Step[] = []
  if (st === 'IN_REVIEW') {
    if (file.canApprove) out.push(BACK, APPROVE(false))
  } else if (st === 'APPROVED' || st === 'LIVE') {
    if (changed) { if (file.canApprove) out.push(APPROVE(true)); else if (can.has('IN_REVIEW')) out.push(SEND(true)) }
    if (st === 'APPROVED' && can.has('LIVE') && !(changed && file.canApprove)) out.push(LIVE)
  } else if (st !== 'ARCHIVED') {
    if (can.has('IN_REVIEW')) out.push(SEND(false))
    if (file.canApprove && file.kind !== 'DOC') out.push(APPROVE(false))
  }
  return out
}

/** A small window that asks for a note before a step is taken. */
export function NoteDialog({ title, intro, confirm, noteLabel, noteRequired, danger, onClose, onConfirm }: { title: string; intro: string; confirm: string; noteLabel: string; noteRequired?: boolean; danger?: boolean; onClose: () => void; onConfirm: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => { setBusy(true); try { await onConfirm(note.trim()) } finally { setBusy(false) } }
  return (
    <Modal open onClose={onClose} title={title} size="sm" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} disabled={busy || (noteRequired && !note.trim())} onClick={go}>{confirm}</Button></>}>
      <div className="space-y-3">
        <p className="text-body-md text-ink-muted">{intro}</p>
        <label className="block">
          <span className="mb-1 block text-body-sm font-medium text-ink">{noteLabel}</span>
          <textarea autoFocus value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} className={cn(fieldCls, 'h-auto resize-y py-2')} />
        </label>
      </div>
    </Modal>
  )
}

export function WorkflowButtons({ file, members, onChanged, size = 'sm', before }: { file: PmFileItem; members: PersonRef[]; onChanged: (f: PmFileItem) => void; size?: 'sm' | 'md'; before?: () => Promise<void> }) {
  const { addToast } = useToast()
  const [step, setStep] = useState<Step | null>(null)
  const steps = nextSteps(file)
  if (!steps.length) return null
  return (
    <>
      {steps.map((s) => <Button key={s.status} size={size} variant={s.variant} leadingIcon={s.icon} onClick={() => setStep(s)}>{s.label}</Button>)}
      {step?.status === 'IN_REVIEW' && (
        <SendForApproval file={file} members={members} changes={step.label !== 'Send for approval'} before={before} onClose={() => setStep(null)} onSent={(f) => { setStep(null); onChanged(f) }} />
      )}
      {step?.status === 'LIVE' && <LiveDialog file={file} withNote onClose={() => setStep(null)} onDone={(f) => { setStep(null); onChanged(f) }} />}
      {step && step.status !== 'IN_REVIEW' && step.status !== 'LIVE' && (
        <NoteDialog
          title={step.title} intro={step.intro} confirm={step.confirm} noteLabel={step.noteLabel} noteRequired={step.noteRequired} onClose={() => setStep(null)}
          onConfirm={async (note) => {
            try {
              // What is on screen is saved first, so the step is taken on the text the person sees.
              if (before) await before()
              const r = await projectsApi.setFileStatus(file.id, step.status, note || undefined)
              addToast({ type: 'success', message: step.status === 'APPROVED' ? 'Approved' : step.status === 'LIVE' ? 'Marked as live' : 'Sent back with your note' })
              setStep(null)
              onChanged(r.file)
            } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
          }}
        />
      )}
    </>
  )
}

/** "Changed since approval": the newest text is not the approved one. */
/** `short`: in a table column, where below 1800 px of window there is room for "Changed" only (the rest is in the tooltip). */
export function ChangedBadge({ file, onClick, short }: { file: PmFileItem; onClick?: () => void; short?: boolean }) {
  const d = file.doc
  if (!d) return null
  const live = file.status === 'LIVE' && d.changedSinceLive
  const approved = (file.status === 'APPROVED' || file.status === 'LIVE') && d.changedSinceApproval
  if (!live && !approved) return null
  const label = approved ? 'Changed since approval' : 'Changed since it went live'
  const cls = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-yellow-subtle px-2 py-px text-[11.5px] font-medium text-yellow-ink'
  const words = short ? <><span className="min-[1800px]:hidden">Changed</span><span className="hidden min-[1800px]:inline">{label}</span></> : label
  return onClick ? <button type="button" onClick={onClick} title={short ? `${label}. See what changed` : 'See what changed'} className={cn(cls, 'hover:bg-yellow-muted')}>{words}</button> : <span className={cls} title={short ? label : undefined}>{words}</span>
}

/** Who the file is with, and a menu to hand it to a member of the project. */
export function HandOver({ file, members, onChanged, compact }: { file: PmFileItem; members: PersonRef[]; onChanged: (f: PmFileItem) => void; compact?: boolean }) {
  const { addToast } = useToast()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [to, setTo] = useState<PersonRef | null>(null)
  const who = file.assignee ?? null
  const assign = async (userId: string | null, note?: string) => {
    try {
      const r = await projectsApi.assignFile(file.id, userId, note)
      addToast({ type: 'success', message: userId ? `Handed over to ${r.file.assignee?.name ?? 'them'}${pageTaskWords(r)}` : 'Not handed to anyone now' })
      onChanged(r.file)
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  const title = who ? `Handed to ${who.name}${file.assignedAt ? `, ${fmtDateTime(file.assignedAt)}` : ''}` : 'Not handed to anyone yet'
  const face = who
    ? <><PersonAvatar person={who} size={compact ? 18 : 20} /><span className="min-w-0 max-w-[120px] truncate">{who.name}</span></>
    : <><UserRound size={14} className="text-ink-faint" /><span className="text-ink-muted">{compact ? 'Nobody' : 'Hand over'}</span></>
  if (!file.canAssign) return <span title={title} className="inline-flex max-w-full items-center gap-1.5 text-[12.5px] text-ink">{face}</span>
  return (
    <>
      <button type="button" title={`${title}. Click to hand it over`} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => { e.stopPropagation(); setAnchor(anchor ? null : e.currentTarget) }} className={cn('inline-flex max-w-full items-center gap-1.5 rounded-md text-[12.5px] font-medium text-ink hover:bg-slate-100', compact ? 'h-6 px-1' : 'h-7 border border-line bg-card px-2 shadow-xs')}>
        {face}<ChevronDown size={12} className="shrink-0 text-ink-faint" />
      </button>
      {anchor && (
        <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)} width={230}>
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Hand over to</p>
          <div className="max-h-64 overflow-y-auto">
            {members.map((m) => (
              <MenuButton key={m.id} active={who?.id === m.id} onClick={() => { setAnchor(null); if (who?.id !== m.id) setTo(m) }}>
                <PersonAvatar person={m} size={20} /><span className="flex-1 truncate">{m.name}</span>{who?.id === m.id && <Check size={13} className="text-ink-muted" />}
              </MenuButton>
            ))}
          </div>
          {who && <><div className="my-1 border-t border-line" /><MenuButton onClick={() => { setAnchor(null); void assign(null) }}><X size={13} className="text-ink-muted" />Nobody</MenuButton></>}
        </FloatingMenu>
      )}
      {to && (
        <NoteDialog
          title={`Hand over to ${to.name}`} intro={`${to.name} is told that "${file.name}" is with them now${file.status ? ` (${statusOf(file.status)?.label})` : ''}. It becomes a task for them, on the board and in their My Tasks.`} confirm="Hand over" noteLabel="A note for them (optional)"
          onClose={() => setTo(null)} onConfirm={async (note) => { await assign(to.id, note || undefined); setTo(null) }}
        />
      )}
    </>
  )
}

/** The status as a pill that opens every status this person may set (for the less usual ones). */
export function StatusMenu({ file, members, onChanged }: { file: PmFileItem; members: PersonRef[]; onChanged: (f: PmFileItem) => void }) {
  const { addToast } = useToast()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [sending, setSending] = useState(false)
  const [goingLive, setGoingLive] = useState(false)
  const choices = file.statusChoices ?? []
  const title = file.statusBy && file.statusAt ? `Set by ${file.statusBy.name}, ${fmtDateTime(file.statusAt)}` : undefined
  if (!choices.length) return <span title={title}><StatusPill status={file.status} /></span>
  const pick = async (s: FileStatus | null) => {
    setAnchor(null)
    // "In review" asks who should approve it (also to send it to someone else while it waits).
    if (s === 'IN_REVIEW') { setSending(true); return }
    if (s === (file.status ?? null)) return
    // Live asks where it can be seen.
    if (s === 'LIVE') { setGoingLive(true); return }
    try { onChanged((await projectsApi.setFileStatus(file.id, s)).file) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  return (
    <>
      <button type="button" title={title ?? 'Set the status'} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => { e.stopPropagation(); setAnchor(anchor ? null : e.currentTarget) }} className="group/st inline-flex items-center gap-0.5 rounded-full hover:ring-2 hover:ring-line">
        <StatusPill status={file.status} /><ChevronDown size={12} className="text-ink-faint opacity-0 group-hover/st:opacity-100" />
      </button>
      {anchor && (
        <FloatingMenu anchor={anchor} onClose={() => setAnchor(null)} width={190}>
          {choices.map((k) => (
            <MenuButton key={k} onClick={() => pick(k)} active={file.status === k}>
              <span className={cn('h-2 w-2 rounded-full', statusOf(k)!.dot)} /><span className="flex-1">{statusOf(k)!.label}</span>{file.status === k && <Check size={13} className="text-ink-muted" />}
            </MenuButton>
          ))}
          {file.status && file.canApprove && choices.includes('DRAFT') && <><div className="my-1 border-t border-line" /><MenuButton onClick={() => pick(null)}><X size={13} className="text-ink-muted" />No status</MenuButton></>}
          {!file.canApprove && <p className="border-t border-line px-3 pb-1 pt-1.5 text-[11px] leading-snug text-ink-faint">Approved is set by the person you send it to, or a project admin.</p>}
        </FloatingMenu>
      )}
      {sending && <SendForApproval file={file} members={members} onClose={() => setSending(false)} onSent={(f) => { setSending(false); onChanged(f) }} />}
      {goingLive && <span onClick={(e) => e.stopPropagation()}><LiveDialog file={file} onClose={() => setGoingLive(false)} onDone={(f) => { setGoingLive(false); onChanged(f) }} /></span>}
    </>
  )
}
