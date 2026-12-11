import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { useToast } from '../../../components/ui/Toast'
import { AvatarStack, DueChip, PRIORITIES, PRIORITY_META, PriorityIcon, StatusIcon, fmtAgo } from '../../../components/projects/pmUi'
import { errMsg, projectsApi, type BoardColumn, type PmPriority, type ProjectMember, type TaskCard } from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'
import { PointsBadge, TypeIcon, useAgile } from '../../../components/projects/agileUi'

type SortKey = 'code' | 'title' | 'status' | 'assignee' | 'priority' | 'due' | 'updated'
const PRI_RANK: Record<PmPriority, number> = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }

/** Sortable table of the project's tasks with bulk actions for project admins. */
export function ListView({ projectKey, tasks, columns, members, canManage, onOpen, onChanged }: {
  projectKey: string
  tasks: TaskCard[]
  columns: BoardColumn[]
  members: ProjectMember[]
  canManage: boolean
  onOpen: (code: string) => void
  onChanged: () => void
}) {
  const { addToast } = useToast()
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'due', dir: 1 })
  const [sel, setSel] = useState<Set<string>>(new Set())
  // Type and points show only in a project that uses them.
  const agile = useAgile()
  const colPos = useMemo(() => new Map(columns.map((c) => [c.id, c.position])), [columns])

  const rows = useMemo(() => {
    const v = (t: TaskCard): string | number => {
      switch (sort.key) {
        case 'code': return Number(t.code.split('-')[1])
        case 'title': return t.title.toLowerCase()
        case 'status': return colPos.get(t.columnId) ?? 0
        case 'assignee': return t.assignees[0]?.name.toLowerCase() ?? '~'
        case 'priority': return PRI_RANK[t.priority]
        case 'due': return t.dueAt ? new Date(t.dueAt).getTime() : Number.MAX_SAFE_INTEGER
        case 'updated': return -new Date(t.updatedAt).getTime()
      }
    }
    return [...tasks].sort((a, b) => (v(a) < v(b) ? -1 : v(a) > v(b) ? 1 : 0) * sort.dir)
  }, [tasks, sort, colPos])

  // Only rows still on screen stay selected (a filter can hide selected tasks).
  useEffect(() => {
    setSel((s) => {
      const visible = new Set(rows.map((r) => r.id))
      const keep = [...s].filter((id) => visible.has(id))
      return keep.length === s.size ? s : new Set(keep)
    })
  }, [rows])
  const toggleAll = () => setSel((s) => (s.size === rows.length ? new Set() : new Set(rows.map((r) => r.id))))
  async function bulk(body: { columnId?: string; priority?: PmPriority; assigneeId?: string | null; delete?: boolean }) {
    try {
      const r = await projectsApi.bulk(projectKey, { taskIds: [...sel], ...body })
      const skipped = (r as { skipped?: number }).skipped ?? 0
      addToast({
        type: skipped && !r.updated ? 'error' : 'success',
        message: body.delete
          ? `Deleted ${r.updated} task${r.updated === 1 ? '' : 's'}${skipped ? `. ${skipped} skipped: only the person who created a task can delete it` : ''}`
          : `Updated ${r.updated} task${r.updated === 1 ? '' : 's'}`,
      })
      setSel(new Set())
      onChanged()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }

  const Th = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th scope="col" className={cn('h-9 px-3 text-left font-normal', className)}>
      <button type="button" onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : 1 }))} className="inline-flex items-center gap-1 text-[12px] font-medium text-ink-muted hover:text-ink">
        {children}{sort.key === k && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      </button>
    </th>
  )

  return (
    <div className="space-y-2">
      {canManage && sel.size > 0 && (
        <div className="sticky top-2 z-10 flex animate-rise-in flex-wrap items-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-body-sm shadow-raised">
          <span className="mr-1 inline-flex h-6 items-center rounded-md bg-primary/10 px-2 font-medium text-primary-ink">{sel.size} selected</span>
          <select defaultValue="" onChange={(e) => { if (e.target.value) bulk({ columnId: e.target.value }); e.target.value = '' }} className="h-7 rounded-md border border-line bg-card px-2 text-body-sm shadow-xs" aria-label="Move selected to">
            <option value="">Move to…</option>
            {columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select defaultValue="" onChange={(e) => { if (e.target.value) bulk({ priority: e.target.value as PmPriority }); e.target.value = '' }} className="h-7 rounded-md border border-line bg-card px-2 text-body-sm shadow-xs" aria-label="Set priority">
            <option value="">Priority…</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_META[p].label}</option>)}
          </select>
          <select defaultValue="" onChange={(e) => { if (e.target.value) bulk({ assigneeId: e.target.value === '__none' ? null : e.target.value }); e.target.value = '' }} className="h-7 rounded-md border border-line bg-card px-2 text-body-sm shadow-xs" aria-label="Assign selected">
            <option value="">Assign to…</option>
            <option value="__none">Nobody</option>
            {members.filter((m) => m.role !== 'VIEWER').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <Button size="sm" variant="danger" leadingIcon={<Trash2 size={14} />} onClick={() => { if (window.confirm(`Delete ${sel.size} task(s)? Only tasks you created will be deleted.`)) bulk({ delete: true }) }}>Delete</Button>
          <button type="button" className="ml-auto text-ink-muted hover:text-ink" onClick={() => setSel(new Set())}>Clear</button>
        </div>
      )}
      <div className="overflow-x-auto rounded-card border border-line bg-card shadow-xs">
        <table className="w-full min-w-[760px] text-body-md">
          <thead className="sticky top-0 border-b border-line bg-slate-50/80 backdrop-blur">
            <tr>
              {canManage && <th className="w-8 px-3"><input type="checkbox" checked={rows.length > 0 && sel.size === rows.length} onChange={toggleAll} className="h-4 w-4 accent-primary" aria-label="Select all" /></th>}
              <Th k="code" className="w-24">Task</Th>
              <Th k="title">Title</Th>
              <Th k="status">Status</Th>
              <Th k="assignee">Assignee</Th>
              <Th k="priority">Priority</Th>
              <Th k="due">Due</Th>
              <Th k="updated">Updated</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((t) => (
              <tr key={t.id} className={cn('group h-11 cursor-pointer transition-colors hover:bg-slate-50', sel.has(t.id) && 'bg-primary/[0.04]')} onClick={() => onOpen(t.code)}>
                {canManage && (
                  <td className="px-3" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" checked={sel.has(t.id)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); return n })} className="h-4 w-4 accent-primary" aria-label={`Select ${t.code}`} />
                  </td>
                )}
                <td className="px-3 font-mono text-[12px] text-ink-faint"><span className="inline-flex items-center gap-1.5">{agile && <TypeIcon type={t.type} size={14} />}{t.code}</span></td>
                <td className="max-w-[340px] truncate px-3 font-medium text-ink">{t.title}{agile && t.points != null && <PointsBadge points={t.points} className="ml-2 align-middle" />}</td>
                <td className="px-3"><span className="inline-flex items-center gap-1.5 text-body-sm text-ink"><StatusIcon name={t.status} category={t.category} color={columns.find((c) => c.id === t.columnId)?.color} size={13} />{t.status}</span></td>
                <td className="px-3"><AvatarStack people={t.assignees} max={3} size={22} /></td>
                <td className="px-3"><PriorityIcon priority={t.priority} withLabel /></td>
                <td className="px-3">{t.dueAt ? <DueChip dueAt={t.dueAt} category={t.category} /> : <span className="text-body-sm text-ink-faint">None</span>}</td>
                <td className="px-3 text-body-sm tabular-nums text-ink-faint">{fmtAgo(t.updatedAt)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-10 text-center text-body-md text-ink-muted">No tasks match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
