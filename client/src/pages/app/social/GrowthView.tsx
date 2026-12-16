import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, BarChart3, Clock, Download, ExternalLink, Eye, FileText, Heart, History, LayoutDashboard, Network, PencilLine, Percent, Send, TrendingUp, Trophy, Users } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { StatCard } from '../../../components/StatCard'
import { GroupedBarChart } from '../../../components/charts/GroupedBarChart'
import { TrendLineChart } from '../../../components/charts/TrendLineChart'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls, fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { analyticsCsvHref, socialApi, type AccountLine, type AccountStats, type Analytics, type AnalyticsQuery, type PostLine, type ProjectRef, type StatInput, type Sum } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { Chip, Delta, NetworkMark, ProjectMark, Tabs, accountName, day, dayLong, fieldBare, linkBtn, localDay, networkLabel, num, pct, signed, signedPct, usePeriodFrom30, when } from './socialUi'

/**
 * How the social accounts did in the period picked at the top of the page: everything together,
 * network by network, account by account and post by post, against the period before. A connected
 * account is read by Metriq (followers, and every post with its numbers); the others get their
 * counts typed ("Type the counts") and their posts' numbers typed on the post. Every figure says
 * where it comes from, and a number nobody has is shown as unknown, never as zero.
 */

type Tab = 'overview' | 'networks' | 'accounts' | 'posts'
type Metric = 'audience' | 'gained' | 'posts' | 'reach' | 'views' | 'interactions'
const METRIC_LABEL: Record<Metric, string> = { audience: 'Combined audience', gained: 'Followers gained', posts: 'Posts', reach: 'Reach', views: 'Views', interactions: 'Interactions' }
const KIND_LABEL: Record<string, string> = { POST: 'Post', PHOTO: 'Photo', IMAGE: 'Photo', CAROUSEL: 'Carousel', VIDEO: 'Video', REEL: 'Reel', STORY: 'Story', SHORT: 'Short', LINK: 'Link', TEXT: 'Post', DOCUMENT: 'Document' }
const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const th = 'px-3 py-2 text-right font-medium'
const td = 'px-3 py-2 text-right tabular-nums text-ink-muted'
const gainCls = (v: number | null | undefined) => ((v ?? 0) > 0 ? 'text-success-ink' : (v ?? 0) < 0 ? 'text-danger-ink' : 'text-ink')
const rateTitle = (s: Sum) => (s.rateOf === 'views' ? 'Interactions ÷ views (the network gives no reach)' : 'Interactions (likes, comments, shares, saves) ÷ reach')

interface AccountChoice { id: string; platform: string; handle: string | null; project: string; projectId: string }

/**
 * A short name for each account that tells it from the others on screen. The network is drawn beside it, so the name
 * is the account's handle; an account without one goes by its project, or by its network when only one project is on
 * screen. Two that still read the same on one network get the project added, and after that a number.
 */
export function tellApart(accounts: AccountChoice[]): Map<string, string> {
  const several = new Set(accounts.map((a) => a.projectId)).size > 1
  // Without a handle: the network's name, and with several projects on screen also the project's ("Alpha Brand · Instagram").
  const base = (a: AccountChoice) => a.handle || (several ? `${a.project} · ${networkLabel(a.platform)}` : networkLabel(a.platform))
  const count = new Map<string, number>()
  for (const a of accounts) { const k = `${a.platform}|${base(a).toLowerCase()}`; count.set(k, (count.get(k) ?? 0) + 1) }
  const seen = new Map<string, number>()
  return new Map(accounts.map((a) => {
    const twice = (count.get(`${a.platform}|${base(a).toLowerCase()}`) ?? 0) > 1
    const name = twice && several && a.handle ? `${a.handle} · ${a.project}` : base(a)
    const k = `${a.platform}|${name.toLowerCase()}`
    const nth = (seen.get(k) ?? 0) + 1
    seen.set(k, nth)
    return [a.id, nth > 1 ? `${name} (${nth})` : name]
  }))
}

export function GrowthView({ slug, refresh = 0 }: { slug?: string | null; refresh?: number }) {
  const { addToast } = useToast()
  const { from, to, label } = usePeriodFrom30()
  const [data, setData] = useState<Analytics | null>(null)
  const [choices, setChoices] = useState<{ networks: { platform: string; label: string }[]; accounts: AccountChoice[] }>({ networks: [], accounts: [] })
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const [tab, setTab] = useState<Tab>('overview')
  const [network, setNetwork] = useState('')
  const [account, setAccount] = useState('')
  const [metric, setMetric] = useState<Metric>('audience')
  const [enter, setEnter] = useState<string | null>(null)
  const [history, setHistory] = useState<string | null>(null)
  const query: AnalyticsQuery = useMemo(() => ({ from, to, project: slug ?? null, network: network || null, account: account || null }), [from, to, slug, network, account])
  // Typing counts is for every account of the project, also the ones a filter on this screen hides.
  const [whole, setWhole] = useState<Analytics | null>(null)
  const entering = enter != null
  const filtered = !!network || !!account
  useEffect(() => {
    if (!entering || !filtered) { setWhole(null); return }
    let on = true
    socialApi.analytics({ from, to, project: slug ?? null })
      .then((r) => { if (on) setWhole(r) })
      .catch((e) => { if (on) { addToast({ type: 'error', message: errMsg(e, 'Could not load the accounts') }); setEnter(null) } })
    return () => { on = false }
  }, [entering]) // eslint-disable-line react-hooks/exhaustive-deps
  const forEntry = filtered ? whole : data

  useEffect(() => {
    let on = true
    setLoading(true)
    socialApi.analytics(query)
      .then((r) => {
        if (!on) return
        setData(r)
        // What can be picked comes from the whole picture, not from what a filter left.
        if (!query.network && !query.account) setChoices({ networks: r.networks.map((n) => ({ platform: n.platform, label: n.label })), accounts: r.accounts.map((a) => ({ id: a.id, platform: a.platform, handle: a.handle, project: a.project.name, projectId: a.project.id })) })
      })
      .catch((e) => { if (on) addToast({ type: 'error', message: errMsg(e, 'Could not load the numbers') }) })
      .finally(() => { if (on) setLoading(false) })
    return () => { on = false }
  }, [query, tick, refresh]) // eslint-disable-line react-hooks/exhaustive-deps

  const f = data?.followers
  const p = data?.posts
  const many = !slug && (data?.projects.length ?? 0) > 1
  const typed = (data?.accounts ?? []).filter((a) => !a.connected)
  const canEnterOne = data?.projects.find((pr) => pr.canEnter && typed.some((a) => a.project.id === pr.id && a.status !== 'ARCHIVED'))
  const stale = typed.filter((a) => a.stale && a.status === 'ACTIVE')
  const unread = (data?.accounts ?? []).filter((a) => a.connected && a.syncError)
  const chart = useMemo(() => {
    const points = data?.series.points ?? []
    if (metric !== 'audience') return points.map((pt) => ({ label: pt.label, value: pt[metric] }))
    // Everyone following, account by account added up: the count at the end of the period, walked back by what each step gained.
    let after = 0
    const out: { label: string; value: number }[] = []
    for (let i = points.length - 1; i >= 0; i--) { out.unshift({ label: points[i].label, value: Math.max(0, (data?.followers.followers ?? 0) - after) }); after += points[i].gained }
    return out
  }, [data, metric])
  const best = useMemo(() => (data?.accounts ?? []).filter((a) => (a.growth.net ?? 0) > 0).sort((a, b) => (b.growth.net ?? 0) - (a.growth.net ?? 0))[0] ?? null, [data])
  const rows = useMemo(() => [...(data?.accounts ?? [])].sort((a, b) => (b.growth.net ?? -Infinity) - (a.growth.net ?? -Infinity) || (b.growth.latest?.followers ?? 0) - (a.growth.latest?.followers ?? 0)), [data])
  // The count growth starts from can be days older than the period ("today" against a count of last week):
  // the gain is then everything since that count, and the screen says so.
  const since = useMemo(() => {
    if (!data) return null
    const starts = data.accounts.filter((a) => a.growth.net != null && !a.growth.sinceFirst && a.growth.start).map((a) => a.growth.start!.date).sort()
    return starts.length && starts[0] < data.before.to ? starts[0] : null
  }, [data])
  const accountChoices = choices.accounts.filter((a) => !network || a.platform === network)
  const names = useMemo(() => tellApart(choices.accounts), [choices.accounts])

  if (data && !data.accounts.length && !network && !account) {
    return <Card><EmptyState guide icon={<TrendingUp />} title="No accounts to follow yet" hint={slug ? 'Add this project\'s Instagram, Facebook, LinkedIn, YouTube or other accounts in Settings and connect them. Metriq then reads their followers and posts, and they show here.' : 'Open a project and add its accounts in Settings. Connect them and Metriq reads their followers and posts; they show here.'} /></Card>
  }

  return (
    <div className={cn('space-y-4', loading && data && 'opacity-70 transition-opacity')}>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs label="What to look at" value={tab} onChange={setTab} options={[
          { value: 'overview', label: 'Overview', icon: <LayoutDashboard size={14} /> },
          { value: 'networks', label: 'By network', icon: <Network size={14} /> },
          { value: 'accounts', label: 'Accounts', icon: <Users size={14} /> },
          { value: 'posts', label: 'Posts', icon: <Send size={14} />, count: data?.posts.posts },
        ]} />
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {choices.networks.length > 1 && (
            <select value={network} onChange={(e) => { setNetwork(e.target.value); setAccount('') }} aria-label="Network" className={cn(fieldBare, 'h-8 w-auto px-3 text-[12.5px]')}>
              <option value="">Every network</option>{choices.networks.map((n) => <option key={n.platform} value={n.platform}>{n.label}</option>)}
            </select>
          )}
          {accountChoices.length > 1 && (
            <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account" className={cn(fieldBare, 'h-8 w-auto max-w-[220px] px-3 text-[12.5px]')}>
              <option value="">Every account</option>{accountChoices.map((a) => <option key={a.id} value={a.id}>{(names.get(a.id) ?? '').includes(networkLabel(a.platform)) ? names.get(a.id) : `${networkLabel(a.platform)} · ${names.get(a.id)}`}</option>)}
            </select>
          )}
          {canEnterOne && <Button size="sm" variant="secondary" leadingIcon={<PencilLine size={14} />} onClick={() => setEnter(slug ?? (data!.projects.filter((pr) => pr.canEnter).length === 1 ? canEnterOne.slug : ''))}>Type the counts</Button>}
        </span>
      </div>

      <p className="text-body-md text-ink-muted">
        <b className="font-medium text-ink">{label}</b>{data && <> · {day(data.period.from)} to {day(data.period.to)}, against {day(data.before.from)} to {day(data.before.to)}</>}
        {data?.readAt && <> · read by Metriq {fmtAgo(data.readAt)}</>}
      </p>

      {since && tab !== 'posts' && (
        <p className="-mt-2 text-body-sm text-ink-muted">Counted from the last count before these dates, {day(since)}: the gain is everything since that day.</p>
      )}
      {unread.length > 0 && (
        <div className="flex items-start gap-2 rounded-btn border border-red-ring bg-red-subtle px-3 py-2 text-body-md text-red-ink">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{unread.length === 1 ? `${accountName(unread[0])} could not be read` : `${unread.length} connected accounts could not be read`}: {unread[0].syncError}. Its numbers are as old as the last read; open the project&apos;s Settings to sign in again.</span>
        </div>
      )}
      {stale.length > 0 && (
        <div className="flex items-start gap-2 rounded-btn border border-yellow-ring bg-yellow-subtle px-3 py-2 text-body-md text-yellow-ink">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{stale.length === 1 ? `${accountName(stale[0])} is` : `${stale.length} accounts are`} not connected and {stale.length === 1 ? 'was' : 'were'} not counted in the last 10 days{stale.some((a) => a.daysSince == null) ? ' (some never)' : ''}. Connect {stale.length === 1 ? 'it' : 'them'} in the project&apos;s Settings, or type today&apos;s followers.</span>
        </div>
      )}

      {tab === 'overview' && (
        <>
          {choices.accounts.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show one account">
              <button type="button" aria-pressed={!account} onClick={() => setAccount('')} className={cn('inline-flex h-8 items-center rounded-full border px-3 text-[12.5px] font-medium', !account ? 'border-primary bg-primary/10 text-primary-ink' : 'border-line bg-card text-ink-muted hover:text-ink')}>All accounts</button>
              {accountChoices.map((a) => (
                <button key={a.id} type="button" aria-pressed={account === a.id} onClick={() => setAccount(account === a.id ? '' : a.id)} title={`${accountName(a)} · ${a.project}`}
                  className={cn('inline-flex h-8 max-w-[200px] items-center gap-1.5 rounded-full border py-0 pl-1 pr-3 text-[12.5px] font-medium', account === a.id ? 'border-primary bg-primary/10 text-primary-ink' : 'border-line bg-card text-ink-muted hover:text-ink')}>
                  <NetworkMark platform={a.platform} size={22} className="rounded-full" /><span className="truncate">{names.get(a.id)}</span>
                </button>
              ))}
            </div>
          )}
          <h2 className="text-body-lg font-semibold text-ink">Summary</h2>
          <div className="-mt-2 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <StatCard tone="indigo" icon={<Users />} label="Total followers" value={num(f?.followers)} caption={f ? `${f.accounts} account${f.accounts === 1 ? '' : 's'}${f.uncounted ? ` · ${f.uncounted} never counted` : ''}` : ' '} />
            <StatCard tone="emerald" icon={<TrendingUp />} label="Follower growth" value={signed(f?.net)}
              {...(f?.net != null && data?.followersBefore != null ? { delta: f.net - data.followersBefore, deltaLabel: signed(f.net - data.followersBefore) } : {})}
              caption={f ? (f.net == null ? 'Needs two counts to compare' : `${f.rate == null ? '' : `${signedPct(f.rate)} · `}${data?.followersBefore != null ? `${signed(data.followersBefore)} in the period before` : `from ${num(f.startFollowers)} followers`}`) : ' '} />
            <StatCard tone="amber" icon={<Send />} label="Posts published" value={num(p?.posts)}
              {...(p && data ? { delta: p.posts - data.postsBefore.posts, deltaLabel: signed(p.posts - data.postsBefore.posts) } : {})}
              caption={data ? `${num(data.postsBefore.posts)} in the period before` : ' '} />
            <StatCard tone="sky" icon={<Trophy />} label="Top account" valueClassName="text-body-lg font-semibold"
              value={best ? <span className="flex min-w-0 items-center gap-1.5"><NetworkMark platform={best.platform} size={22} className="rounded-full" /><span className="truncate">{accountName(best)}</span></span> : '–'}
              caption={best ? `${signed(best.growth.net)} followers${best.growth.rate != null ? ` · ${signedPct(best.growth.rate)}` : ''}` : data ? 'No account gained followers in this period' : ' '} />
            <StatCard tone="rose" icon={<AlertTriangle />} label="Needs attention" value={data ? stale.length + unread.length : '–'}
              caption={!data ? ' ' : stale.length + unread.length === 0 ? 'Every account is counted and read' : <button type="button" onClick={() => setTab('accounts')} className="font-medium text-primary-ink hover:underline">{[unread.length ? `${unread.length} could not be read` : '', stale.length ? `${stale.length} not counted in 10 days` : ''].filter(Boolean).join(' · ')}</button>} />
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard tone="violet" icon={<Eye />} label="Reach" value={num(p?.reach)}
              {...(p?.reach != null && data?.postsBefore.reach != null ? { delta: p.reach - data.postsBefore.reach, deltaLabel: signed(p.reach - data.postsBefore.reach) } : {})}
              caption={data?.postsBefore.reach != null ? `${num(data.postsBefore.reach)} in the period before` : 'Of the posts in this period'} />
            <StatCard tone="sky" icon={<BarChart3 />} label="Views" value={num(p?.views)} caption={data?.postsBefore.views != null ? `${num(data.postsBefore.views)} in the period before` : 'Of the posts in this period'} />
            <StatCard tone="rose" icon={<Heart />} label="Interactions" value={num(p?.interactions)}
              {...(p?.interactions != null && data?.postsBefore.interactions != null ? { delta: p.interactions - data.postsBefore.interactions, deltaLabel: signed(p.interactions - data.postsBefore.interactions) } : {})}
              caption="Likes, comments, shares and saves" />
            <StatCard tone="emerald" icon={<Percent />} label="Engagement rate" value={pct(p?.rate)} caption={p ? (p.rate == null ? 'Needs posts with reach or views' : p.rateOf === 'views' ? 'Interactions ÷ views' : 'Interactions ÷ reach') : ' '} />
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Card title={METRIC_LABEL[metric]} subtitle={data ? `By ${data.series.bucket}` : undefined}
              action={<select value={metric} onChange={(e) => setMetric(e.target.value as Metric)} aria-label="What the chart shows" className={cn(fieldBare, 'h-8 w-auto px-3 text-[12.5px]')}>{(Object.keys(METRIC_LABEL) as Metric[]).map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}</select>}>
              {!chart.some((pt) => pt.value !== 0) ? <EmptyState compact icon={<TrendingUp />} title="Nothing to draw yet" hint={metric === 'audience' ? 'The chart shows the followers of all accounts together, once an account has a count.' : metric === 'gained' ? 'The chart needs at least two counts of an account, one of them inside this period.' : 'No post went out in this period, or its numbers are not known yet.'} />
                : metric === 'audience' ? <TrendLineChart data={chart} height={250} />
                : <GroupedBarChart data={chart} xKey="label" series={[{ key: 'value', label: METRIC_LABEL[metric] }]} height={250} />}
            </Card>
            <Card title="By network" action={data && data.networks.length > 0 ? <button type="button" onClick={() => setTab('networks')} className="text-body-sm font-medium text-primary-ink hover:underline">All numbers</button> : undefined}>
              <div className="divide-y divide-line">
                {(data?.networks ?? []).map((n) => (
                  <button key={n.platform} type="button" onClick={() => { setNetwork(network === n.platform ? '' : n.platform); setAccount('') }} title={network === n.platform ? 'Show every network again' : `Show only ${n.label}`}
                    className="flex w-full items-center gap-3 py-2 text-left hover:bg-slate-50">
                    <NetworkMark platform={n.platform} size={28} live={n.connected > 0} liveLabel="connected" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-md font-medium text-ink">{n.label}</span>
                      <span className="block truncate text-body-sm tabular-nums text-ink-muted">{num(n.followers.followers)} followers · {n.posts.posts} post{n.posts.posts === 1 ? '' : 's'}{n.posts.reach != null ? ` · reach ${num(n.posts.reach)}` : n.posts.views != null ? ` · ${num(n.posts.views)} views` : ''}</span>
                    </span>
                    <span className="text-right">
                      <span className={cn('block text-[15px] font-semibold tabular-nums', gainCls(n.followers.net))}>{signed(n.followers.net)}</span>
                      <Delta now={n.followers.net} before={n.beforeNet} />
                    </span>
                  </button>
                ))}
                {data && !data.networks.length && <p className="py-3 text-body-sm text-ink-muted">No account fits what is picked.</p>}
              </div>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Card title="Posts that did best" subtitle="By interactions" action={data && data.list.length > 0 ? <button type="button" onClick={() => setTab('posts')} className="text-body-sm font-medium text-primary-ink hover:underline">Every post</button> : undefined} flush>
              {data && data.top.length > 0 ? <PostTable posts={data.top} many={many} compact /> : <EmptyState compact icon={<Send />} title="No post with numbers yet" hint="When a post goes out on a connected account, Metriq reads its reach, views, likes, comments and shares. For the other accounts, type them on the post." />}
            </Card>
            <div className="space-y-4">
              {data && data.bestTimes.length > 0 && (
                <Card title="When the posts do best" subtitle="The last 90 days, by interactions">
                  <ul className="space-y-2">
                    {data.bestTimes.map((b) => (
                      <li key={`${b.weekday}-${b.hour}`} className="flex items-center gap-2.5 text-body-md text-ink">
                        <Clock size={15} className="shrink-0 text-ink-faint" />
                        <span className="flex-1"><b className="font-medium">{WEEKDAY[b.weekday - 1]}</b> around {String(b.hour).padStart(2, '0')}:00</span>
                        <span className="tabular-nums text-ink-muted">{num(b.interactions)} on average · {b.posts} posts</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              {many && (
                <Card title="By project">
                  <div className="divide-y divide-line">
                    {[...data!.projects].sort((a, b) => (b.followers.net ?? -Infinity) - (a.followers.net ?? -Infinity)).map((pr, i) => (
                      <Link key={pr.id} to={`/app/social/p/${pr.slug}?view=growth`} className="flex items-center gap-3 py-2 hover:bg-slate-50">
                        <ProjectMark project={pr} size={28} index={i} className="rounded-md" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-body-md font-medium text-ink">{pr.name}</span>
                          <span className="block text-body-sm tabular-nums text-ink-muted">{num(pr.followers.followers)} followers · {pr.posts.posts} post{pr.posts.posts === 1 ? '' : 's'}{pr.posts.reach != null ? ` · reach ${num(pr.posts.reach)}` : ''}</span>
                        </span>
                        <span className="text-right">
                          <span className={cn('block text-[15px] font-semibold tabular-nums', gainCls(pr.followers.net))}>{signed(pr.followers.net)}</span>
                          <Delta now={pr.followers.net} before={pr.beforeNet} />
                        </span>
                      </Link>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          </div>
        </>
      )}

      {tab === 'networks' && (
        <Card title="Network by network" action={<CsvLink href={analyticsCsvHref(query, 'networks')} />} flush>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-body-md">
              <thead className="border-b border-line bg-slate-50/70 text-[11.5px] text-ink-muted">
                <tr><th className="px-4 py-2 font-medium">Network</th><th className={th}>Followers</th><th className={th}>Gained</th><th className={th}>Growth</th><th className={th}>Before</th><th className={th}>Posts</th><th className={th}>Reach</th><th className={th}>Views</th><th className={th}>Likes</th><th className={th}>Comments</th><th className={th}>Shares</th><th className={th}>Saves</th><th className={th}>Clicks</th><th className={th}>Eng. rate</th></tr>
              </thead>
              <tbody>
                {(data?.networks ?? []).map((n) => (
                  <tr key={n.platform} className="border-b border-line last:border-b-0 hover:bg-slate-50">
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2.5"><NetworkMark platform={n.platform} size={26} live={n.connected > 0} liveLabel="connected" />
                        <div className="min-w-0"><p className="truncate font-medium text-ink">{n.label}</p><p className="text-[11.5px] text-ink-muted">{n.accounts} account{n.accounts === 1 ? '' : 's'} · {n.connected ? `${n.connected} connected` : 'typed'}</p></div></div>
                    </td>
                    <td className={cn(td, 'text-ink')}>{num(n.followers.followers)}</td>
                    <td className="px-3 py-2 text-right"><span className={cn('font-semibold tabular-nums', gainCls(n.followers.net))}>{signed(n.followers.net)}</span></td>
                    <td className={td}>{n.followers.rate == null ? '–' : signedPct(n.followers.rate)}</td>
                    <td className="px-3 py-2 text-right"><span className="tabular-nums text-ink-muted">{signed(n.beforeNet)}</span><Delta now={n.followers.net} before={n.beforeNet} className="ml-1.5" /></td>
                    <td className={td} title={`${n.postsBefore.posts} in the period before`}>{num(n.posts.posts)}</td>
                    <td className={td} title={n.postsBefore.reach != null ? `${num(n.postsBefore.reach)} in the period before` : undefined}>{num(n.posts.reach)}</td>
                    <td className={td}>{num(n.posts.views)}</td><td className={td}>{num(n.posts.likes)}</td><td className={td}>{num(n.posts.comments)}</td><td className={td}>{num(n.posts.shares)}</td><td className={td}>{num(n.posts.saves)}</td><td className={td}>{num(n.posts.clicks)}</td>
                    <td className={td} title={rateTitle(n.posts)}>{pct(n.posts.rate)}</td>
                  </tr>
                ))}
                {data && data.networks.length > 1 && (
                  <tr className="bg-slate-50/70 font-medium">
                    <td className="px-4 py-2 text-ink">All together</td>
                    <td className={cn(td, 'text-ink')}>{num(f?.followers)}</td>
                    <td className="px-3 py-2 text-right"><span className={cn('font-semibold tabular-nums', gainCls(f?.net))}>{signed(f?.net)}</span></td>
                    <td className={td}>{f?.rate == null ? '–' : signedPct(f.rate)}</td>
                    <td className={td}>{signed(data.followersBefore)}</td>
                    <td className={td}>{num(p?.posts)}</td><td className={td}>{num(p?.reach)}</td><td className={td}>{num(p?.views)}</td><td className={td}>{num(p?.likes)}</td><td className={td}>{num(p?.comments)}</td><td className={td}>{num(p?.shares)}</td><td className={td}>{num(p?.saves)}</td><td className={td}>{num(p?.clicks)}</td>
                    <td className={td} title={p ? rateTitle(p) : undefined}>{pct(p?.rate)}</td>
                  </tr>
                )}
                {!data && Array.from({ length: 3 }, (_, i) => <tr key={i}><td colSpan={14} className="px-4 py-2.5"><div className="skeleton h-5 w-full" /></td></tr>)}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-4 py-2 text-body-sm text-ink-muted">A dash is a number the network does not give, or that nobody typed. It is not zero.</p>
        </Card>
      )}

      {tab === 'accounts' && (
        <Card title="Account by account" action={<CsvLink href={analyticsCsvHref(query, 'accounts')} />} flush>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-body-md">
              <thead className="border-b border-line bg-slate-50/70 text-[11.5px] text-ink-muted">
                <tr><th className="px-4 py-2 font-medium">Account</th><th className={th}>Followers</th><th className={th}>Gained</th><th className={th}>Growth</th><th className={th}>Before</th><th className={th}>Posts</th><th className={th}>Reach</th><th className={th}>Views</th><th className={th}>Interactions</th><th className={th}>Eng. rate</th><th className="px-3 py-2 font-medium">Numbers from</th><th className="px-3 py-2" /></tr>
              </thead>
              <tbody>
                {rows.map((a) => <AccountRow key={a.id} a={a} many={many} onHistory={() => setHistory(a.id)} />)}
                {!data && Array.from({ length: 3 }, (_, i) => <tr key={i}><td colSpan={12} className="px-4 py-2.5"><div className="skeleton h-5 w-full" /></td></tr>)}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'posts' && (
        <Card title="Post by post" subtitle={data ? `${data.posts.posts} post${data.posts.posts === 1 ? '' : 's'} went out${data.list.length < data.listTotal ? ` (the newest ${data.list.length} shown; the CSV has them all)` : ''}` : undefined} action={<CsvLink href={analyticsCsvHref(query, 'posts')} />} flush>
          {data && !data.list.length ? <EmptyState compact icon={<Send />} title="No post went out in this period" hint="Posts show here once they are published: read from the network for a connected account, or marked published in Metriq for the others." />
            : <PostTable posts={data?.list ?? []} many={many} sortable />}
        </Card>
      )}

      {enter != null && forEntry && <CheckIn projects={forEntry.projects} accounts={forEntry.accounts} slug={enter} onClose={() => setEnter(null)} onSaved={() => { setEnter(null); setTick((n) => n + 1) }} />}
      {history && <AccountHistory id={history} onClose={() => setHistory(null)} onChanged={() => setTick((n) => n + 1)} />}
    </div>
  )
}

const CsvLink = ({ href }: { href: string }) => <a href={href} className={linkBtn}><Download size={13} /> CSV</a>

function AccountRow({ a, many, onHistory }: { a: AccountLine; many: boolean; onHistory: () => void }) {
  const g = a.growth
  return (
    <tr className="border-b border-line last:border-b-0 hover:bg-slate-50">
      <td className="px-4 py-2">
        <div className="flex items-center gap-2.5">
          <NetworkMark platform={a.platform} size={26} live={a.connected && !a.syncError} liveLabel="connected" />
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{a.handle || networkLabel(a.platform)}{a.status !== 'ACTIVE' && <span className="ml-1.5 text-[11px] font-normal text-ink-faint">paused</span>}</p>
            <p className="truncate text-[11.5px] text-ink-muted">{networkLabel(a.platform)}{many ? ` · ${a.project.name}` : ''}</p>
          </div>
        </div>
      </td>
      <td className={cn(td, 'text-ink')}>{num(g.latest?.followers)}</td>
      <td className="px-3 py-2 text-right">
        <span className={cn('font-semibold tabular-nums', gainCls(g.net))}>{signed(g.net)}</span>
        {g.start && g.end && <span className="block text-[11px] tabular-nums text-ink-faint" title={g.sinceFirst ? 'Measured from the first count inside the period: there was none before it' : undefined}>{num(g.start.followers)} on {day(g.start.date)} → {num(g.end.followers)} on {day(g.end.date)}{g.sinceFirst ? ' *' : ''}</span>}
        {g.net == null && <span className="block text-[11px] text-ink-faint">{g.latest ? 'no count in this period' : 'never counted'}</span>}
      </td>
      <td className={td}>{g.rate == null ? '–' : signedPct(g.rate)}</td>
      <td className="px-3 py-2 text-right"><span className="tabular-nums text-ink-muted">{signed(a.beforeNet)}</span><Delta now={g.net} before={a.beforeNet} className="ml-1.5" /></td>
      <td className={td}>{num(a.posts.posts)}</td>
      <td className={td}>{num(a.posts.reach)}</td>
      <td className={td}>{num(a.posts.views)}</td>
      <td className={td}>{num(a.posts.interactions)}</td>
      <td className={td} title={rateTitle(a.posts)}>{pct(a.posts.rate)}</td>
      <td className="px-3 py-2 text-[12.5px]">
        {a.connected
          ? <span className={a.syncError ? 'text-danger-ink' : 'text-ink-muted'} title={a.syncError ?? undefined}>{a.syncError ? 'Could not be read' : a.syncedAt ? `Metriq, ${fmtAgo(a.syncedAt)}` : 'Metriq, not read yet'}</span>
          : <span className={a.stale ? 'text-warning-ink' : 'text-ink-muted'}>Typed{a.daysSince == null ? ', never' : a.daysSince === 0 ? ' today' : a.daysSince === 1 ? ' yesterday' : `, ${a.daysSince} days ago`}</span>}
      </td>
      <td className="px-3 py-2 text-right"><button type="button" onClick={onHistory} className="inline-flex items-center gap-1 rounded-btn px-1.5 py-1 text-[12px] font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"><History size={13} /> Counts</button></td>
    </tr>
  )
}

// ---------- The posts that went out ----------

type SortKey = 'postedAt' | 'reach' | 'views' | 'likes' | 'comments' | 'shares' | 'saves' | 'clicks' | 'interactions' | 'rate'
const SORTS: { key: SortKey; label: string }[] = [{ key: 'postedAt', label: 'Newest first' }, { key: 'interactions', label: 'Most interactions' }, { key: 'reach', label: 'Most reach' }, { key: 'views', label: 'Most views' }, { key: 'likes', label: 'Most likes' }, { key: 'comments', label: 'Most comments' }, { key: 'shares', label: 'Most shares' }, { key: 'saves', label: 'Most saves' }, { key: 'clicks', label: 'Most clicks' }, { key: 'rate', label: 'Best engagement rate' }]

function PostTable({ posts, many, compact, sortable }: { posts: PostLine[]; many: boolean; compact?: boolean; sortable?: boolean }) {
  const [sort, setSort] = useState<SortKey>('postedAt')
  const [kind, setKind] = useState('')
  const kinds = useMemo(() => [...new Set(posts.map((p) => p.kind))], [posts])
  const shown = useMemo(() => {
    const list = kind ? posts.filter((p) => p.kind === kind) : posts
    if (!sortable || sort === 'postedAt') return list
    return [...list].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1))
  }, [posts, sort, kind, sortable])
  return (
    <>
      {sortable && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Order" className={cn(fieldBare, 'h-8 w-auto px-3 text-[12.5px]')}>{SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
          {kinds.length > 1 && <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind of post" className={cn(fieldBare, 'h-8 w-auto px-3 text-[12.5px]')}><option value="">Every kind</option>{kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}</select>}
          <span className="ml-auto text-body-sm text-ink-muted">A dash is a number the network does not give, or nobody typed.</span>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className={cn('w-full text-left text-body-md', compact ? 'min-w-[560px]' : 'min-w-[1080px]')}>
          <thead className="border-b border-line bg-slate-50/70 text-[11.5px] text-ink-muted">
            <tr><th className="px-4 py-2 font-medium">Post</th><th className={th}>Reach</th><th className={th}>Views</th>{!compact && <><th className={th}>Likes</th><th className={th}>Comments</th><th className={th}>Shares</th><th className={th}>Saves</th><th className={th}>Clicks</th></>}<th className={th}>Interactions</th><th className={th}>Eng. rate</th>{!compact && <th className="px-3 py-2 font-medium">Numbers</th>}</tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const words = (p.title || p.text || '').replace(/\s+/g, ' ').trim()
              return (
                <tr key={p.key} className="border-b border-line last:border-b-0 hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2.5">
                      {p.thumbUrl
                        ? <img src={p.thumbUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} className="h-10 w-10 shrink-0 rounded-md border border-line bg-slate-100 object-cover" />
                        : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-line bg-slate-50 text-ink-faint"><FileText size={16} /></span>}
                      <div className="min-w-0">
                        <p className="max-w-[420px] truncate font-medium text-ink" title={words}>{words || <span className="font-normal text-ink-faint">No words</span>}</p>
                        <p className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-ink-muted">
                          <NetworkMark platform={p.platform} size={14} />{p.handle || networkLabel(p.platform)}{many && <span>· {p.project.name}</span>}<span>· {KIND_LABEL[p.kind] ?? p.kind}</span><span>· {when(p.postedAt)}</span>
                          {p.url && <a href={p.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 text-primary-ink hover:underline"><ExternalLink size={11} /> on the network</a>}
                          {p.postId && <Link to={`/app/social/p/${p.project.slug}?post=${p.postId}`} className="text-primary-ink hover:underline">in Metriq</Link>}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className={td}>{num(p.reach)}</td><td className={td}>{num(p.views)}</td>
                  {!compact && <><td className={td}>{num(p.likes)}</td><td className={td}>{num(p.comments)}</td><td className={td}>{num(p.shares)}</td><td className={td}>{num(p.saves)}</td><td className={td}>{num(p.clicks)}</td></>}
                  <td className={cn(td, 'font-medium text-ink')}>{num(p.interactions)}</td>
                  <td className={td}>{pct(p.rate)}</td>
                  {!compact && <td className="px-3 py-2"><Chip tone={p.source === 'NETWORK' ? 'success' : 'neutral'} title={p.source === 'NETWORK' ? 'Read by Metriq from the network' : 'Typed on the post by a person'}>{p.source === 'NETWORK' ? 'Read' : 'Typed'}</Chip></td>}
                </tr>
              )
            })}
            {sortable && !posts.length && Array.from({ length: 3 }, (_, i) => <tr key={i}><td colSpan={11} className="px-4 py-2.5"><div className="skeleton h-8 w-full" /></td></tr>)}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ---------- Typing the counts of a day (the accounts Metriq does not read) ----------

type Row = { followers: string; reach: string; views: string; engagements: string; clicks: string }
const blank: Row = { followers: '', reach: '', views: '', engagements: '', clicks: '' }
const digits = (s: string) => s.replace(/[^\d]/g, '')

function CheckIn({ projects: every, accounts: all, slug: given, onClose, onSaved }: { projects: (ProjectRef & { canEnter: boolean })[]; accounts: AccountLine[]; slug: string; onClose: () => void; onSaved: () => void }) {
  const { addToast } = useToast()
  const typed = all.filter((a) => !a.connected && a.status !== 'ARCHIVED')
  const projects = every.filter((p) => p.canEnter && typed.some((a) => a.project.id === p.id))
  const [slug, setSlug] = useState(given || projects[0]?.slug || '')
  const [date, setDate] = useState(localDay(new Date()))
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const accounts = typed.filter((a) => a.project.slug === slug)
  const read = all.filter((a) => a.connected && a.project.slug === slug).length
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
        <p className="text-body-md text-ink-muted">For the accounts that are not connected: open each one, read its follower count, and type it here. Do it on the same day each week and the growth is exact. Typing a day again corrects it.{read > 0 && ` The ${read} connected account${read === 1 ? ' is' : 's are'} read by Metriq and not listed.`}</p>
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
                        <input inputMode="numeric" value={r.followers} onChange={(e) => set(a.id, 'followers', e.target.value)} placeholder={last ? String(last.followers) : '0'} aria-label={`Followers of ${accountName(a)}`} className={cn(fieldBare, 'h-8 w-28 px-3 text-body-md tabular-nums')} />
                        {diff != null && <span className={cn('text-[12px] font-medium tabular-nums', diff > 0 ? 'text-success-ink' : diff < 0 ? 'text-danger-ink' : 'text-ink-faint')}>{signed(diff)}</span>}
                      </div>
                    </td>
                    {more && (['reach', 'views', 'engagements', 'clicks'] as const).map((k) => (
                      <td key={k} className="px-2 py-1.5"><input inputMode="numeric" value={r[k]} onChange={(e) => set(a.id, k, e.target.value)} aria-label={`${k} of ${accountName(a)}`} className={cn(fieldBare, 'h-8 w-24 px-3 text-body-md tabular-nums')} /></td>
                    ))}
                  </tr>
                )
              })}
              {!accounts.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-body-sm text-ink-muted">Every account of this project is connected: Metriq reads them.</td></tr>}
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
        : !data.rows.length ? <EmptyState compact icon={<History />} title="No counts yet" hint="Connect the account in the project's Settings and Metriq counts it every day, or use “Type the counts” to add the first one." />
        : (
          <table className="w-full text-left text-body-md">
            <thead className="border-b border-line text-[11.5px] font-medium text-ink-muted"><tr><th className="py-1.5 font-medium">Day</th><th className="py-1.5 text-right font-medium">Followers</th><th className="py-1.5 text-right font-medium">Change</th><th className="py-1.5 text-right font-medium">Reach</th><th className="py-1.5 text-right font-medium">Engagements</th><th className="py-1.5 pl-3 font-medium">Counted by</th><th /></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-b border-line last:border-b-0">
                  <td className="py-1.5 text-ink">{dayLong(r.date)}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink">{num(r.followers)}</td>
                  <td className={cn('py-1.5 text-right tabular-nums', (r.gained ?? 0) > 0 ? 'text-success-ink' : (r.gained ?? 0) < 0 ? 'text-danger-ink' : 'text-ink-faint')}>{r.gained == null ? 'first' : signed(r.gained)}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink-muted">{num(r.reach)}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink-muted">{num(r.engagements)}</td>
                  <td className="truncate py-1.5 pl-3 text-body-sm text-ink-muted">{r.source === 'AUTO' ? 'Metriq' : r.enteredBy.name}</td>
                  <td className="py-1.5 text-right">{r.canRemove && <button type="button" onClick={async () => { if (!window.confirm(`Take out the count of ${dayLong(r.date)}?`)) return; try { await socialApi.removeStat(r.id); await load(); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }} className="text-[12px] text-ink-faint hover:text-danger-ink">Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </Modal>
  )
}
