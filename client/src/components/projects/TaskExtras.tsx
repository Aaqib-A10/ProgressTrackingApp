import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link2, Plus, X } from 'lucide-react'
import { api } from '../../lib/api'
import { Button } from '../ui/Button'
import { useToast } from '../ui/Toast'
import { errMsg } from '../../lib/biz'
import { cn } from '../../lib/cn'

/**
 * An extra in the task window: "Waits on" (this task cannot really start until those are done). It loads on its
 * own, so the task window opens as fast as before. Time on a task is in components/time/TimeTracking.tsx, for everyone.
 */

interface Dep { linkId: string; id: string; code: string; title: string; status: string; done: boolean }
interface Deps { waitsOn: Dep[]; blocks: Dep[]; blocked: boolean }

const secCls = 'flex items-center gap-1.5 text-[13px] font-semibold text-ink'
const fieldCls = 'h-8 rounded-md border border-line bg-card px-2.5 text-body-md text-ink placeholder:text-ink-faint focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15'

export function TaskExtras({ code, canEdit, onOpenTask }: { code: string; canEdit: boolean; onOpenTask?: (code: string) => void }) {
  return (
    <>
      <WaitsOn code={code} canEdit={canEdit} onOpenTask={onOpenTask} />
    </>
  )
}

function WaitsOn({ code, canEdit, onOpenTask }: { code: string; canEdit: boolean; onOpenTask?: (code: string) => void }) {
  const { addToast } = useToast()
  const [deps, setDeps] = useState<Deps | null>(null)
  const [on, setOn] = useState('')
  const load = useCallback(() => { api.get<Deps>(`/projects/tasks/${code}/dependencies`).then(setDeps).catch(() => setDeps({ waitsOn: [], blocks: [], blocked: false })) }, [code])
  useEffect(load, [load])
  async function add(e: FormEvent) {
    e.preventDefault()
    if (!on.trim()) return
    try { setDeps(await api.post<Deps>(`/projects/tasks/${code}/dependencies`, { on: on.trim() })); setOn('') } catch (err) { addToast({ type: 'error', message: errMsg(err, 'Could not link the tasks.') }) }
  }
  const row = (d: Dep, removable: boolean) => (
    <li key={d.linkId} className="group flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-slate-50">
      <span className={cn('h-2 w-2 shrink-0 rounded-full', d.done ? 'bg-success' : 'bg-warning')} aria-hidden />
      <button type="button" onClick={() => onOpenTask?.(d.code)} className="shrink-0 text-body-sm font-medium tabular-nums text-primary-ink hover:underline">{d.code}</button>
      <span className={cn('min-w-0 flex-1 truncate text-body-md', d.done ? 'text-ink-muted line-through' : 'text-ink')}>{d.title}</span>
      <span className="shrink-0 text-body-sm text-ink-faint">{d.status}</span>
      {removable && canEdit && <button type="button" onClick={() => api.del(`/projects/dependencies/${d.linkId}`).then(load).catch((e) => addToast({ type: 'error', message: errMsg(e, 'Could not remove the link.') }))} className="opacity-0 group-hover:opacity-100 focus:opacity-100" aria-label={`Stop waiting on ${d.code}`}><X size={14} className="text-ink-muted" /></button>}
    </li>
  )
  if (!deps) return null
  if (!canEdit && !deps.waitsOn.length && !deps.blocks.length) return null
  return (
    <section>
      <div className="mb-1 flex items-center justify-between">
        <h3 className={secCls}><Link2 size={14} />Waits on{deps.blocked && <span className="rounded-full bg-warning-muted px-1.5 text-[11px] font-medium text-warning-ink">not ready yet</span>}</h3>
      </div>
      {deps.waitsOn.length > 0 && <ul className="mb-1.5">{deps.waitsOn.map((d) => row(d, true))}</ul>}
      {canEdit && (
        <form onSubmit={add} className="flex gap-2">
          <input value={on} onChange={(e) => setOn(e.target.value.toUpperCase())} placeholder="The code of the task it waits on, like RTI-12" aria-label="Task code this task waits on" className={cn(fieldCls, 'min-w-0 flex-1')} maxLength={20} />
          <Button size="sm" variant="secondary" type="submit" aria-label="Add the link"><Plus size={14} /></Button>
        </form>
      )}
      {deps.blocks.length > 0 && (<><p className="mt-2 text-body-sm text-ink-muted">Waiting on this task:</p><ul>{deps.blocks.map((d) => row(d, false))}</ul></>)}
    </section>
  )
}
