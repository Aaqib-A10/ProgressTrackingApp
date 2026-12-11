import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Clock, Download, FileCheck2, FilePen, Globe, Timer, X } from 'lucide-react'
import { Card } from '../../../components/ui/Card'
import { PillFilter } from '../../../components/ui/PillFilter'
import { useToast } from '../../../components/ui/Toast'
import { GroupedBarChart } from '../../../components/charts/GroupedBarChart'
import { AvatarStack, PersonAvatar, fieldCls, fmtDateTime } from '../../../components/projects/pmUi'
import { errMsg, projectsApi, type ProgressData, type ProgressPage, type ProgressQuery } from '../../../lib/projectsApi'
import { cn } from '../../../lib/cn'

/**
 * Progress: what got done in a period. Tasks finished, time logged and every step a page went through
 * (started, sent for approval, approved, published), for everyone, one person or one project.
 * Project admins see their projects; everyone else sees their own work.
 */

type Preset = 'this-week' | 'last-week' | 'this-month' | 'last-month' | '30d' | 'custom'
const PRESETS: { value: Preset; label: string }[] = [
  { value: 'this-week', label: 'This week' },
  { value: 'last-week', label: 'Last week' },
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom' },
]

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** The dates of a preset (weeks run Monday to Sunday). A period that is still running ends today. */
export function presetRange(preset: Exclude<Preset, 'custom'>, now = new Date()): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const monday = addDays(today, -((today.getDay() + 6) % 7))
  if (preset === 'this-week') return { from: iso(monday), to: iso(today) }
  if (preset === 'last-week') return { from: iso(addDays(monday, -7)), to: iso(addDays(monday, -1)) }
  if (preset === 'this-month') return { from: iso(new Date(today.getFullYear(), today.getMonth(), 1)), to: iso(today) }
  if (preset === 'last-month') return { from: iso(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: iso(new Date(today.getFullYear(), today.getMonth(), 0)) }
  return { from: iso(addDays(today, -29)), to: iso(today) }
}

const hours = (minutes: number) => {
  if (!minutes) return '0'
  const h = Math.floor(minutes / 60), m = minutes % 60
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`
}
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

export default function ProgressView() {
  const { addToast } = useToast()
  const [preset, setPreset] = useState<Preset>('this-week')
  const [custom, setCustom] = useState(() => presetRange('30d'))
  const [project, setProject] = useState('')
  const [person, setPerson] = useState('')
  const [data, setData] = useState<ProgressData | null>(null)
  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<'published' | 'approved' | 'tasks'>('published')

  const { from, to } = preset === 'custom' ? custom : presetRange(preset)
  const q: ProgressQuery = useMemo(() => ({ from, to, project, person }), [from, to, project, person])

  useEffect(() => {
    let live = true
    setLoading(true)
    projectsApi.progress(q)
      .then((d) => { if (live) setData(d) })
      .catch((e) => { if (live) addToast({ type: 'error', message: errMsg(e, 'Could not load the progress report') }) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [q, addToast])

  const t = data?.totals, was = data?.prev
  const own = data?.own ?? false
  const who = person ? data?.people.find((p) => p.id === person)?.name : null
  const nothing = !!t && !t.tasksDone && !t.tasksCreated && !t.minutes && !t.docsStarted && !t.docsSent && !t.docsApproved && !t.docsSentBack && !t.docsLive && !t.words
  const before = data ? `${day(data.prevFrom)} to ${day(data.prevTo)}` : ''
  const lists = { published: data?.published ?? [], approved: data?.approved ?? [], tasks: data?.tasks ?? [] }

  return (
    <div className={cn('space-y-5', loading && data && 'opacity-70 transition-opacity')}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PillFilter size="sm" options={PRESETS} value={preset} onChange={(v) => { if (v === 'custom') setCustom({ from, to }); setPreset(v) }} />
        <div className="flex flex-wrap items-end gap-2">
          {preset === 'custom' && (
            <>
              <label className="text-body-sm text-ink-muted">From<input type="date" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} className={cn(fieldCls, 'mt-0.5 h-9 w-40')} /></label>
              <label className="text-body-sm text-ink-muted">To<input type="date" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} className={cn(fieldCls, 'mt-0.5 h-9 w-40')} /></label>
            </>
          )}
          <label className="text-body-sm text-ink-muted">Project
            <select value={project} onChange={(e) => setProject(e.target.value)} className={cn(fieldCls, 'mt-0.5 h-9 w-44')}>
              <option value="">{own ? 'All my projects' : 'All projects'}</option>
              {data?.projects.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
            </select>
          </label>
          {!own && (
            <label className="text-body-sm text-ink-muted">Person
              <select value={person} onChange={(e) => setPerson(e.target.value)} className={cn(fieldCls, 'mt-0.5 h-9 w-44')}>
                <option value="">Everyone</option>
                {data?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
        </div>
      </div>

      <p className="text-body-sm text-ink-muted">
        {day(from)} to {day(to)}
        {own ? ' · your own work' : who ? <> · <span className="font-medium text-ink">{who}</span> <button type="button" onClick={() => setPerson('')} className="ml-0.5 inline-flex translate-y-0.5 rounded p-0.5 text-ink-faint hover:bg-slate-100 hover:text-ink" aria-label="Show everyone" title="Show everyone"><X size={13} /></button></> : ' · everyone'}
        {data && <> · the arrows compare with {before}</>}
      </p>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat icon={<CheckCircle2 size={16} />} label="Tasks finished" value={t?.tasksDone} was={was?.tasksDone} />
        <Stat icon={<Globe size={16} />} label="Pages published" value={t?.docsLive} was={was?.docsLive} />
        <Stat icon={<FileCheck2 size={16} />} label="Pages approved" value={t?.docsApproved} was={was?.docsApproved} />
        <Stat icon={<FilePen size={16} />} label="Pages started" value={t?.docsStarted} was={was?.docsStarted} hint={t ? `${t.docsSent} sent for approval${t.docsSentBack ? `, ${t.docsSentBack} sent back` : ''}` : undefined} />
        <Stat icon={<Clock size={16} />} label="Time logged" value={t ? hours(t.minutes) : undefined} was={was?.minutes} now={t?.minutes} show={(n) => hours(Math.abs(n))} />
        <Stat icon={<Timer size={16} />} label="Finished on time" value={data ? (data.onTimeRate == null ? 'n/a' : `${data.onTimeRate}%`) : undefined} hint={t ? `${t.words.toLocaleString()}${data?.wordsPartial ? '+' : ''} words written` : undefined} />
      </div>

      {nothing ? (
        <div className="rounded-card border border-dashed border-line bg-card px-6 py-14 text-center">
          <p className="text-body-lg font-medium text-ink">Nothing was recorded in these days</p>
          <p className="mx-auto mt-1 max-w-md text-body-md text-ink-muted">Tasks moved to Done, time logged on tasks, and pages written, approved or published in a project's Content tab show here by themselves.</p>
        </div>
      ) : (
        <>
          <Card title="Over the period" subtitle={data ? `By ${data.bucket}` : undefined}>
            <div className="mt-3">
              {data ? <GroupedBarChart data={data.series} xKey="label" series={[{ key: 'tasksDone', label: 'Tasks finished' }, { key: 'docsApproved', label: 'Pages approved' }, { key: 'docsLive', label: 'Pages published' }]} height={250} /> : <div className="h-[250px] animate-pulse rounded bg-slate-100" />}
            </div>
          </Card>

          <Card title={own ? 'My numbers' : 'By person'} subtitle={own ? undefined : 'A page counts for whoever wrote it; reviews count for whoever approved it or sent it back'} action={<CsvLink href={projectsApi.progressCsvUrl('people', q)} />} flush>
            <Table
              head={['Person', 'Tasks finished', 'On time', 'Open now', 'Time logged', 'Pages started', 'Sent', 'Approved', 'Sent back', 'Published', 'Words', 'Reviews']}
              tips={{ 6: 'Sent for approval', 8: 'Sent back for changes', 10: 'Words added in their own writing', 11: 'Pages they approved or sent back' }}
              min={980}
              rows={(data?.byPerson ?? []).map((p) => [
                own ? <span key="n" className="inline-flex items-center gap-2 whitespace-nowrap font-medium text-ink"><PersonAvatar person={{ id: p.userId, name: p.name }} size={22} />{p.name}</span>
                  : <button key="n" type="button" onClick={() => setPerson(person === p.userId ? '' : p.userId)} className="inline-flex items-center gap-2 whitespace-nowrap font-medium text-ink hover:text-primary-ink" title={person === p.userId ? 'Show everyone' : `Show only ${p.name}`}><PersonAvatar person={{ id: p.userId, name: p.name }} size={22} />{p.name}</button>,
                p.tasksDone,
                p.onTimeRate == null ? '·' : `${p.onTimeRate}%`,
                <span key="o" className="whitespace-nowrap">{p.open}{p.overdue > 0 && <span className="ml-1 font-semibold text-danger-ink" title={`${p.overdue} overdue`}>({p.overdue} late)</span>}</span>,
                <span key="h" className="whitespace-nowrap">{hours(p.minutes)}</span>,
                p.docsStarted, p.docsSent, p.docsApproved,
                <span key="b" className={cn(p.docsSentBack > 0 && 'text-warning-ink')}>{p.docsSentBack}</span>,
                p.docsLive, p.words.toLocaleString(), p.reviews,
              ])}
              empty="Nobody has anything in these days."
            />
          </Card>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card className="min-w-0" title="By project" action={<CsvLink href={projectsApi.progressCsvUrl('projects', q)} />} flush>
              <Table head={['Project', 'Tasks done', 'Time', 'Pages started', 'Approved', 'Published']} tips={{ 1: 'Tasks finished in these days', 2: 'Time logged on tasks' }} min={480} rows={(data?.byProject ?? []).filter((p) => p.tasksDone || p.minutes || p.docsStarted || p.docsApproved || p.docsLive || (data?.byProject.length ?? 0) <= 8).map((p) => [
                <Link key="p" to={`/app/projects/${p.key}`} className="inline-flex items-center gap-2 font-medium text-ink hover:text-primary-ink"><span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: p.color }} />{p.name}</Link>,
                p.tasksDone, hours(p.minutes), p.docsStarted, p.docsApproved, p.docsLive,
              ])} empty="No projects." />
            </Card>
            <Card className="min-w-0" title="Content by section" subtitle="Blogs, case studies, service pages: how many of each" action={<CsvLink href={projectsApi.progressCsvUrl('sections', q)} />} flush>
              <Table head={['Section', 'Project', 'Started', 'Approved', 'Published']} min={460} leftCols={2} rows={(data?.bySection ?? []).map((s) => [
                <span key="s" className="font-medium text-ink">{s.section}</span>,
                <Link key="p" to={`/app/projects/${s.project}?view=content`} className="text-ink-muted hover:text-primary-ink">{s.projectName}</Link>,
                s.started, s.approved, s.live,
              ])} empty="No pages were started, approved or published in these days." />
            </Card>
          </div>

          <Card
            title="Behind the numbers"
            action={<div className="flex flex-wrap items-center justify-end gap-3"><PillFilter size="sm" value={list} onChange={setList} options={[{ value: 'published', label: `Published (${lists.published.length})` }, { value: 'approved', label: `Approved (${lists.approved.length})` }, { value: 'tasks', label: `Tasks finished (${lists.tasks.length})` }]} /><CsvLink href={projectsApi.progressCsvUrl(list, q)} /></div>}
            flush
          >
            {list === 'tasks' ? (
              <Table head={['Task', 'Title', 'Project', 'Who', 'Finished', 'On time']} leftCols={3} rows={lists.tasks.map((x) => [
                <Link key="c" to={`/app/projects/${x.project.key}?task=${x.code}`} className="whitespace-nowrap font-mono text-body-sm text-primary-ink">{x.code}</Link>,
                x.title, x.project.name,
                <span key="a" className="inline-flex justify-end"><AvatarStack people={x.assignees} size={22} /></span>,
                <span key="f" className="whitespace-nowrap">{fmtDateTime(x.completedAt)}</span>,
                x.onTime == null ? <span key="t" className="whitespace-nowrap text-ink-faint">no due date</span> : x.onTime ? <span key="t" className="text-success-ink">yes</span> : <span key="t" className="font-semibold text-danger-ink">late</span>,
              ])} empty="No tasks were finished in these days." />
            ) : (
              <Table head={['Page', 'Section', 'Project', 'Written by', list === 'published' ? 'Put live by' : 'Approved by', 'When']} leftCols={5} rows={lists[list].map((x) => [
                <PageLink key="n" page={x} />,
                x.section ?? <span key="s" className="text-ink-faint">none</span>,
                x.project.name,
                x.writer?.name ?? <span key="w" className="text-ink-faint">unknown</span>,
                x.by.name,
                <span key="f" className="whitespace-nowrap">{fmtDateTime(x.at)}</span>,
              ])} empty={list === 'published' ? 'No pages were published in these days.' : 'No pages were approved in these days.'} />
            )}
          </Card>
        </>
      )}
    </div>
  )
}

function PageLink({ page }: { page: ProgressPage }) {
  if (!page.fileId) return <span className="text-ink-muted" title="This page was deleted later">{page.name}</span>
  const to = page.kind === 'DOC' ? `/app/projects/${page.project.key}/docs/${page.fileId}` : `/app/projects/${page.project.key}?view=files`
  return <Link to={to} className="font-medium text-ink hover:text-primary-ink">{page.name}</Link>
}

/** A number with how it moved against the period before. `now`/`was` are compared; `value` is what is shown. */
function Stat({ icon, label, value, was, now, hint, show }: { icon: ReactNode; label: string; value: number | string | undefined; was?: number; now?: number; hint?: string; show?: (diff: number) => string }) {
  const cur = now ?? (typeof value === 'number' ? value : undefined)
  const diff = cur != null && was != null ? cur - was : null
  return (
    <div className="rounded-card border border-line bg-card p-4 shadow-card">
      <div className="flex items-center gap-1.5 text-body-sm text-ink-muted">{icon}{label}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className="text-metric-lg tabular-nums text-ink">{value ?? <span className="inline-block h-8 w-12 animate-pulse rounded bg-slate-100" />}</span>
        {diff != null && diff !== 0 && (
          <span className={cn('whitespace-nowrap text-body-sm font-semibold tabular-nums', diff > 0 ? 'text-success-ink' : 'text-danger-ink')} title={`${was != null ? (show ? show(was) : was) : ''} in the period before`}>
            {diff > 0 ? '▲' : '▼'} {show ? show(diff) : Math.abs(diff)}
          </span>
        )}
      </div>
      {hint && <p className="mt-0.5 text-body-sm text-ink-muted">{hint}</p>}
    </div>
  )
}

function CsvLink({ href }: { href: string }) {
  return <a href={href} className="inline-flex items-center gap-1 whitespace-nowrap text-body-sm font-semibold text-primary-ink"><Download size={14} /> CSV</a>
}

function Table({ head, rows, empty, tips, min = 620, leftCols = 1 }: { head: string[]; rows: ReactNode[][]; empty: string; tips?: Record<number, string>; min?: number; leftCols?: number }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-body-md" style={{ minWidth: min }}>
        <thead className="border-y border-line bg-slate-50">
          <tr>{head.map((h, i) => <th key={h} scope="col" title={tips?.[i]} className={cn('whitespace-nowrap px-4 py-2 text-label-md uppercase text-ink-muted', i < leftCols ? 'text-left' : 'text-right')}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => <tr key={i} className={cn(i % 2 === 1 && 'bg-slate-50/50')}>{r.map((c, j) => <td key={j} className={cn('px-4 py-2 tabular-nums', j < leftCols ? 'text-left' : 'text-right')}>{c}</td>)}</tr>)}
          {rows.length === 0 && <tr><td colSpan={head.length} className="px-4 py-8 text-center text-ink-muted">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  )
}
