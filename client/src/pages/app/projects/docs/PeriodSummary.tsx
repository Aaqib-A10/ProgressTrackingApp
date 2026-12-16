import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { useRange } from '../../../../components/layout/AppShell'
import type { CustomRange, RangeKey } from '../../../../components/layout/RangeSelector'
import { PersonAvatar, fmtAgo, fmtDateTime } from '../../../../components/projects/pmUi'
import { projectsApi, type ProgressData, type ProgressPage, type ProgressWords } from '../../../../lib/projectsApi'
import { cn } from '../../../../lib/cn'

/**
 * The Content tab's answer to "how much did someone write in this period": words written, pages
 * started, sent for approval, approved and published in this project, for the period picked at the
 * top of the page (Today, Week, Month, 3 Months, Custom) and the person picked in the tab.
 * A project admin sees everyone, person by person; anyone else sees their own work.
 * Each number opens the pages it counts: a click on "Sent for approval 2" lists those two pages,
 * who sent them, to whom and when, and a click on a page opens it.
 */

type TileKey = 'written' | 'started' | 'sent' | 'approved' | 'sentBack' | 'published'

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
  // The number that is opened (its pages are listed under the numbers); none to begin with.
  const [shown, setShown] = useState<TileKey | null>(null)
  const navigate = useNavigate()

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
  const tiles: [TileKey, string, number | undefined, string][] = [
    ['written', 'Words written', t?.words, 'Words added to pages in this period'],
    ['started', 'Pages started', t?.docsStarted, 'New pages made in this period'],
    ['sent', 'Sent for approval', t?.docsSent, 'Pages sent to someone to approve'],
    ['approved', 'Approved', t?.docsApproved, own || person ? 'Pages of theirs that were approved' : 'Pages approved in this period'],
    ['sentBack', 'Sent back', t?.docsSentBack, 'Pages sent back for changes'],
    ['published', 'Published', t?.docsLive, 'Pages put live in this period'],
  ]
  const openPage = (fileId: string) => navigate(`/app/projects/${projectKey}/docs/${fileId}`)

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
        {tiles.map(([key, name, value, hint]) => {
          const on = shown === key
          return (
            <button key={key} type="button" aria-expanded={on} disabled={value === undefined} onClick={() => setShown(on ? null : key)}
              title={`${hint}. Click to see ${key === 'written' ? 'the pages they were written in' : 'the pages'}.`}
              className={cn('-mx-2 -my-1 rounded-btn px-2 py-1 text-left transition-colors', on ? 'bg-primary/10 ring-1 ring-primary/30' : 'hover:bg-slate-100')}>
              <span className={cn('flex items-center gap-1 text-[11.5px]', on ? 'font-medium text-primary-ink' : 'text-ink-muted')}>{name}{on ? <ChevronDown size={12} /> : <ChevronRight size={12} className="text-ink-faint" />}</span>
              {value === undefined ? <span className="mt-1 block h-6 w-14 animate-pulse rounded bg-slate-100" /> : <span className="block text-[20px] font-semibold leading-7 tabular-nums text-ink">{n(value)}{key === 'written' && data?.wordsPartial ? '+' : ''}</span>}
            </button>
          )
        })}
      </div>
      {shown && data && (
        <Pages kind={shown} title={tiles.find((x) => x[0] === shown)![1]} data={data} period={`${label.toLowerCase()}${from === to ? `, ${day(from)}` : `, ${day(from)} to ${day(to)}`}`} onOpen={openPage} onClose={() => setShown(null)} />
      )}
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

const STEP_WORD: Record<Exclude<TileKey, 'written'>, string> = { started: 'Started by', sent: 'Sent by', approved: 'Approved by', sentBack: 'Sent back by', published: 'Put live by' }
const NOTHING: Record<TileKey, string> = {
  written: 'Nobody added words to a page',
  started: 'No page was started',
  sent: 'No page was sent for approval',
  approved: 'No page was approved',
  sentBack: 'No page was sent back',
  published: 'No page was put live',
}

/** The pages one of the numbers counts: a line a page, newest first; a click opens the page. */
function Pages({ kind, title, data, period, onOpen, onClose }: { kind: TileKey; title: string; data: ProgressData; period: string; onOpen: (fileId: string) => void; onClose: () => void }) {
  const steps: Record<Exclude<TileKey, 'written'>, ProgressPage[]> = { started: data.started ?? [], sent: data.sent ?? [], approved: data.approved ?? [], sentBack: data.sentBack ?? [], published: data.published ?? [] }
  const words: ProgressWords[] = data.written ?? []
  const count = kind === 'written' ? words.length : steps[kind].length
  const Name = ({ fileId, name, gone }: { fileId: string | null; name: string; gone: boolean }) => (fileId && !gone
    ? <button type="button" onClick={() => onOpen(fileId)} className="max-w-full break-words text-left font-medium text-ink hover:text-primary-ink hover:underline">{name}</button>
    : <span className="break-words font-medium text-ink-muted" title="This page was deleted since, so it cannot be opened">{name} <span className="font-normal text-ink-faint">(deleted)</span></span>)
  return (
    <div className="border-t border-line bg-slate-50/50">
      <div className="flex items-center gap-2 px-4 pt-2.5">
        <p className="text-body-sm font-semibold text-ink">{title} <span className="font-normal text-ink-muted">· {count} {count === 1 ? 'page' : 'pages'}, {period}</span></p>
        <button type="button" onClick={onClose} aria-label="Close the list" className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><X size={14} /></button>
      </div>
      {count === 0 ? <p className="px-4 pb-3 pt-1 text-body-sm text-ink-muted">{NOTHING[kind]} in this period. Pick a longer one at the top of the page.</p> : (
        <ul className="max-h-80 divide-y divide-line overflow-y-auto px-4 pb-1.5 pt-1">
          {kind === 'written' ? words.map((w) => (
            <li key={w.fileId} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5 text-body-sm">
              <span className="min-w-0 flex-1 basis-56"><Name fileId={w.fileId} name={w.name} gone={w.gone} />{w.section && <span className="ml-2 text-[11.5px] text-ink-faint">{w.section}</span>}</span>
              <span className="text-ink-muted">{w.by.map((b) => b.name).join(', ') || 'Someone'}</span>
              <span className="tabular-nums text-ink-faint" title={fmtDateTime(w.at)}>{fmtAgo(w.at)}</span>
              <span className="w-24 text-right font-medium tabular-nums text-ink">{n(w.words)} {w.words === 1 ? 'word' : 'words'}</span>
            </li>
          )) : steps[kind].map((p, i) => (
            <li key={`${p.fileId ?? p.name}-${i}`} className="py-1.5 text-body-sm">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <span className="min-w-0 flex-1 basis-56"><Name fileId={p.fileId} name={p.name} gone={p.gone} />{p.section && <span className="ml-2 text-[11.5px] text-ink-faint">{p.section}</span>}</span>
                {p.writer && kind !== 'started' && <span className="text-ink-muted">Written by {p.writer.name}</span>}
                <span className="text-ink-muted">{STEP_WORD[kind]} {p.by.name}{kind === 'sent' && ` to ${p.to ?? 'the project admins'}`}</span>
                <span className="tabular-nums text-ink-faint" title={fmtDateTime(p.at)}>{fmtAgo(p.at)}</span>
              </div>
              {p.note && <p className="mt-0.5 whitespace-pre-wrap break-words text-[12px] text-ink-muted">"{p.note}"</p>}
            </li>
          ))}
        </ul>
      )}
      {count >= 500 && <p className="px-4 pb-2 text-[11.5px] text-ink-faint">The newest 500 are listed.</p>}
    </div>
  )
}
