import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, History, PencilLine, TrendingUp, Users, Eye, Heart, Percent } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { StatCard } from '../../../components/StatCard'
import { GroupedBarChart } from '../../../components/charts/GroupedBarChart'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { socialApi, type AccountGrowth, type AccountStats, type GrowthReport, type StatInput } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { Delta, NetworkMark, ProjectMark, accountName, day, dayLong, localDay, networkLabel, num, pct, signed, signedPct, usePeriod, fieldBare } from './socialUi'

/**
 * How much the social accounts grew in the period picked at the top of the page: followers gained
 * (and lost), account by account and project by project, against the period before. The numbers
 * come from the counts the team types in ("Type the counts"); every figure says which two counts it
 * was measured between, and an account nobody counted lately is marked, never guessed.
 */

export function GrowthView({ slug, refresh = 0 }: { slug?: string | null; refresh?: number }) {
  const { addToast } = useToast()
  const { from, to, label } = usePeriod()
  const [data, setData] = useState<GrowthReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const [enter, setEnter] = useState<string | null>(null)
  const [history, setHistory] = useState<string | null>(null)

  useEffect(() => {
    let on = true
    setLoading(true)
    socialApi.growth(from, to, slug ?? null)
      .then((r) => { if (on) setData(r) })
      .catch((e) => { if (on) addToast({ type: 'error', message: errMsg(e, 'Could not load the growth') }) })
      .finally(() => { if (on) setLoading(false) })
    return () => { on = false }
  }, [from, to, slug, tick, refresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const t = data?.total
  const many = !slug && (data?.projects.length ?? 0) > 1
  const canEnterOne = data?.projects.find((p) => p.canEnter && data.accounts.some((a) => a.project.id === p.id))
  const stale = (data?.accounts ?? []).filter((a) => a.stale && a.status === 'ACTIVE')
  const chart = useMemo(() => (data?.series.points ?? []).map((p) => ({ label: p.label, gained: p.gained })), [data])
  const rows = useMemo(() => [...(data?.accounts ?? [])].sort((a, b) => (b.growth.net ?? -Infinity) - (a.growth.net ?? -Infinity) || (b.growth.latest?.followers ?? 0) - (a.growth.latest?.followers ?? 0)), [data])
  const best = rows.find((r) => r.growth.net != null && r.growth.net > 0)
  // The count growth starts from can be days older than the period ("today" against a count of last week):
  // the gain is then everything since that count, and the screen says so.
  const since = useMemo(() => {
    if (!data) return null
    const starts = data.accounts.filter((a) => a.growth.net != null && !a.growth.sinceFirst && a.growth.start).map((a) => a.growth.start!.date).sort()
    return starts.length && starts[0] < data.before.to ? starts[0] : null
  }, [data])

  if (data && !data.accounts.length) {
    return <Card><EmptyState icon={<TrendingUp />} title="No accounts to follow yet" hint={slug ? 'Add this project\'s Instagram, Facebook, LinkedIn or other accounts in Settings. Then type how many followers each has, and their growth shows here.' : 'Open a project and add its accounts in Settings. Then type how many followers each has, and their growth shows here.'} /></Card>
  }

  return (
    <div className={cn('space-y-4', loading && data && 'opacity-70 transition-opacity')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body-md text-ink-muted">
          <b className="font-medium text-ink">{label}</b>{data && <> · {day(data.period.from)} to {day(data.period.to)}, against {day(data.before.from)} to {day(data.before.to)}</>}
        </p>
        {canEnterOne && (
          <Button size="sm" leadingIcon={<PencilLine size={14} />} onClick={() => setEnter(slug ?? (data!.projects.filter((p) => p.canEnter).length === 1 ? canEnterOne.slug : ''))}>Type the counts</Button>
        )}
      </div>

      {since && (
        <p className="-mt-2 text-body-sm text-ink-muted">Counted from the last count before these dates, {day(since)}: the gain is everything since that day. Type the counts on the same day each week and the weeks compare exactly.</p>
      )}

      {stale.length > 0 && data && (
        <div className="flex items-start gap-2 rounded-btn border border-yellow-ring bg-yellow-subtle px-3 py-2 text-body-md text-yellow-ink">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{stale.length === 1 ? `${accountName(stale[0])} was` : `${stale.length} accounts were`} not counted in the last 10 days{stale.some((a) => a.daysSince == null) ? ' (some never)' : ''}. Their growth is only as fresh as the last count: type today&apos;s followers to bring it up to date.</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-5">
        <StatCard tone="indigo" icon={<Users />} label="Followers now" value={num(t?.followers)} caption={t ? `${t.accounts} account${t.accounts === 1 ? '' : 's'}${t.uncounted ? ` · ${t.uncounted} never counted` : ''}` : ' '} />
        <StatCard tone="emerald" icon={<TrendingUp />} label="Followers gained" value={signed(t?.net)}
          {...(t?.net != null && data?.beforeNet != null ? { delta: t.net - data.beforeNet, deltaLabel: signed(t.net - data.beforeNet) } : {})}
          caption={t ? (t.net == null ? 'Needs two counts to compare' : data?.beforeNet != null ? `${signed(data.beforeNet)} in the period before` : `Across ${t.compared} of ${t.accounts} accounts`) : ' '} />
        <StatCard tone="sky" icon={<Percent />} label="Growth" value={t?.rate == null ? '–' : signedPct(t.rate)} caption={t?.net != null ? `From ${num(t.startFollowers)} followers` : ' '} />
        <StatCard tone="violet" icon={<Eye />} label="Reach" value={num(t?.reach)} caption={t?.views != null ? `${num(t.views)} views` : 'As typed with the counts'} />
        <StatCard tone="rose" icon={<Heart />} label="Engagement rate" value={pct(t?.engagementRate)} caption={t?.engagements != null ? `${num(t.engagements)} engagements` : 'Engagements ÷ reach'} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card title="Followers gained" subtitle={data ? `By ${data.series.bucket}, every account together` : undefined}>
          {chart.some((p) => p.gained !== 0) ? <GroupedBarChart data={chart} xKey="label" series={[{ key: 'gained', label: 'Followers gained' }]} height={240} />
            : <EmptyState compact icon={<TrendingUp />} title="Nothing to draw yet" hint="The chart needs at least two counts of an account, one of them inside this period." />}
        </Card>
        <Card title={many ? 'By project' : 'In short'}>
          {many ? (
            <div className="divide-y divide-line">
              {[...data!.projects].sort((a, b) => (b.total.net ?? -Infinity) - (a.total.net ?? -Infinity)).map((p, i) => (
                <div key={p.id} className="flex items-center gap-3 py-2">
                  <ProjectMark project={p} size={28} index={i} className="rounded-md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body-md font-medium text-ink">{p.name}</p>
                    <p className="text-body-sm tabular-nums text-ink-muted">{num(p.total.followers)} followers · {p.total.accounts} account{p.total.accounts === 1 ? '' : 's'}</p>
                  </div>
                  <div className="text-right">
                    <p className={cn('text-[15px] font-semibold tabular-nums', (p.total.net ?? 0) > 0 ? 'text-success-ink' : (p.total.net ?? 0) < 0 ? 'text-danger-ink' : 'text-ink')}>{signed(p.total.net)}</p>
                    <Delta now={p.total.net} before={p.beforeNet} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <ul className="space-y-2 text-body-md text-ink">
              <li>{t?.net == null ? 'There are not two counts to compare for this period yet.' : t.net > 0 ? <>The accounts gained <b className="font-semibold text-success-ink">{num(t.net)}</b> followers{t.rate != null && <> ({signedPct(t.rate)})</>}.</> : t.net < 0 ? <>The accounts lost <b className="font-semibold text-danger-ink">{num(Math.abs(t.net))}</b> followers.</> : 'The follower count did not move.'}</li>
              {best && <li>Fastest: <b className="font-medium">{accountName(best)}</b> with {signed(best.growth.net)}{best.growth.rate != null && ` (${signedPct(best.growth.rate)})`}.</li>}
              {data?.beforeNet != null && t?.net != null && <li>The period before brought {signed(data.beforeNet)}: {t.net > data.beforeNet ? 'this one is better.' : t.net < data.beforeNet ? 'this one is slower.' : 'the same.'}</li>}
              {t && t.compared < t.accounts && <li className="text-ink-muted">{t.accounts - t.compared} account{t.accounts - t.compared === 1 ? ' has' : 's have'} too few counts to compare.</li>}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Account by account" flush>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-body-md">
            <thead className="border-b border-line bg-slate-50/70 text-[11.5px] font-medium text-ink-muted">
              <tr><th className="px-4 py-2 font-medium">Account</th><th className="px-3 py-2 text-right font-medium">Followers</th><th className="px-3 py-2 text-right font-medium">Gained</th><th className="px-3 py-2 text-right font-medium">Growth</th><th className="px-3 py-2 text-right font-medium">Before</th><th className="px-3 py-2 text-right font-medium">Reach</th><th className="px-3 py-2 text-right font-medium">Eng. rate</th><th className="px-3 py-2 font-medium">Last counted</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody>
              {rows.map((a) => <AccountRow key={a.id} a={a} many={many} onHistory={() => setHistory(a.id)} />)}
              {!data && Array.from({ length: 3 }, (_, i) => <tr key={i}><td colSpan={9} className="px-4 py-2.5"><div className="skeleton h-5 w-full" /></td></tr>)}
            </tbody>
          </table>
        </div>
      </Card>

      {enter != null && data && <CheckIn report={data} slug={enter} onClose={() => setEnter(null)} onSaved={() => { setEnter(null); setTick((n) => n + 1) }} />}
      {history && <AccountHistory id={history} onClose={() => setHistory(null)} onChanged={() => setTick((n) => n + 1)} />}
    </div>
  )
}

function AccountRow({ a, many, onHistory }: { a: AccountGrowth; many: boolean; onHistory: () => void }) {
  const g = a.growth
  return (
    <tr className="border-b border-line last:border-b-0 hover:bg-slate-50">
      <td className="px-4 py-2">
        <div className="flex items-center gap-2.5">
          <NetworkMark platform={a.platform} size={26} />
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{a.handle || networkLabel(a.platform)}{a.status !== 'ACTIVE' && <span className="ml-1.5 text-[11px] font-normal text-ink-faint">paused</span>}</p>
            <p className="truncate text-[11.5px] text-ink-muted">{networkLabel(a.platform)}{many ? ` · ${a.project.name}` : ''}</p>
          </div>
        </div>
      </td>
      <td className="px-3 py-2 text-right tabular-nums text-ink">{num(g.latest?.followers)}</td>
      <td className="px-3 py-2 text-right">
        <span className={cn('font-semibold tabular-nums', (g.net ?? 0) > 0 ? 'text-success-ink' : (g.net ?? 0) < 0 ? 'text-danger-ink' : 'text-ink')}>{signed(g.net)}</span>
        {g.start && g.end && <span className="block text-[11px] tabular-nums text-ink-faint" title={g.sinceFirst ? 'Measured from the first count inside the period: none was typed before it' : undefined}>{num(g.start.followers)} on {day(g.start.date)} → {num(g.end.followers)} on {day(g.end.date)}{g.sinceFirst ? ' *' : ''}</span>}
        {g.net == null && <span className="block text-[11px] text-ink-faint">{g.latest ? 'no count in this period' : 'never counted'}</span>}
      </td>
      <td className="px-3 py-2 text-right tabular-nums text-ink-muted">{g.rate == null ? '–' : signedPct(g.rate)}</td>
      <td className="px-3 py-2 text-right"><span className="tabular-nums text-ink-muted">{signed(a.beforeNet)}</span><Delta now={g.net} before={a.beforeNet} className="ml-1.5" /></td>
      <td className="px-3 py-2 text-right tabular-nums text-ink-muted">{num(g.reach)}</td>
      <td className="px-3 py-2 text-right tabular-nums text-ink-muted">{pct(g.engagementRate)}</td>
      <td className={cn('px-3 py-2 text-[12.5px]', a.stale ? 'text-warning-ink' : 'text-ink-muted')}>{a.daysSince == null ? 'Never' : a.daysSince === 0 ? 'Today' : a.daysSince === 1 ? 'Yesterday' : `${a.daysSince} days ago`}</td>
      <td className="px-3 py-2 text-right"><button type="button" onClick={onHistory} className="inline-flex items-center gap-1 rounded-btn px-1.5 py-1 text-[12px] font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"><History size={13} /> Counts</button></td>
    </tr>
  )
}

// ---------- Typing the counts of a day ----------

type Row = { followers: string; reach: string; views: string; engagements: string; clicks: string }
const blank: Row = { followers: '', reach: '', views: '', engagements: '', clicks: '' }
const digits = (s: string) => s.replace(/[^\d]/g, '')

function CheckIn({ report, slug: given, onClose, onSaved }: { report: GrowthReport; slug: string; onClose: () => void; onSaved: () => void }) {
  const { addToast } = useToast()
  const projects = report.projects.filter((p) => p.canEnter && report.accounts.some((a) => a.project.id === p.id))
  const [slug, setSlug] = useState(given || projects[0]?.slug || '')
  const [date, setDate] = useState(localDay(new Date()))
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const accounts = report.accounts.filter((a) => a.project.slug === slug && a.status !== 'ARCHIVED')
  const set = (id: string, k: keyof Row, v: string) => setRows((r) => ({ ...r, [id]: { ...(r[id] ?? blank), [k]: digits(v) } }))
  const filled = accounts.filter((a) => (rows[a.id]?.followers ?? '') !== '')
  const today = localDay(new Date())

  async function save() {
    setBusy(true)
    setError('')
    const n = (s: string | undefined) => (s && s !== '' ? Number(s) : null)
    const body: StatInput[] = filled.map((a) => ({ accountId: a.id, followers: Number(rows[a.id].followers), reach: n(rows[a.id].reach), views: n(rows[a.id].views), engagements: n(rows[a.id].engagements), clicks: n(rows[a.id].clicks) }))
    try {
      await socialApi.saveStats(slug, date, body)
      addToast({ type: 'success', message: `Saved the counts of ${body.length} account${body.length === 1 ? '' : 's'} for ${day(date)}` })
      onSaved()
    } catch (e) { setError(errMsg(e, 'Could not save the counts')) } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title="Type the counts" size={more ? 'xl' : 'lg'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !filled.length || !date || date > today} onClick={() => void save()}>{busy ? 'Saving…' : filled.length ? `Save ${filled.length} count${filled.length === 1 ? '' : 's'}` : 'Save'}</Button></>}>
      <div className="space-y-3.5">
        <p className="text-body-md text-ink-muted">Open each account, read its follower count, and type it here. Do it on the same day each week and the growth is exact. Typing a day again corrects it.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {projects.length > 1 && (
            <label className="block">
              <span className="mb-1 block text-body-sm font-medium text-ink">Project</span>
              <select value={slug} onChange={(e) => { setSlug(e.target.value); setRows({}) }} className={fieldCls}>{projects.map((p) => <option key={p.id} value={p.slug}>{p.name}</option>)}</select>
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-body-sm font-medium text-ink">Counted on</span>
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={fieldCls} />
          </label>
        </div>
        <div className="overflow-x-auto rounded-btn border border-line">
          <table className="w-full text-left text-body-md">
            <thead className="border-b border-line bg-slate-50/70 text-[11.5px] font-medium text-ink-muted">
              <tr><th className="px-3 py-2 font-medium">Account</th><th className="px-2 py-2 font-medium">Followers</th>{more && <><th className="px-2 py-2 font-medium">Reach</th><th className="px-2 py-2 font-medium">Views</th><th className="px-2 py-2 font-medium">Engagements</th><th className="px-2 py-2 font-medium">Link clicks</th></>}</tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const r = rows[a.id] ?? blank
                const last = a.growth.latest
                const diff = r.followers !== '' && last ? Number(r.followers) - last.followers : null
                return (
                  <tr key={a.id} className="border-b border-line last:border-b-0">
                    <td className="px-3 py-1.5">
                      <div className="flex items-center gap-2"><NetworkMark platform={a.platform} size={22} /><div className="min-w-0"><p className="truncate font-medium text-ink">{a.handle || networkLabel(a.platform)}</p><p className="text-[11px] tabular-nums text-ink-faint">{last ? `${num(last.followers)} on ${day(last.date)}` : 'not counted yet'}</p></div></div>
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-2">
                        <input inputMode="numeric" value={r.followers} onChange={(e) => set(a.id, 'followers', e.target.value)} placeholder={last ? String(last.followers) : '0'} aria-label={`Followers of ${accountName(a)}`} className={cn(fieldBare, 'h-8 w-28 tabular-nums px-3 text-body-md')} />
                        {diff != null && <span className={cn('text-[12px] font-medium tabular-nums', diff > 0 ? 'text-success-ink' : diff < 0 ? 'text-danger-ink' : 'text-ink-faint')}>{signed(diff)}</span>}
                      </div>
                    </td>
                    {more && (['reach', 'views', 'engagements', 'clicks'] as const).map((k) => (
                      <td key={k} className="px-2 py-1.5"><input inputMode="numeric" value={r[k]} onChange={(e) => set(a.id, k, e.target.value)} aria-label={`${k} of ${accountName(a)}`} className={cn(fieldBare, 'h-8 w-24 tabular-nums px-3 text-body-md')} /></td>
                    ))}
                  </tr>
                )
              })}
              {!accounts.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-body-sm text-ink-muted">This project has no account yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <button type="button" onClick={() => setMore(!more)} className="text-body-sm font-medium text-primary-ink hover:underline">{more ? 'Only followers' : 'Also type reach, views, engagements and clicks (since the last count)'}</button>
        {error && <p className="text-body-sm text-danger-ink" role="alert">{error}</p>}
      </div>
    </Modal>
  )
}

// ---------- Every count of one account ----------

function AccountHistory({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { addToast } = useToast()
  const [data, setData] = useState<AccountStats | null>(null)
  const load = () => socialApi.accountStats(id).then(setData).catch((e) => addToast({ type: 'error', message: errMsg(e) }))
  useEffect(() => { void load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal open onClose={onClose} title={data ? <span className="flex items-center gap-2"><NetworkMark platform={data.account.platform} size={22} />{accountName(data.account)} <span className="font-normal text-ink-muted">· {data.account.project.name}</span></span> : 'Counts'} size="lg">
      {!data ? <div className="space-y-2"><div className="skeleton h-6 w-full" /><div className="skeleton h-6 w-full" /><div className="skeleton h-6 w-2/3" /></div>
        : !data.rows.length ? <EmptyState compact icon={<History />} title="No counts yet" hint="Use “Type the counts” to add the first one." />
        : (
          <table className="w-full text-left text-body-md">
            <thead className="border-b border-line text-[11.5px] font-medium text-ink-muted"><tr><th className="py-1.5 font-medium">Day</th><th className="py-1.5 text-right font-medium">Followers</th><th className="py-1.5 text-right font-medium">Change</th><th className="py-1.5 text-right font-medium">Reach</th><th className="py-1.5 text-right font-medium">Engagements</th><th className="py-1.5 pl-3 font-medium">Typed by</th><th /></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-b-0">
                  <td className="py-1.5 text-ink">{dayLong(r.date)}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink">{num(r.followers)}</td>
                  <td className={cn('py-1.5 text-right tabular-nums', (r.gained ?? 0) > 0 ? 'text-success-ink' : (r.gained ?? 0) < 0 ? 'text-danger-ink' : 'text-ink-faint')}>{r.gained == null ? 'first' : signed(r.gained)}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink-muted">{num(r.reach)}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink-muted">{num(r.engagements)}</td>
                  <td className="truncate py-1.5 pl-3 text-body-sm text-ink-muted">{r.enteredBy.name}</td>
                  <td className="py-1.5 text-right">{r.canRemove && <button type="button" onClick={async () => { if (!window.confirm(`Take out the count of ${dayLong(r.date)}?`)) return; try { await socialApi.removeStat(r.id); await load(); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }} className="text-[12px] text-ink-faint hover:text-danger-ink">Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </Modal>
  )
}
