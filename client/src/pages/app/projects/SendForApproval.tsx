import { useEffect, useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fieldCls } from '../../../components/projects/pmUi'
import { useAuth } from '../../../lib/auth'
import { errMsg, pageTaskWords, projectsApi, type PersonRef, type PmFileItem } from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'

/**
 * "Send for approval": whoever sends a page or a file picks the person who should approve it.
 * Only that person is told, and they (and the project admins) may approve it or ask for changes.
 * The people to pick from are the project's members; pass them, or the project's key to load them.
 */

type Choice = PersonRef & { role?: string }

export function SendForApproval({ file, members, projectKey, changes, before, onClose, onSent }: {
  file: PmFileItem
  members?: Choice[]
  projectKey?: string
  /** The text changed after it was approved: it is the changes that are sent. */
  changes?: boolean
  /** Runs first (the document's page saves what is on screen, so that is what is sent). */
  before?: () => Promise<void>
  onClose: () => void
  onSent: (f: PmFileItem) => void
}) {
  const { user } = useAuth()
  const { addToast } = useToast()
  const [loaded, setLoaded] = useState<Choice[] | null>(members ?? null)
  const [failed, setFailed] = useState('')
  const [to, setTo] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (members || !projectKey) return
    let on = true
    projectsApi.members(projectKey)
      .then((r) => { if (on) setLoaded(r.members.filter((m) => m.isActive).map((m) => ({ id: m.userId, name: m.name, role: m.role }))) })
      .catch((e) => { if (on) setFailed(errMsg(e)) })
    return () => { on = false }
  }, [members, projectKey])

  const people = useMemo(() => (loaded ?? []).filter((m) => m.id !== user?.id), [loaded, user?.id])
  // Start on the person it was with last: who it waits for now, else who approved it before.
  useEffect(() => {
    if (to || !people.length) return
    const last = [file.reviewer?.id, file.approvedBy?.id].find((id) => id && people.some((p) => p.id === id))
    if (last) setTo(last)
    else if (people.length === 1) setTo(people[0].id)
  }, [people, to, file.reviewer?.id, file.approvedBy?.id])

  const term = q.trim().toLowerCase()
  const shown = term ? people.filter((p) => p.name.toLowerCase().includes(term)) : people
  const picked = people.find((p) => p.id === to) ?? null

  const send = async () => {
    if (!picked) return
    setBusy(true)
    try {
      if (before) await before()
      const r = await projectsApi.setFileStatus(file.id, 'IN_REVIEW', note.trim() || undefined, picked.id)
      addToast({ type: 'success', message: `Sent to ${picked.name} for approval${pageTaskWords(r)}` })
      onSent(r.file)
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }

  return (
    <Modal
      open onClose={onClose} title={changes ? 'Send the changes for approval' : 'Send for approval'} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !picked} onClick={send}>{picked ? `Send to ${picked.name.split(' ')[0]}` : 'Send'}</Button></>}
    >
      <div className="space-y-3">
        <p className="text-body-md text-ink-muted">
          {changes
            ? 'Choose who should approve the changes. Only they are told, and they can see exactly what changed since it was approved.'
            : 'Choose who should read and approve this. Only they are told that it is ready for them.'}
        </p>
        <div>
          <span className="mb-1 block text-body-sm font-medium text-ink">Send to</span>
          {failed ? <p className="text-body-sm text-danger-ink">{failed}</p>
            : !loaded ? <div className="h-24 animate-pulse rounded-btn bg-slate-100" />
            : !people.length ? <p className="rounded-btn border border-line px-3 py-2.5 text-body-sm text-ink-muted">Nobody else is in this project yet. Add a member in the project's settings, then send it to them.</p>
            : (
              <div className="overflow-hidden rounded-btn border border-line">
                {people.length > 7 && (
                  <div className="relative border-b border-line">
                    <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person" aria-label="Find a person" className="h-9 w-full bg-card pl-8 pr-3 text-body-md text-ink focus:outline-none" />
                  </div>
                )}
                <div role="radiogroup" aria-label="Send to" className="max-h-56 overflow-y-auto py-1">
                  {shown.map((p) => (
                    <button
                      key={p.id} type="button" role="radio" aria-checked={to === p.id} onClick={() => setTo(p.id)}
                      className={cn('flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-body-md text-ink transition-colors hover:bg-slate-50', to === p.id && 'bg-primary/10 hover:bg-primary/10')}
                    >
                      <PersonAvatar person={p} size={24} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      {p.role === 'ADMIN' && <span className="shrink-0 text-[11px] text-ink-faint">Project admin</span>}
                      <Check size={15} className={cn('shrink-0 text-primary-ink', to === p.id ? 'opacity-100' : 'opacity-0')} />
                    </button>
                  ))}
                  {!shown.length && <p className="px-3 py-2 text-body-sm text-ink-muted">Nobody by that name in this project.</p>}
                </div>
              </div>
            )}
        </div>
        <label className="block">
          <span className="mb-1 block text-body-sm font-medium text-ink">A note for them (optional)</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} className={cn(fieldCls, 'h-auto resize-y py-2')} />
        </label>
      </div>
    </Modal>
  )
}

/** "Waiting for Sara": who a file was sent to for approval, while it waits for them. */
export function WaitingFor({ file, className }: { file: Pick<PmFileItem, 'status' | 'reviewer'>; className?: string }) {
  if (file.status !== 'IN_REVIEW' || !file.reviewer) return null
  return <span className={cn('truncate text-[11.5px] text-ink-muted', className)} title={`Sent to ${file.reviewer.name} for approval`}>Waiting for {file.reviewer.name}</span>
}
