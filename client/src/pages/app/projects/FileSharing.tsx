import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Download, Globe, Lock, RotateCcw, Search, Upload, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Toggle } from '../../../components/ui/Toggle'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtAgo, fmtBytes, fmtDateTime } from '../../../components/projects/pmUi'
import {
  MAX_FILE_BYTES, errMsg, projectsApi, sendProjectFile,
  type FileShare, type FileVersion, type FolderLock, type OutsideLink, type PmFileItem, type SharePerson,
} from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'

/**
 * The Files tab's sharing dialogs: who can open a locked folder, sharing with colleagues (can view /
 * can edit), earlier versions of a file, and links for people outside the company.
 */

export type ItemRef = { fileId?: string; folderId?: string; name: string }
export const apiUrl = (u: string) => (import.meta.env.VITE_API_URL ?? '/api') + u.replace(/^\/api/, '')

function Loading() { return <div className="h-24 animate-pulse rounded-lg bg-slate-100" /> }

type Pickable = { id: string; name: string; department?: string | null; role?: string }

/** Pick people from a list, with a search box. */
function PeoplePicker({ people, chosen, onChange, empty }: { people: Pickable[]; chosen: Set<string>; onChange: (s: Set<string>) => void; empty: string }) {
  const [q, setQ] = useState('')
  const shown = people.filter((p) => !q || `${p.name} ${p.department ?? ''}`.toLowerCase().includes(q.toLowerCase()))
  const flip = (id: string) => { const n = new Set(chosen); if (n.has(id)) n.delete(id); else n.add(id); onChange(n) }
  return (
    <div className="rounded-lg border border-line">
      <div className="relative border-b border-line">
        <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find someone" aria-label="Find someone" className="h-9 w-full rounded-t-lg bg-transparent pl-8 pr-2 text-body-md outline-none" />
      </div>
      {!people.length ? <p className="px-3 py-4 text-body-sm text-ink-muted">{empty}</p> : (
        <ul className="max-h-56 overflow-y-auto py-1">
          {shown.map((p) => (
            <li key={p.id}>
              <button type="button" role="checkbox" aria-checked={chosen.has(p.id)} onClick={() => flip(p.id)} className={cn('flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-body-md hover:bg-slate-50', chosen.has(p.id) && 'bg-primary/[0.05]')}>
                <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', chosen.has(p.id) ? 'border-primary bg-primary text-primary-on' : 'border-line-strong')}>{chosen.has(p.id) && <Check size={11} strokeWidth={3} />}</span>
                <PersonAvatar person={p} size={22} />
                <span className="min-w-0 flex-1 truncate text-ink">{p.name}</span>
                {p.department && <span className="shrink-0 text-body-sm text-ink-faint">{p.department}</span>}
                {p.role && <span className="shrink-0 text-body-sm text-ink-faint">{p.role === 'VIEWER' ? 'Viewer' : 'Member'}</span>}
              </button>
            </li>
          ))}
          {!shown.length && <li className="px-3 py-3 text-body-sm text-ink-muted">Nobody by that name.</li>}
        </ul>
      )}
    </div>
  )
}

// ---------- Who can open a folder ----------

export function LockDialog({ folder, onClose, onChanged }: { folder: { id: string; name: string }; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [data, setData] = useState<FolderLock | null>(null)
  const [locked, setLocked] = useState(false)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    projectsApi.folderLock(folder.id).then((r) => { setData(r); setLocked(r.locked); setChosen(new Set(r.people.map((p) => p.id))) })
      .catch((e) => { addToast({ type: 'error', message: errMsg(e) }); onClose() })
  }, [folder.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // Project admins and the folder's maker always open it: they are not on the list.
  const choosable = (data?.members ?? []).filter((m) => m.role !== 'ADMIN' && m.id !== data?.createdBy.id)
  async function save() {
    setSaving(true)
    try {
      await projectsApi.setFolderLock(folder.id, locked, locked ? [...chosen] : [])
      addToast({ type: 'success', message: locked ? `"${folder.name}" is locked` : `"${folder.name}" is open to the whole project` })
      onChanged(); onClose()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setSaving(false) }
  }
  return (
    <Modal open onClose={onClose} title={`Who can open "${folder.name}"`} size="md" footer={data?.canEdit ? <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving}>Save</Button></> : <Button onClick={onClose}>Close</Button>}>
      {!data ? <Loading /> : (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4 rounded-lg border border-line p-3">
            <div>
              <p className="flex items-center gap-1.5 text-body-md font-medium text-ink"><Lock size={15} /> Only chosen people</p>
              <p className="mt-0.5 text-body-sm text-ink-muted">Off: everyone in the project opens it. On: only the people you tick, project admins and {data.createdBy.name} (who made it). Nobody else sees it at all.</p>
            </div>
            <Toggle checked={locked} onChange={setLocked} disabled={!data.canEdit} label="Only chosen people" />
          </div>
          {locked && (
            <div>
              <p className="mb-1.5 text-body-sm font-medium text-ink">Who else can open it</p>
              {data.canEdit
                ? <PeoplePicker people={choosable} chosen={chosen} onChange={setChosen} empty="Everyone else in the project is a project admin." />
                : <p className="text-body-sm text-ink-muted">{data.people.length ? data.people.map((p) => p.name).join(', ') : 'Nobody else.'}</p>}
            </div>
          )}
          {!data.canEdit && <p className="text-body-sm text-ink-muted">Only a project admin or {data.createdBy.name} can change this.</p>}
        </div>
      )}
    </Modal>
  )
}

// ---------- Sharing with colleagues ----------

export function ShareDialog({ item, onClose, onChanged }: { item: ItemRef; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [data, setData] = useState<{ canShare: boolean; canShareEdit: boolean; shares: FileShare[] } | null>(null)
  const [people, setPeople] = useState<SharePerson[]>([])
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [canEdit, setCanEdit] = useState(false)
  const [saving, setSaving] = useState(false)
  const ref = useMemo(() => ({ fileId: item.fileId, folderId: item.folderId }), [item.fileId, item.folderId])
  const load = useCallback(() => projectsApi.shares(ref).then(setData).catch((e) => { addToast({ type: 'error', message: errMsg(e) }); onClose() }), [ref]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); projectsApi.sharePeople().then((r) => setPeople(r.users)).catch(() => setPeople([])) }, [load])
  const already = new Set((data?.shares ?? []).map((s) => s.user.id))
  const pickable = people.filter((p) => !already.has(p.id))

  async function share() {
    setSaving(true)
    try {
      await projectsApi.addShares(ref, [...chosen], canEdit)
      addToast({ type: 'success', message: `Shared with ${chosen.size} ${chosen.size === 1 ? 'person' : 'people'}. They get a notification.` })
      setChosen(new Set()); await load(); onChanged()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setSaving(false) }
  }
  async function change(fn: () => Promise<unknown>) {
    try { await fn(); await load(); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }

  return (
    <Modal open onClose={onClose} title={`Share "${item.name}"`} size="md" footer={<Button onClick={onClose}>Done</Button>}>
      {!data ? <Loading /> : (
        <div className="space-y-4">
          <p className="text-body-sm text-ink-muted">Colleagues find it under Projects → Shared with me. They see only this {item.folderId ? 'folder (not locked folders inside it)' : 'file'}, nothing else of the project.</p>
          {data.canShare && (
            <div className="space-y-2">
              <PeoplePicker people={pickable} chosen={chosen} onChange={setChosen} empty="There is nobody else to share with." />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-btn border border-line p-0.5 text-body-sm" role="radiogroup" aria-label="What they can do">
                  <button type="button" role="radio" aria-checked={!canEdit} onClick={() => setCanEdit(false)} className={cn('rounded-[6px] px-2.5 py-1', !canEdit ? 'bg-primary/10 font-medium text-primary-ink' : 'text-ink-muted')}>Can view</button>
                  <button type="button" role="radio" aria-checked={canEdit} disabled={!data.canShareEdit} title={data.canShareEdit ? undefined : 'Only the person who added it or a project admin can let others edit'} onClick={() => setCanEdit(true)} className={cn('rounded-[6px] px-2.5 py-1 disabled:opacity-40', canEdit ? 'bg-primary/10 font-medium text-primary-ink' : 'text-ink-muted')}>Can edit</button>
                </div>
                <Button size="sm" onClick={share} disabled={!chosen.size || saving}>Share{chosen.size ? ` with ${chosen.size}` : ''}</Button>
              </div>
              {canEdit && <p className="text-body-sm text-ink-muted">{item.folderId ? 'They can add files and folders here, change notes and upload new versions. They can delete only what they added.' : 'They can change its name and note and upload new versions.'}</p>}
            </div>
          )}
          <div>
            <p className="mb-1.5 text-body-sm font-medium text-ink">Shared with</p>
            {!data.shares.length ? <p className="text-body-sm text-ink-muted">Nobody yet.</p> : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {data.shares.map((s) => (
                  <li key={s.id} className="flex items-center gap-2.5 px-3 py-2">
                    <PersonAvatar person={s.user} size={24} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body-md text-ink">{s.user.name}{s.user.department && <span className="text-ink-faint"> · {s.user.department}</span>}</p>
                      <p className="text-body-sm text-ink-muted">by {s.sharedBy.name}, {fmtAgo(s.sharedAt)}</p>
                    </div>
                    {s.canChange ? (
                      <select value={s.canEdit ? 'edit' : 'view'} onChange={(e) => change(() => projectsApi.updateShare(s.id, e.target.value === 'edit'))} aria-label={`What ${s.user.name} can do`} className={cn(fieldCls, 'h-8 w-auto py-0 text-body-sm')}>
                        <option value="view">Can view</option>
                        <option value="edit" disabled={!data.canShareEdit}>Can edit</option>
                      </select>
                    ) : <span className="text-body-sm text-ink-muted">{s.canEdit ? 'Can edit' : 'Can view'}</span>}
                    {s.canChange && <button type="button" onClick={() => change(() => projectsApi.removeShare(s.id))} title="Stop sharing" aria-label={`Stop sharing with ${s.user.name}`} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-danger-ink"><X size={15} /></button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

// ---------- Versions ----------

export function VersionsDialog({ file, onClose, onChanged }: { file: PmFileItem; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [data, setData] = useState<{ canAdd: boolean; versions: FileVersion[] } | null>(null)
  const [busy, setBusy] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const load = useCallback(() => projectsApi.versions(file.id).then(setData).catch((e) => { addToast({ type: 'error', message: errMsg(e) }); onClose() }), [file.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])
  async function upload(f: File | undefined) {
    if (!f) return
    if (f.size > MAX_FILE_BYTES) { addToast({ type: 'error', message: `${f.name} is over 250 MB` }); return }
    try {
      setBusy('Uploading…')
      await sendProjectFile(f, { versionOf: file.id }, (p) => setBusy(`Uploading… ${Math.round(p * 100)}%`))
      addToast({ type: 'success', message: 'New version uploaded. The earlier one is kept below.' })
      await load(); onChanged()
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Upload failed') }) } finally { setBusy('') }
  }
  async function bringBack(v: FileVersion) {
    try { setBusy(`Bringing back version ${v.number}…`); await projectsApi.restoreVersion(file.id, v.number); addToast({ type: 'success', message: `Version ${v.number} is the newest again` }); await load(); onChanged() }
    catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy('') }
  }
  return (
    <Modal open onClose={onClose} title={`Versions of "${file.name}"`} size="md" footer={<>{data?.canAdd && <Button variant="secondary" leadingIcon={<Upload size={15} />} onClick={() => input.current?.click()} disabled={!!busy}>Upload new version</Button>}<Button onClick={onClose}>Close</Button></>}>
      <input ref={input} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; upload(f) }} />
      {busy && <p className="mb-3 rounded-lg border border-primary/25 bg-primary/[0.05] px-3 py-2 text-body-sm text-primary-ink">{busy}</p>}
      {!data ? <Loading /> : (
        <>
          <p className="mb-3 text-body-sm text-ink-muted">A new version stays the same file (same place, shares and links); the earlier ones are kept here and can be downloaded or brought back.</p>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {data.versions.map((v) => (
              <li key={v.number} className="flex items-center gap-3 px-3 py-2.5">
                <span className={cn('flex h-7 min-w-[34px] items-center justify-center rounded-full px-2 text-body-sm font-semibold tabular-nums', v.current ? 'bg-primary/10 text-primary-ink' : 'bg-slate-100 text-ink-muted')}>v{v.number}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-md text-ink">{v.name}{v.current && <span className="ml-1.5 text-body-sm font-medium text-primary-ink">now</span>}</p>
                  <p className="text-body-sm text-ink-muted" title={fmtDateTime(v.uploadedAt)}>{v.uploadedBy?.name ?? 'Someone'}, {fmtAgo(v.uploadedAt)} · {fmtBytes(v.size)}</p>
                </div>
                <a href={apiUrl(v.downloadUrl)} title="Download" aria-label={`Download version ${v.number}`} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><Download size={15} /></a>
                {!v.current && data.canAdd && <Button size="sm" variant="ghost" leadingIcon={<RotateCcw size={14} />} onClick={() => bringBack(v)} disabled={!!busy}>Bring back</Button>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  )
}

// ---------- Links for people outside the company ----------

const DAY_CHOICES = [1, 7, 30, 90]

export function OutsideLinksDialog({ item, onClose, onChanged }: { item: ItemRef; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [data, setData] = useState<{ on: boolean; canCreate: boolean; maxDays: number; links: OutsideLink[] } | null>(null)
  const [days, setDays] = useState(7)
  const [password, setPassword] = useState('')
  const [usePassword, setUsePassword] = useState(false)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState('')
  const ref = useMemo(() => ({ fileId: item.fileId, folderId: item.folderId }), [item.fileId, item.folderId])
  const load = useCallback(() => projectsApi.outsideLinks(ref).then(setData).catch((e) => { addToast({ type: 'error', message: errMsg(e) }); onClose() }), [ref]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])
  const full = (l: OutsideLink) => `${window.location.origin}${l.path}`
  async function copy(l: OutsideLink) {
    try { await navigator.clipboard.writeText(full(l)); setCopied(l.id); setTimeout(() => setCopied(''), 2000) } catch { addToast({ type: 'error', message: 'Could not copy: select the link and copy it' }) }
  }
  async function create() {
    setSaving(true)
    try {
      const r = await projectsApi.createOutsideLink(ref, days, usePassword ? password.trim() : undefined)
      await load(); onChanged(); setPassword(''); setUsePassword(false)
      void copy(r.link)
      addToast({ type: 'success', message: 'Link made and copied. Send it to the person yourself.' })
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setSaving(false) }
  }
  async function stop(l: OutsideLink) {
    try { await projectsApi.stopOutsideLink(l.id); await load(); onChanged(); addToast({ type: 'success', message: 'The link no longer works' }) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  const live = (data?.links ?? []).filter((l) => l.live)
  const ended = (data?.links ?? []).filter((l) => !l.live).slice(0, 5)
  return (
    <Modal open onClose={onClose} title="Link for people outside the company" size="md" footer={<Button onClick={onClose}>Done</Button>}>
      {!data ? <Loading /> : (
        <div className="space-y-4">
          <p className="text-body-sm text-ink-muted">Anyone with the link can open <span className="font-medium text-ink">"{item.name}"</span>{item.folderId ? ' and what is in it (not locked folders)' : ''}, read only, without a Metriq account. It stops on its end date, or when you stop it.</p>
          {!data.on && <p className="rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-body-sm text-warning-ink">Links for people outside the company are switched off for this company.</p>}
          {data.canCreate && (
            <div className="space-y-3 rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body-sm font-medium text-ink">Works for</span>
                {DAY_CHOICES.filter((d) => d <= data.maxDays).map((d) => (
                  <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d} className={cn('rounded-full border px-2.5 py-0.5 text-body-sm', days === d ? 'border-primary bg-primary/10 font-medium text-primary-ink' : 'border-line text-ink-muted hover:text-ink')}>{d === 1 ? '1 day' : `${d} days`}</button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-body-sm font-medium text-ink">Ask for a password</span>
                <Toggle checked={usePassword} onChange={setUsePassword} label="Ask for a password" />
              </div>
              {usePassword && <input type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters; tell it to them separately" maxLength={100} autoComplete="off" aria-label="Password for the link" className={fieldCls} />}
              <Button size="sm" leadingIcon={<Globe size={15} />} onClick={create} disabled={saving || (usePassword && password.trim().length < 6)}>Make link</Button>
            </div>
          )}
          {!data.canCreate && data.on && <p className="text-body-sm text-ink-muted">Only a project admin or the person who added this can make a link for it.</p>}
          {live.length > 0 && (
            <div>
              <p className="mb-1.5 text-body-sm font-medium text-ink">Working links</p>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {live.map((l) => (
                  <li key={l.id} className="space-y-1.5 px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <input readOnly value={full(l)} onFocus={(e) => e.currentTarget.select()} aria-label="Link" className={cn(fieldCls, 'h-8 min-w-0 flex-1 font-mono text-[12px]')} />
                      <Button size="sm" variant="secondary" leadingIcon={copied === l.id ? <Check size={14} /> : <Copy size={14} />} onClick={() => copy(l)}>{copied === l.id ? 'Copied' : 'Copy'}</Button>
                      {l.canStop && <Button size="sm" variant="ghost" onClick={() => stop(l)}>Stop</Button>}
                    </div>
                    <p className="text-body-sm text-ink-muted">Ends {fmtDateTime(l.expiresAt)}{l.hasPassword ? ' · password' : ''} · opened {l.views}×, {l.downloads} download{l.downloads === 1 ? '' : 's'} · made by {l.createdBy.name}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {ended.length > 0 && (
            <details className="text-body-sm text-ink-muted">
              <summary className="cursor-pointer">Links that no longer work ({ended.length})</summary>
              <ul className="mt-1.5 space-y-1">
                {ended.map((l) => <li key={l.id}>{l.revoked ? 'Stopped' : 'Ended'} · made by {l.createdBy.name} {fmtAgo(l.createdAt)} · opened {l.views}×</li>)}
              </ul>
            </details>
          )}
        </div>
      )}
    </Modal>
  )
}
