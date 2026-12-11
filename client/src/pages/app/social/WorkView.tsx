import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Download, PenLine, Palette, Send, Megaphone, Undo2, Activity } from 'lucide-react'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { StatCard } from '../../../components/StatCard'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { socialApi, type PersonWork, type WorkReport, type WorkTotals } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { ProjectMark, day, eventText, hours, linkBtn, num, pct, signed, usePeriod, when } from './socialUi'

/**
 * Who did how much on the social posts in the period picked at the top of the page: posts started,
 * briefs handed over, designs delivered (and how many on time), posts sent for approval, reviews
 * done, posts approved, sent back and published, person by person, with the list behind the numbers.
 * Whoever runs a project sees everyone in it; anyone else sees their own work.
 */

const JOB: Record<string, string> = { SOCIAL: 'Social', DESIGN: 'Designer', REVIEW: 'Approver' }
const COLS: { key: keyof WorkTotals; label: string; title: string }[] = [
  { key: 'created', label: 'Started', title: 'Posts they started' },
  { key: 'briefed', label: 'Briefs', title: 'Posts they handed to a designer' },
  { key: 'delivered', label: 'Designs', title: 'Designs they delivered' },
  { key: 'submitted', label: 'Sent', title: 'Posts they sent for approval' },
  { key: 'reviews', label: 'Reviews', title: 'Posts they approved or sent back as the approver' },
  { key: 'approved', label: 'Approved', title: 'Their posts that were approved' },
  { key: 'sentBack', label: 'Sent back', title: 'Their posts or designs that were sent back for changes' },
  { key: 'published', label: 'Published', title: 'Posts they published' },
]

function csv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map((c) => { const s = String(c); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }).join(',')).join('\n')
}

export function WorkView({ slug, onOpenPost, refresh = 0 }: { slug?: string | null; onOpenPost?: (postId: string, projectSlug: string) => void; refresh?: number }) {
  const { addToast } = useToast()
  const { from, to, label } = usePeriod()
  const [data, setData] = useState<WorkReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [person, setPerson] = useState('')

  useEffect(() => {
    let on = true
    setLoading(true)
    socialApi.work(from, to, slug ?? null)
      .then((r) => { if (on) setData(r) })
      .catch((e) => { if (on) addToast({ type: 'error', message: errMsg(e, 'Could not load the work') }) })
      .finally(() => { if (on) setLoading(false) })
    return () => { on = false }
  }, [from, to, slug, refresh]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (person && data && !data.people.some((p) => p.userId === person)) setPerson('') }, [data, person])

  const one = data?.people.find((p) => p.userId === person) ?? null
  const t: WorkTotals | undefined = one ?? data?.totals
  const b = one ? undefined : data?.before
  const lines = useMemo(() => (data?.lines ?? []).filter((l) => !person || l.actor.id === person || l.subject?.id === person), [data, person])
  const many = !slug && (data?.projects.length ?? 0) > 1
  const d = (k: keyof WorkTotals) => (t && b && typeof t[k] === 'number' && typeof b[k] === 'number' ? { delta: (t[k] as number) - (b[k] as number), deltaLabel: signed((t[k] as number) - (b[k] as number)) } : {})

  function download() {
    if (!data) return
    const head = ['Person', 'Job', ...COLS.map((c) => c.label), 'Designs on time', 'Designs with a due date', 'Average design time (h)', 'Average review time (h)']
    const body = data.people.map((p) => [p.name, JOB[p.job ?? ''] ?? '', ...COLS.map((c) => p[c.key] as number), p.onTime, p.dueCount, p.designHours ?? '', p.reviewHours ?? ''])
    const blob = new Blob([csv([head, ...body])], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `social-work-${data.period.from}-to-${data.period.to}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className={cn('space-y-4', loading && data && 'opacity-70 transition-opacity')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body-md text-ink-muted">
          <b className="font-medium text-ink">{label}</b>{data && <> · {day(data.period.from)} to {day(data.period.to)}</>} · {!data ? ' ' : one ? <>{one.name} <button type="button" onClick={() => setPerson('')} className="font-medium text-primary-ink hover:underline">Show everyone</button></> : data.everyone ? 'Everyone' : 'Your own work'}
        </p>
        {data?.everyone && data.people.length > 0 && <button type="button" onClick={download} className={linkBtn}><Download size={14} /> CSV</button>}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        <StatCard tone="indigo" icon={<PenLine />} label="Posts started" value={num(t?.created)} {...d('created')} />
        <StatCard tone="violet" icon={<Palette />} label="Designs delivered" value={num(t?.delivered)} {...d('delivered')} caption={t?.onTimeRate != null ? `${pct(t.onTimeRate, 0)} on time` : t?.designHours != null ? `${hours(t.designHours)} on average` : undefined} />
        <StatCard tone="sky" icon={<Send />} label="Sent for approval" value={num(t?.submitted)} {...d('submitted')} />
        <StatCard tone="emerald" icon={<CheckCircle2 />} label="Approved" value={num(t?.approved)} {...d('approved')} caption={t?.reviewHours != null ? `answered in ${hours(t.reviewHours)}` : undefined} />
        <StatCard tone="rose" icon={<Undo2 />} label="Sent back" value={num(t?.sentBack)} {...(t && b ? { delta: b.sentBack - t.sentBack, deltaLabel: signed(t.sentBack - b.sentBack) } : {})} />
        <StatCard tone="amber" icon={<Megaphone />} label="Published" value={num(t?.published)} {...d('published')} />
      </div>

      {data?.everyone && (
        <Card title="Person by person" subtitle="Click a person to see only their work" flush>
          {!data.people.length ? <EmptyState compact icon={<Activity />} title="Nothing was done in this period" hint="Pick a longer period at the top of the page." /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-body-md">
                <thead className="border-b border-line bg-slate-50/70 text-[11.5px] font-medium text-ink-muted">
                  <tr>
                    <th className="px-4 py-2 font-medium">Person</th>
                    {COLS.map((c) => <th key={c.key} title={c.title} className="px-2.5 py-2 text-right font-medium">{c.label}</th>)}
                    <th className="px-2.5 py-2 text-right font-medium" title="Designs delivered by their due date, of those that had one">On time</th>
                    <th className="px-2.5 py-2 text-right font-medium" title="From the brief to the design, on average">Design time</th>
                    <th className="px-4 py-2 text-right font-medium" title="From “sent for approval” to their answer, on average">Review time</th>
                  </tr>
                </thead>
                <tbody>
                  {data.people.map((p) => <PersonRow key={p.userId} p={p} on={person === p.userId} onPick={() => setPerson(person === p.userId ? '' : p.userId)} />)}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <div className={cn('grid gap-4', many && 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]')}>
        {many && (
          <Card title="By project">
            <div className="divide-y divide-line">
              {data!.projects.map((p, i) => (
                <div key={p.id} className="flex items-center gap-3 py-2">
                  <ProjectMark project={p} size={28} index={i} className="rounded-md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body-md font-medium text-ink">{p.name}</p>
                    <p className="text-body-sm tabular-nums text-ink-muted">{p.totals.created} started · {p.totals.delivered} designed · {p.totals.approved} approved{p.everyone ? '' : ' · your work only'}</p>
                  </div>
                  <p className="text-right text-[15px] font-semibold tabular-nums text-ink">{p.totals.published}<span className="block text-[11px] font-normal text-ink-muted">published</span></p>
                </div>
              ))}
            </div>
          </Card>
        )}
        <Card title="What happened" subtitle={lines.length ? `${lines.length}${data && data.lines.length >= 400 ? '+' : ''} step${lines.length === 1 ? '' : 's'}${one ? ` by or for ${one.name}` : ''}` : undefined}>
          {!lines.length ? <EmptyState compact icon={<Activity />} title={data ? 'No steps in this period' : 'Loading…'} /> : (
            <ol className="max-h-[520px] space-y-2.5 overflow-y-auto pr-1">
              {lines.map((l) => (
                <li key={l.id} className="flex gap-2.5 text-body-md">
                  <PersonAvatar person={l.actor} size={22} />
                  <div className="min-w-0 flex-1">
                    <p className="text-ink"><b className="font-medium">{l.actor.name}</b> <span className="text-ink-muted">{eventText(l)}:</span>{' '}
                      {l.post.id && onOpenPost ? <button type="button" onClick={() => onOpenPost(l.post.id!, l.project.slug)} className="font-medium text-primary-ink hover:underline">{l.post.title}</button> : <span className="font-medium">{l.post.title}</span>}</p>
                    {l.note && (l.type === 'CHANGES' || l.type === 'APPROVED' || l.type === 'SUBMITTED') && <p className="mt-0.5 line-clamp-2 text-body-sm text-ink-muted">“{l.note}”</p>}
                    <p className="text-[11px] text-ink-faint">{when(l.at)}{many ? ` · ${l.project.name}` : ''}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </div>
  )
}

function PersonRow({ p, on, onPick }: { p: PersonWork; on: boolean; onPick: () => void }) {
  return (
    <tr onClick={onPick} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onPick() }} aria-selected={on}
      className={cn('cursor-pointer border-b border-line last:border-b-0 hover:bg-slate-50 focus:outline-none focus-visible:bg-slate-50', on && 'bg-primary/[0.06] hover:bg-primary/[0.06]')}>
      <td className="px-4 py-2">
        <div className="flex items-center gap-2.5"><PersonAvatar person={{ id: p.userId, name: p.name }} size={26} /><div className="min-w-0"><p className="truncate font-medium text-ink">{p.name}</p><p className="text-[11.5px] text-ink-muted">{JOB[p.job ?? ''] ?? 'Not in the team'}</p></div></div>
      </td>
      {COLS.map((c) => <td key={c.key} className={cn('px-2.5 py-2 text-right tabular-nums', (p[c.key] as number) ? (c.key === 'sentBack' ? 'text-danger-ink' : 'text-ink') : 'text-ink-faint')}>{p[c.key] as number}</td>)}
      <td className="px-2.5 py-2 text-right tabular-nums text-ink-muted">{p.dueCount ? `${p.onTime}/${p.dueCount}` : '–'}</td>
      <td className="px-2.5 py-2 text-right tabular-nums text-ink-muted">{hours(p.designHours)}</td>
      <td className="px-4 py-2 text-right tabular-nums text-ink-muted">{hours(p.reviewHours)}</td>
    </tr>
  )
}
