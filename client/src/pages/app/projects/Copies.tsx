import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Copy, Folder, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fmtAgo, fmtBytes } from '../../../components/projects/pmUi'
import { errMsg, projectsApi, type CopiesListing, type FileCopy, type NameTaken, type PmFileItem } from '../../../lib/projectsApi'
import { StatusPill } from './FileStatus'
import { cn } from '../../../lib/cn'

/**
 * One document, one time. The project's documents that are there more than once are found by the server
 * (lib/pm/copies): the one that is furthest along stays, and the others go to the Trash when the person says so.
 * And before something new is added, whether the project already has it under that name.
 */

const hiddenKey = (projectKey: string) => `metriq.copies.${projectKey}`
/** These copies and no others: the line comes back when a new one turns up. */
const markOf = (d: CopiesListing) => [...d.groups.flatMap((g) => g.copies.map((c) => c.file.id)), ...d.folders.map((f) => f.id)].sort().join(',')
const readHidden = (projectKey: string) => { try { return localStorage.getItem(hiddenKey(projectKey)) } catch { return null } }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const placeOf = (f: { location?: string; category?: { name: string } | string | null }) => {
  const c = typeof f.category === 'string' ? f.category : f.category?.name
  return `in ${f.location || 'Files'}${c ? ` · ${c}` : ''}`
}
const sizeOf = (f: PmFileItem) => (f.kind === 'DOC' ? plural(f.doc?.words ?? 0, 'word') : fmtBytes(f.size))

/** The line over the list, only when something is there more than once. `stamp` changes when the list behind was read again. */
export function CopiesBar({ projectKey, stamp, canTidy, onChanged }: { projectKey: string; stamp: unknown; canTidy: boolean; onChanged: () => void }) {
  const [data, setData] = useState<CopiesListing | null>(null)
  const { addToast } = useToast()
  const [open, setOpen] = useState(false)
  const [looking, setLooking] = useState(false)
  const [hidden, setHidden] = useState(() => readHidden(projectKey))
  const load = useCallback(async () => { try { setData(await projectsApi.copies(projectKey)) } catch { setData(null) } }, [projectKey])
  useEffect(() => { if (canTidy && !open) void load() }, [load, stamp, canTidy, open])
  if (!canTidy || !data) return null
  const copies = data.groups.reduce((n, g) => n + g.copies.length, 0)
  if (!open && (!copies && !data.folders.length || markOf(data) === hidden)) return null
  const hide = () => { const m = markOf(data); setHidden(m); try { localStorage.setItem(hiddenKey(projectKey), m) } catch { /* it is hidden until the page is left */ } }
  // Read again first: something may have been moved, renamed or put live since the line was shown.
  const look = async () => {
    setLooking(true)
    try {
      const now = await projectsApi.copies(projectKey)
      setData(now)
      if (now.groups.length || now.folders.length) setOpen(true)
      else addToast({ type: 'success', message: 'Everything is here one time now' })
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setLooking(false) }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line bg-card px-3 py-2 text-body-sm text-ink-muted">
        <Copy size={15} className="shrink-0 text-primary-ink" />
        <span className="min-w-0 flex-1 basis-[220px]">
          {copies > 0 ? <><b className="font-medium text-ink">{plural(data.groups.length, 'item')}</b> {data.groups.length === 1 ? 'is' : 'are'} in this project more than once.</> : <><b className="font-medium text-ink">{plural(data.folders.length, 'empty folder')}</b> {data.folders.length === 1 ? 'has' : 'have'} the name of a document.</>}
        </span>
        <button type="button" onClick={() => void look()} disabled={looking} className="rounded-md px-2 py-1 font-medium text-primary-ink hover:bg-primary/10">See and tidy up</button>
        <button type="button" onClick={hide} title="Hide this line" aria-label="Hide this line" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint hover:bg-slate-100 hover:text-ink"><X size={14} /></button>
      </div>
      {open && <CopiesDialog projectKey={projectKey} data={data} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </>
  )
}

const WHY: Record<FileCopy['reason'], (c: FileCopy) => string> = {
  NAME: (c) => (c.file.kind === 'FILE' ? 'Same name and size' : c.sameText ? 'Same name and same content' : 'Same name, other text'),
  SAME: (c) => (c.file.kind === 'FILE' ? 'Same size, a number after the name' : 'Same content'),
  TEXT: () => 'Same words under another name',
}

function CopiesDialog({ projectKey, data, onClose, onChanged }: { projectKey: string; data: CopiesListing; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [ticked, setTicked] = useState<Set<string>>(() => new Set([...data.groups.flatMap((g) => g.copies.filter((c) => c.tick).map((c) => c.file.id)), ...data.folders.filter((f) => f.canDelete).map((f) => f.id)]))
  const [busy, setBusy] = useState(false)
  const flip = (id: string) => setTicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const files = useMemo(() => data.groups.flatMap((g) => g.copies.map((c) => c.file)), [data])

  const go = async () => {
    setBusy(true)
    let gone = 0
    let why = ''
    const left = new Set(ticked)
    // Once more just before: only what is still a copy goes (the window may have been open for a while).
    let now: CopiesListing
    try { now = await projectsApi.copies(projectKey) } catch (e) { addToast({ type: 'error', message: errMsg(e) }); setBusy(false); return }
    const before = new Map(files.map((f) => [f.id, f]))
    const files2 = now.groups.flatMap((g) => g.copies.map((c) => c.file)).filter((f) => { const b = before.get(f.id); return !!b && ticked.has(f.id) && b.status === f.status && b.name === f.name && b.doc?.revision === f.doc?.revision })
    const kept = new Set(now.groups.map((g) => g.keep.id))
    if (files2.length < files.filter((f) => ticked.has(f.id)).length) why = 'changed since the window was opened'
    for (const f of files2) if (!kept.has(f.id)) { try { await projectsApi.trashFile(f.id); gone++; left.delete(f.id) } catch (e) { why = errMsg(e) } }
    for (const f of data.folders) if (ticked.has(f.id)) { try { await projectsApi.trashEmptyFolder(f.id); gone++; left.delete(f.id) } catch (e) { why = errMsg(e) } }
    if (gone) addToast({ type: 'success', message: `${plural(gone, 'item')} moved to the Trash. They can be put back for 30 days.` })
    if (left.size) addToast({ type: 'error', message: `${plural(left.size, 'item')} could not be moved: ${why}` })
    onChanged()
    onClose()
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} size="lg" title="One document, one time" footer={<>
      <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button disabled={busy || !ticked.size} onClick={() => void go()}>{busy ? 'Moving…' : ticked.size ? `Move ${ticked.size} to the Trash` : 'Move to the Trash'}</Button>
    </>}>
      <div className="space-y-4">
        <p className="text-body-sm text-ink-muted">The one marked <b className="font-medium text-ink">Stays</b> is kept as it is. What is ticked goes to the Trash, where it can be put back for 30 days. Untick anything you want to keep.</p>
        {data.groups.map((g) => (
          <section key={g.keep.id} className="overflow-hidden rounded-card border border-line">
            <div className="flex items-start gap-2.5 bg-slate-50 px-3 py-2.5">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success-ink" />
              <Facts file={g.keep} />
              <span className="shrink-0 text-body-sm font-medium text-success-ink">Stays</span>
            </div>
            {g.copies.map((c) => (
              <label key={c.file.id} className={cn('flex items-start gap-2.5 border-t border-line px-3 py-2.5', c.file.canDelete ? 'cursor-pointer hover:bg-slate-50' : 'opacity-60')}>
                <input type="checkbox" className="mt-1 shrink-0" checked={ticked.has(c.file.id)} disabled={busy || !c.file.canDelete} onChange={() => flip(c.file.id)} />
                <Facts file={c.file} note={c.file.canDelete ? WHY[c.reason](c) : `Only ${c.file.uploadedBy.name} or a project admin can delete it`} />
              </label>
            ))}
          </section>
        ))}
        {data.folders.length > 0 && (
          <section className="overflow-hidden rounded-card border border-line">
            <p className="bg-slate-50 px-3 py-2 text-body-sm font-medium text-ink">Empty folders with the name of a document</p>
            {data.folders.map((f) => (
              <label key={f.id} className={cn('flex items-start gap-2.5 border-t border-line px-3 py-2.5', f.canDelete ? 'cursor-pointer hover:bg-slate-50' : 'opacity-60')}>
                <input type="checkbox" className="mt-1 shrink-0" checked={ticked.has(f.id)} disabled={busy || !f.canDelete} onChange={() => flip(f.id)} />
                <Folder size={16} className="mt-0.5 shrink-0 fill-yellow-muted text-yellow-vivid" />
                <span className="min-w-0 flex-1"><span className="block break-words text-body-md text-ink">{f.name}</span><span className="block text-body-sm text-ink-muted">{f.canDelete ? `Empty · made by ${f.createdBy.name}` : `Only ${f.createdBy.name} or a project admin can delete it`}</span></span>
              </label>
            ))}
          </section>
        )}
      </div>
    </Modal>
  )
}

function Facts({ file, note }: { file: PmFileItem; note?: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="min-w-0 break-words text-body-md font-medium text-ink">{file.name}</span>{file.status && <StatusPill status={file.status} />}</span>
      <span className="block text-body-sm text-ink-muted">{placeOf(file)} · {sizeOf(file)} · {file.uploadedBy.name} · {fmtAgo(file.doc?.updatedAt ?? file.updatedAt)}</span>
      {note && <span className="block text-body-sm text-ink-muted">{note}</span>}
    </span>
  )
}

/** What the project already has under these names. When it cannot be asked, nothing stands in the way. */
export async function askNames(projectKey: string, kind: 'DOC' | 'FILE', names: string[]): Promise<NameTaken[]> {
  const out: NameTaken[] = []
  try { for (let i = 0; i < names.length; i += 500) out.push(...(await projectsApi.namesTaken(projectKey, kind, names.slice(i, i + 500))).taken) } catch { /* it is added as before */ }
  return out
}

/** A document of this name is there: open that one, or make another all the same. */
export function AlreadyHere({ taken, onClose, onOpen, onAnother }: { taken: NameTaken; onClose: () => void; onOpen: (id: string) => void; onAnother: () => Promise<void> }) {
  const { addToast } = useToast()
  const [busy, setBusy] = useState(false)
  const another = async () => { setBusy(true); try { await onAnother() } catch (e) { addToast({ type: 'error', message: errMsg(e) }); setBusy(false) } }
  return (
    <Modal open onClose={onClose} size="sm" title="This document is already here" footer={<>
      <Button variant="secondary" disabled={busy} onClick={() => void another()}>Make another one</Button>
      <Button disabled={busy} onClick={() => onOpen(taken.file.id)}>Open it</Button>
    </>}>
      <p className="break-words text-body-md text-ink">“{taken.file.name}”</p>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-body-sm text-ink-muted">{taken.file.status && <StatusPill status={taken.file.status} />}{placeOf(taken.file)} · {taken.file.uploadedBy.name} · {fmtAgo(taken.file.updatedAt)}</p>
    </Modal>
  )
}

/** Some of the picked files are there already: leave those out, or upload them all. */
export function FilesAlreadyHere({ taken, total, onClose, onSkip, onAll }: { taken: NameTaken[]; total: number; onClose: () => void; onSkip: () => void; onAll: () => void }) {
  const rest = total - taken.length
  return (
    <Modal open onClose={onClose} size="sm" title={total === 1 ? 'This file is already here' : `${taken.length} of ${total} files are already here`} footer={<>
      <Button variant="secondary" onClick={onAll}>{total === 1 ? 'Upload it again' : 'Upload all'}</Button>
      {rest > 0 ? <Button onClick={onSkip}>Upload the other {rest}</Button> : <Button onClick={onClose}>Do not upload</Button>}
    </>}>
      <ul className="max-h-[40vh] space-y-2 overflow-auto">
        {taken.map((t, i) => <li key={`${i}:${t.name}`}><span className="block break-words text-body-md text-ink">{t.name}</span><span className="block text-body-sm text-ink-muted">{placeOf(t.file)} · {fmtBytes(t.file.size)} · {t.file.uploadedBy.name} · {fmtAgo(t.file.updatedAt)}</span></li>)}
      </ul>
      <p className="mt-3 text-body-sm text-ink-muted">To put a newer file in the place of an old one, use “Versions / upload new” in the menu of that file.</p>
    </Modal>
  )
}
