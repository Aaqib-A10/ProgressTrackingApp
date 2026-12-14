import { useMemo, useState } from 'react'
import { Search, Settings2, UserPlus } from 'lucide-react'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { PersonAvatar, ROLE_META, fieldCls } from './pmUi'
import type { PmRole, ProjectMember } from '../../lib/projectsApi'
import { cn } from '../../lib/cn'

const ORDER: PmRole[] = ['ADMIN', 'MEMBER', 'VIEWER']

/**
 * Who is in a project: opened from the row of faces at the top of its board, by anyone who is in it.
 * It only shows the list the board already has. Adding people and changing roles stay where they were
 * (`onAdd` for whoever may add, `onManage` for the project admins).
 */
export function ProjectPeople({ projectName, members, meId, onClose, onAdd, onManage }: {
  projectName: string
  members: ProjectMember[]
  meId: string
  onClose: () => void
  onAdd?: () => void
  onManage?: () => void
}) {
  const [q, setQ] = useState('')
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const hit = words.length ? members.filter((m) => { const hay = `${m.name} ${m.email} ${ROLE_META[m.role]}`.toLowerCase(); return words.every((w) => hay.includes(w)) }) : members
    // Project admins first, then members, then viewers; by name inside each.
    return [...hit].sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || a.name.localeCompare(b.name))
  }, [members, q])

  return (
    <Modal
      open onClose={onClose} size="md" title={`People in ${projectName}`}
      footer={<>
        {onManage && <Button variant="secondary" leadingIcon={<Settings2 size={15} />} onClick={onManage}>Manage members</Button>}
        {onAdd && <Button variant="secondary" leadingIcon={<UserPlus size={15} />} onClick={onAdd}>Add people</Button>}
        <Button onClick={onClose}>Close</Button>
      </>}
    >
      <p className="text-body-sm text-ink-muted">{members.length} {members.length === 1 ? 'person is' : 'people are'} in this project. Only they see it.</p>
      {members.length > 8 && (
        <div className="relative mt-3">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find someone by name" aria-label="Find someone in this project" className={cn(fieldCls, 'pl-8')} />
        </div>
      )}
      <ul className="mt-3 max-h-[52vh] overflow-y-auto rounded-lg border border-line">
        {shown.map((m) => (
          <li key={m.id} className="flex items-center gap-3 border-b border-line/60 px-3 py-2 last:border-b-0">
            <PersonAvatar person={m} size={30} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body-md font-medium text-ink" title={m.name}>{m.name}{m.id === meId && <span className="ml-1.5 font-normal text-ink-muted">(you)</span>}</span>
              <span className="block truncate text-body-sm text-ink-muted" title={m.email}>{m.isActive ? m.email : 'No longer active in the company'}</span>
            </span>
            <Badge tone={m.role === 'ADMIN' ? 'primary' : 'neutral'} className="shrink-0">{ROLE_META[m.role]}</Badge>
          </li>
        ))}
        {!shown.length && <li className="px-3 py-6 text-center text-body-md text-ink-muted">Nobody in this project is named like that.</li>}
      </ul>
    </Modal>
  )
}
