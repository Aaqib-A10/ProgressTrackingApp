import { useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { useToast } from '../ui/Toast'
import { ROLE_META, fieldCls } from './pmUi'
import { errMsg, projectsApi, type PickUser, type PmRole } from '../../lib/projectsApi'
import { cn } from '../../lib/cn'

/**
 * Add people to a project. Opened from the board (by anyone who is in the project) and from Project settings,
 * Members. `roles` is what this person may give (BoardData.perms.addRoles): a project admin any role, a member
 * "member" or "viewer", a viewer "viewer" only. The server checks the same.
 */
export function AddPeople({ projectKey, existing, roles, onClose, onAdded }: { projectKey: string; existing: string[]; roles: PmRole[]; onClose: () => void; onAdded: () => void }) {
  const { addToast } = useToast()
  const [users, setUsers] = useState<PickUser[] | null>(null)
  const [sel, setSel] = useState<string[]>([])
  const [role, setRole] = useState<PmRole>(roles.includes('MEMBER') ? 'MEMBER' : roles[0] ?? 'VIEWER')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    projectsApi.pickableUsers()
      .then((r) => { if (live) setUsers(r.users.filter((u) => !existing.includes(u.id))) })
      .catch((e) => { if (live) { setUsers([]); setFailed(true); addToast({ type: 'error', message: errMsg(e) }) } })
    return () => { live = false }
    // The list is read once, when the window opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const word = q.trim().toLowerCase()
  const list = (users ?? []).filter((u) => !word || u.name.toLowerCase().includes(word) || (u.department ?? '').toLowerCase().includes(word))
  const add = async () => {
    if (!sel.length || busy) return
    setBusy(true)
    try {
      const r = await projectsApi.addMembers(projectKey, sel, role)
      addToast(r.added === 0
        ? { type: 'info', message: sel.length === 1 ? 'They are in this project already.' : 'They are all in this project already.' }
        : { type: 'success', message: r.added === 1 ? 'Added 1 person. They have been told.' : `Added ${r.added} people. They have been told.` })
      onAdded()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} title="Add people"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!sel.length || busy} onClick={() => void add()}>{busy ? 'Adding…' : sel.length ? `Add ${sel.length}` : 'Add'}</Button></>}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people or department" className={fieldCls} autoFocus />
          {roles.length > 1 && (
            <select value={role} onChange={(e) => setRole(e.target.value as PmRole)} className={cn(fieldCls, 'w-40')} aria-label="Role">
              {roles.map((r) => <option key={r} value={r}>{ROLE_META[r]}</option>)}
            </select>
          )}
        </div>
        <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-btn border border-line">
          {list.map((u) => (
            <li key={u.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50">
                <input type="checkbox" checked={sel.includes(u.id)} onChange={() => setSel((s) => (s.includes(u.id) ? s.filter((x) => x !== u.id) : [...s, u.id]))} className="h-4 w-4 accent-primary" />
                <span className="min-w-0 flex-1"><span className="block truncate text-body-md text-ink">{u.name}</span><span className="block truncate text-body-sm text-ink-muted">{u.department ?? u.email}</span></span>
              </label>
            </li>
          ))}
          {list.length === 0 && <li className="px-3 py-4 text-body-sm text-ink-muted">{users === null ? 'Loading…' : failed ? 'The list of people could not be read. Close this window and try again.' : word ? 'Nobody by that name.' : 'Everyone is already in this project.'}</li>}
        </ul>
        <p className="text-body-sm text-ink-muted">
          {roles.length === 1 ? `They join as ${ROLE_META[roles[0]].toLowerCase()}s. ` : ''}
          They see the whole project from then on{roles.includes('ADMIN') ? '.' : '. The project admins are told, and they change a role or take someone out.'}
        </p>
      </div>
    </Modal>
  )
}
