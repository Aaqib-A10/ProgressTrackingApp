import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { useToast } from '../../../components/ui/Toast'
import { errMsg } from '../../../lib/projectsApi'
import { STAGES, socialApi, type PostCard, type Stage } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { NetworkMark, STAGE_META, localDay } from './socialUi'

/**
 * The month as a calendar: every post on the day it goes out (or went out), coloured by its stage.
 * One project, or every project the person is in. A click on a day's "+" starts a post for that day.
 */

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const SHOWN = 4

/** The six weeks a month's grid shows, from the Monday on or before the 1st. */
function gridOf(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - ((first.getDay() + 6) % 7))
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
}

export function PostCalendar({ project, refresh, onOpen, onNew, showProject }: {
  /** The project's slug; none: every project. */
  project?: string | null
  /** Changes when a post changed, so the month is read again. */
  refresh: number
  onOpen: (id: string) => void
  onNew?: (day: string) => void
  showProject?: boolean
}) {
  const { addToast } = useToast()
  const [month, setMonth] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1) })
  const [posts, setPosts] = useState<PostCard[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [hide, setHide] = useState<Stage[]>([])
  const days = useMemo(() => gridOf(month), [month])
  const from = localDay(days[0])
  const to = localDay(days[41])

  useEffect(() => {
    let on = true
    socialApi.posts({ project: project ?? null, from, to })
      .then((r) => { if (on) setPosts(r.posts) })
      .catch((e) => { if (on) { setPosts([]); addToast({ type: 'error', message: errMsg(e, 'Could not load the calendar') }) } })
    return () => { on = false }
  }, [project, from, to, refresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const byDay = useMemo(() => {
    const m = new Map<string, PostCard[]>()
    for (const p of posts ?? []) {
      if (hide.includes(p.stage)) continue
      const at = p.publishedAt ?? p.scheduledAt
      if (!at) continue
      const key = localDay(new Date(at))
      m.set(key, [...(m.get(key) ?? []), p])
    }
    for (const list of m.values()) list.sort((a, b) => (a.publishedAt ?? a.scheduledAt ?? '').localeCompare(b.publishedAt ?? b.scheduledAt ?? ''))
    return m
  }, [posts, hide])

  const today = localDay(new Date())
  const inMonth = (posts ?? []).filter((p) => { const at = p.publishedAt ?? p.scheduledAt; return !!at && new Date(at).getMonth() === month.getMonth() && new Date(at).getFullYear() === month.getFullYear() })
  const counts = Object.fromEntries(STAGES.map((s) => [s, inMonth.filter((p) => p.stage === s).length])) as Record<Stage, number>
  const step = (by: number) => { setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1)); setOpen(null) }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => step(-1)} aria-label="The month before" className="rounded-btn border border-line bg-card p-1.5 text-ink-muted shadow-xs hover:border-line-strong hover:text-ink"><ChevronLeft size={15} /></button>
          <button type="button" onClick={() => step(1)} aria-label="The month after" className="rounded-btn border border-line bg-card p-1.5 text-ink-muted shadow-xs hover:border-line-strong hover:text-ink"><ChevronRight size={15} /></button>
        </div>
        <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-ink">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <Button size="sm" variant="ghost" onClick={() => { const n = new Date(); setMonth(new Date(n.getFullYear(), n.getMonth(), 1)) }}>Today</Button>
        <span className="text-body-sm text-ink-muted">{inMonth.length} post{inMonth.length === 1 ? '' : 's'} this month</span>
        <div className="ml-auto flex flex-wrap items-center gap-1" aria-label="Stages shown">
          {STAGES.map((s) => {
            const off = hide.includes(s)
            return (
              <button key={s} type="button" aria-pressed={!off} onClick={() => setHide(off ? hide.filter((x) => x !== s) : [...hide, s])} title={off ? `Show ${STAGE_META[s].label.toLowerCase()}` : `Hide ${STAGE_META[s].label.toLowerCase()}`}
                className={cn('inline-flex items-center gap-1 rounded-full px-2 py-px text-[11.5px] font-medium transition-opacity', STAGE_META[s].chip, off && 'opacity-40')}>
                <span className={cn('h-1.5 w-1.5 rounded-full', STAGE_META[s].dot)} />{STAGE_META[s].label}{counts[s] > 0 && <span className="tabular-nums opacity-70">{counts[s]}</span>}
              </button>
            )
          })}
        </div>
      </div>

      <div className="overflow-x-auto rounded-card border border-line bg-card">
        <div className="min-w-[760px]">
          <div className="grid grid-cols-7 border-b border-line bg-slate-50/70 text-[11.5px] font-medium text-ink-muted">
            {WEEKDAYS.map((d) => <span key={d} className="px-2 py-1.5">{d}</span>)}
          </div>
          <div className={cn('grid grid-cols-7', !posts && 'animate-pulse')}>
            {days.map((d, i) => {
              const key = localDay(d)
              const list = byDay.get(key) ?? []
              const other = d.getMonth() !== month.getMonth()
              const all = open === key
              return (
                <div key={key} className={cn('group/day relative min-h-[112px] border-b border-r border-line p-1.5', i % 7 === 6 && 'border-r-0', i >= 35 && 'border-b-0', other && 'bg-slate-50/50')}>
                  <div className="mb-1 flex items-center justify-between">
                    <span className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11.5px] tabular-nums', key === today ? 'bg-primary font-semibold text-primary-on' : other ? 'text-ink-faint' : 'text-ink-muted')}>{d.getDate()}</span>
                    {onNew && key >= today && (
                      <button type="button" onClick={() => onNew(key)} aria-label={`New post for ${d.toLocaleDateString()}`} title="New post for this day"
                        className="rounded p-0.5 text-ink-faint opacity-0 hover:bg-slate-100 hover:text-ink focus-visible:opacity-100 group-hover/day:opacity-100"><Plus size={13} /></button>
                    )}
                  </div>
                  <div className="space-y-1">
                    {(all ? list : list.slice(0, SHOWN)).map((p) => {
                      const at = p.publishedAt ?? p.scheduledAt
                      // The hour sits beside the title only on a wide screen: in a narrow day it left room for one word.
                      return (
                        <button key={p.id} type="button" onClick={() => onOpen(p.id)} title={`${p.title} · ${p.sendFailed ? 'not posted, open it to see why' : STAGE_META[p.stage].label}${at ? ` · ${clock(at)}` : ''}${showProject ? ` · ${p.project.name}` : ''}`}
                          className={cn('flex w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11.5px] font-medium hover:brightness-95', STAGE_META[p.stage].chip)}>
                          {p.sendFailed ? <AlertTriangle size={12} className="shrink-0 text-danger-ink" /> : p.accounts[0] && <NetworkMark platform={p.accounts[0].platform} size={13} className="rounded-sm bg-transparent" />}
                          <span className="min-w-0 flex-1 truncate">{p.title}</span>
                          {at && <span className="hidden shrink-0 tabular-nums opacity-70 2xl:inline">{clock(at)}</span>}
                        </button>
                      )
                    })}
                    {list.length > SHOWN && (
                      <button type="button" onClick={() => setOpen(all ? null : key)} className="px-1.5 text-[11px] font-medium text-ink-muted hover:text-ink">{all ? 'Show fewer' : `${list.length - SHOWN} more`}</button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
      {posts && !inMonth.length && <p className="text-center text-body-sm text-ink-muted">Nothing is planned for this month yet. A post shows here once it has a day: give it one when you make it, or when you schedule it.</p>}
    </div>
  )
}
