import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useRange } from '../../../../components/layout/AppShell'
import type { CustomRange, RangeKey } from '../../../../components/layout/RangeSelector'
import { PersonAvatar } from '../../../../components/projects/pmUi'
import { projectsApi, type ProgressData } from '../../../../lib/projectsApi'
import { cn } from '../../../../lib/cn'

/**
 * The Content tab's answer to "how much did someone write in this period": words written, pages
 * started, sent for approval, approved and published in this project, for the period picked at the
 * top of the page (Today, Week, Month, 3 Months, Custom) and the person picked in the tab.
 * A project admin sees everyone, person by person; anyone else sees their own work.
 */

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** The dates of the period picked at the top (the same days the dashboards use). */
export function periodDates(range: RangeKey, custom: CustomRange | null, now = new Date()): { from: string; to: string; label: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (range === 'custom' && custom) return { from: custom.start, to: custom.end, label: 'Chosen dates' }
  if (range === 'today') return { from: iso(today), to: iso(today), label: 'Today' }
  if (range === 'week') return { from: iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7))), to: iso(today), label: 'This week' }
  if (range === 'rolling3m') return { from: iso(new Date(today.getFullYear(), today.getMonth() - 3, today.getDate() + 1)), to: iso(today), label: 'Last 3 months' }
  return { from: iso(new Date(today.getFullYear(), today.getMonth(), 1)), to: iso(today), label: 'This month' }
}

const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const n = (v: number) => v.toLocaleString()

export function PeriodSummary({ projectKey, person, onPerson, refresh }: { projectKey: string; person: string; onPerson: (id: string) => void; refresh: number }) {
  const { range, custom } = useRange()
  const { from, to, label } = useMemo(() => periodDates(range, custom), [range, custom])
  const [data, setData] = useState<ProgressData | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(true)

  useEffect(() => {
    let live = true
    setLoading(true)
    projectsApi.progress({ from, to, project: projectKey, person })
      .then((d) => { if (live) { setData(d); setFailed(false) } })
      .catch(() => { if (live) setFailed(true) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [from, to, projectKey, person, refresh])

  if (failed && !data) return null
  const t = data?.totals
  const own = data?.own ?? false
  const who = own ? 'Your own work' : person ? data?.people.find((p) => p.id === person)?.name ?? 'One person' : 'Everyone'
  const people = (data?.byPerson ?? []).filter((p) => p.words || p.docsStarted || p.docsSent || p.docsApproved || p.docsSentBack || p.docsLive).sort((a, b) => b.words - a.words || b.docsStarted - a.docsStarted)
  const tiles: [string, number | undefined, string][] = [
    ['Words written', t?.words, 'Words added to pages in this period'],
    ['Pages started', t?.docsStarted, 'New pages made in this period'],
    ['Sent for approval', t?.docsSent, 'Pages sent to someone to approve'],
    ['Approved', t?.docsApproved, own || person ? 'Pages of theirs that were approved' : 'Pages approved in this period'],
    ['Sent back', t?.docsSentBack, 'Pages sent back for changes'],
    ['Published', t?.docsLive, 'Pages put live in this period'],
  ]

  return (
    <section aria-label="Work on content in the period" className={cn('mt-3 rounded-card border border-line bg-card', loading && data && 'opacity-70 transition-opacity')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3">
        <p className="text-body-md font-semibold text-ink">{label} <span className="font-normal text-ink-muted">· {from === to ? day(from) : `${day(from)} to ${day(to)}`}</span></p>
        <span className="inline-flex items-center gap-1 text-body-sm text-ink-muted">
          <span className="font-medium text-ink">{who}</span>
          {!own && person && <button type="button" onClick={() => onPerson('')} className="rounded px-1 text-primary-ink hover:underline">Show everyone</button>}
        </span>
        <span className="ml-auto hidden text-body-sm text-ink-faint md:inline">Pick the period at the top of the page</span>
        <Link to="/app/projects/dashboard?view=progress" className="text-body-sm font-medium text-primary-ink hover:underline">Full progress</Link>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 px-4 py-3 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([name, value, hint]) => (
          <div key={name} title={hint}>
            <p className="text-[11.5px] text-ink-muted">{name}</p>
            {value === undefined ? <div className="mt-1 h-6 w-14 animate-pulse rounded bg-slate-100" /> : <p className="text-[20px] font-semibold leading-7 tabular-nums text-ink">{n(value)}{name === 'Words written' && data?.wordsPartial ? '+' : ''}</p>}
          </div>
        ))}
      </div>
      {!own && !person && data && (
        <div className="border-t border-line">
          <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-1.5 px-4 py-2 text-left text-body-sm font-medium text-ink-muted hover:text-ink">
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}By person <span className="tabular-nums text-ink-faint">{people.length}</span>
          </button>
          {open && (people.length === 0 ? <p className="px-4 pb-3 text-body-sm text-ink-muted">Nobody wrote or moved a page in this period. Pick a longer one at the top of the page.</p> : (
            <div className="overflow-x-auto pb-1">
              <table className="w-full min-w-[620px] text-left text-body-sm">
                <thead className="text-[11px] uppercase tracking-wide text-ink-faint">
                  <tr><th className="px-4 py-1.5 font-semibold">Person</th><th className="px-2 py-1.5 text-right font-semibold">Words written</th><th className="px-2 py-1.5 text-right font-semibold">Started</th><th className="px-2 py-1.5 text-right font-semibold">Sent</th><th className="px-2 py-1.5 text-right font-semibold">Approved</th><th className="px-2 py-1.5 text-right font-semibold">Sent back</th><th className="px-4 py-1.5 text-right font-semibold">Published</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {people.map((p) => (
                    <tr key={p.userId} className="hover:bg-slate-50">
                      <td className="px-4 py-1.5"><button type="button" onClick={() => onPerson(p.userId)} title={`Show only ${p.name}'s pages and numbers`} className="flex max-w-full items-center gap-2 text-left text-ink hover:text-primary-ink hover:underline"><PersonAvatar person={{ id: p.userId, name: p.name }} size={20} /><span className="truncate">{p.name}</span></button></td>
                      <td className="px-2 py-1.5 text-right font-medium tabular-nums text-ink">{n(p.words)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-ink-muted">{n(p.docsStarted)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-ink-muted">{n(p.docsSent)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-ink-muted">{n(p.docsApproved)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-ink-muted">{n(p.docsSentBack)}</td>
                      <td className="px-4 py-1.5 text-right tabular-nums text-ink-muted">{n(p.docsLive)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
      {data?.wordsPartial && <p className="border-t border-line px-4 py-2 text-body-sm text-ink-muted">Words are still being counted for this period, so the real number is higher. Open this tab again in a moment for the rest.</p>}
    </section>
  )
}
