import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarClock, FolderKanban, Hourglass, Megaphone, Plus, Search, TrendingUp, Users, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { EmptyState } from '../../../components/ui/EmptyState'
import { StatCard } from '../../../components/StatCard'
import { useToast } from '../../../components/ui/Toast'
import { AvatarStack, fieldCls } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { PLATFORMS, PROJECT_TONES, STAGES, socialApi, type Overview, type ProjectCard } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { NetworkMark, ProjectMark, STAGE_META, accountName, day, networkLabel, num, signed, signedPct, toneOf, usePeriod, when, fieldBare } from './socialUi'
import { PostCardView } from './PostBoard'
import { PostWindow } from './PostWindow'

/**
 * /app/social — every social project the person is in, as cards: its accounts, how far its posts
 * are, how many followers it gained in the period picked at the top of the page, and what goes out
 * next. Above them, what waits for the person: a design to make, a post to approve, a post sent back.
 */

const OPEN_STAGES = STAGES.filter((s) => s !== 'PUBLISHED')

export default function SocialHome() {
  const { addToast } = useToast()
  const navigate = useNavigate()
  const { from, to } = usePeriod()
  const [params, setParams] = useSearchParams()
  const postId = params.get('post')
  const [data, setData] = useState<Overview | null>(null)
  const [failed, setFailed] = useState(false)
  const [archived, setArchived] = useState(false)
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [tick, setTick] = useState(0)
  // Back from a network's sign-in page that went wrong before Metriq knew which project it was for.
  const told = useRef('')
  useEffect(() => {
    if (!params.get('connect') || told.current === params.toString()) return
    told.current = params.toString() // said once, also where an effect runs twice
    addToast({ type: params.get('connect') === 'cancelled' ? 'info' : 'error', message: params.get('connect') === 'cancelled' ? 'The sign-in was cancelled. Nothing was connected.' : params.get('why') || 'The sign-in did not work. Open the project, Settings, and press Connect again.' })
    setParams((prev) => { const next = new URLSearchParams(prev); for (const k of ['connect', 'network', 'id', 'linked', 'added', 'found', 'elsewhere', 'projects', 'why', 'view']) next.delete(k); return next }, { replace: true })
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let on = true
    socialApi.overview(from, to, archived)
      .then((r) => { if (on) { setData(r); setFailed(false) } })
      .catch((e) => { if (on) { setFailed(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the social projects') }) } })
    return () => { on = false }
  }, [from, to, archived, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  const openPost = useCallback((id: string | null) => {
    setParams((prev) => { const p = new URLSearchParams(prev); if (id) p.set('post', id); else p.delete('post'); return p })
  }, [setParams])

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (data?.projects ?? []).filter((p) => !t || p.name.toLowerCase().includes(t) || p.accounts.some((a) => (a.handle ?? '').toLowerCase().includes(t)))
  }, [data, q])
  const totals = useMemo(() => {
    const ps = data?.projects ?? []
    return { open: ps.reduce((n, p) => n + p.open, 0), published: ps.reduce((n, p) => n + p.stages.PUBLISHED, 0), scheduled: ps.reduce((n, p) => n + p.stages.SCHEDULED, 0) }
  }, [data])
  const t = data?.total

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-headline-lg text-ink">Social Projects</h1>
          <p className="text-body-md text-ink-muted">One project for each brand: its accounts, its posts from the first idea to live, and how its followers grow.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-56">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a project" aria-label="Find a project" className={cn(fieldCls, 'h-9 pl-8')} />
          </div>
          <button type="button" aria-pressed={archived} onClick={() => { setData(null); setArchived(!archived) }} className={cn('inline-flex h-9 items-center rounded-btn border px-3 text-body-sm font-medium', archived ? 'border-primary/40 bg-primary/10 text-primary-ink' : 'border-line bg-card text-ink-muted hover:text-ink')}>Archived</button>
          {data?.me.canCreate && <Button leadingIcon={<Plus size={16} />} onClick={() => setCreating(true)}>New project</Button>}
        </div>
      </div>

      {!archived && (
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <StatCard tone="indigo" icon={<Users />} label="Followers now" value={num(t?.followers)} caption={t ? `${t.accounts} account${t.accounts === 1 ? '' : 's'} in ${data!.projects.length} project${data!.projects.length === 1 ? '' : 's'}` : ' '} to="/app/social/growth" />
          <StatCard tone="emerald" icon={<TrendingUp />} label="Followers gained" value={signed(t?.net)} caption={t ? (t.net == null ? 'No counts typed yet' : t.rate != null ? `${signedPct(t.rate)} · ${data ? `${day(data.period.from)} to ${day(data.period.to)}` : ''}` : ' ') : ' '} to="/app/social/growth" />
          <StatCard tone="sky" icon={<Hourglass />} label="Posts on the way" value={num(data ? totals.open : null)} caption={data ? `${totals.scheduled} scheduled` : ' '} to="/app/social/calendar" />
          <StatCard tone="amber" icon={<Megaphone />} label="Waiting for you" value={num(data ? data.queue.length : null)} caption={data ? (data.queue.length ? 'To design or approve' : 'Nothing waits for you') : ' '} />
        </div>
      )}

      {!archived && !!data?.queue.length && (
        <section aria-label="Waiting for you">
          <h2 className="mb-2 text-[15px] font-semibold text-ink">Waiting for you <span className="font-normal text-ink-muted">· {data.queue.length}</span></h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
            {data.queue.slice(0, 10).map((p) => <PostCardView key={p.id} post={p} showProject showStage onOpen={() => openPost(p.id)} />)}
          </div>
        </section>
      )}

      {/* The projects stand apart from the numbers above: more room, and a heading of their own. */}
      <section aria-label={archived ? 'Archived projects' : 'Projects'} className="pt-5">
      {!!data?.projects.length && <h2 className="mb-3 text-[15px] font-semibold text-ink">{archived ? 'Archived projects' : 'Projects'} <span className="font-normal text-ink-muted">· {data.projects.length}</span></h2>}
      {!data ? (failed ? <EmptyState icon={<FolderKanban />} title="Could not load the social projects" action={<Button size="sm" variant="secondary" onClick={() => setTick((n) => n + 1)}>Try again</Button>} /> : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton h-56" />)}</div>
      )) : !data.projects.length ? (
        <div className="rounded-card border border-dashed border-line-strong bg-card py-16">
          <EmptyState guide={!archived} icon={<FolderKanban />} title={archived ? 'No archived projects' : 'No social projects yet'}
            hint={archived ? 'A project that is archived shows here.' : data.me.canCreate ? 'Make one for each brand you post for. Add its accounts and its team, then plan the first post.' : 'You are not in a social project yet. Whoever runs one adds you to its team.'}
            action={!archived && data.me.canCreate ? <Button leadingIcon={<Plus size={16} />} onClick={() => setCreating(true)}>New project</Button> : undefined} />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map((p, i) => <ProjectTile key={p.id} p={p} index={i} onOpen={() => navigate(`/app/social/p/${p.slug}`)} />)}
          {!shown.length && <p className="col-span-full py-8 text-center text-body-md text-ink-muted">No project by that name.</p>}
        </div>
      )}
      </section>

      {postId && <PostWindow key={postId} postId={postId} onClose={() => openPost(null)} onChanged={() => setTick((n) => n + 1)} onOpen={openPost} />}
      {creating && <NewProject onClose={() => setCreating(false)} onCreated={(slug) => navigate(`/app/social/p/${slug}?view=settings`)} />}
    </div>
  )
}

function ProjectTile({ p, index, onOpen }: { p: ProjectCard; index: number; onOpen: () => void }) {
  const total = STAGES.reduce((n, s) => n + (p.stages[s] ?? 0), 0)
  const g = p.growth
  return (
    <div role="link" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen() }} aria-label={p.name}
      className={cn(toneOf(p.color, index), 'g-wash g-ring g-bar g-lift group relative flex animate-rise-in cursor-pointer flex-col rounded-card border bg-card p-4 shadow-card focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40', p.archived && 'opacity-75')}>
      <div className="flex items-start gap-3">
        <ProjectMark project={p} index={index} size={40} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15.5px] font-semibold tracking-[-0.01em] text-ink">{p.name}</h3>
          <p className="truncate text-body-sm text-ink-muted">{p.about || (p.accounts.length ? `${p.accounts.length} account${p.accounts.length === 1 ? '' : 's'}` : 'No accounts yet')}</p>
        </div>
        {p.waiting > 0 && <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11.5px] font-semibold tabular-nums text-primary-ink" title="Posts that wait for you">{p.waiting} for you</span>}
      </div>

      <div className="mt-3 flex min-h-[22px] flex-wrap items-center gap-1">
        {p.accounts.slice(0, 9).map((a) => <span key={a.id} title={accountName(a)}><NetworkMark platform={a.platform} size={22} /></span>)}
        {p.accounts.length > 9 && <span className="text-[11.5px] text-ink-muted">+{p.accounts.length - 9}</span>}
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div>
          <p className="text-[11.5px] font-medium text-ink-muted">Followers gained</p>
          <p className="g-text text-[26px] font-semibold leading-8 tracking-[-0.02em] tabular-nums">{g.net == null ? '–' : signed(g.net)}</p>
        </div>
        <p className="pb-1 text-right text-body-sm tabular-nums text-ink-muted">{g.followers != null ? <>{num(g.followers)} followers{g.rate != null && <span className="block">{signedPct(g.rate)}</span>}</> : <span>Not counted yet</span>}</p>
      </div>

      {/* How far the posts are: one segment for each stage. */}
      <div className="mt-3">
        <div className="flex h-2 overflow-hidden rounded-full bg-ink/[0.07]" role="img" aria-label={STAGES.map((s) => `${STAGE_META[s].label} ${p.stages[s] ?? 0}`).join(', ')}>
          {total > 0 && STAGES.map((s) => (p.stages[s] ? <span key={s} className={cn('h-full', STAGE_META[s].dot)} style={{ width: `${(p.stages[s] / total) * 100}%` }} title={`${STAGE_META[s].label}: ${p.stages[s]}`} /> : null))}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11.5px] tabular-nums text-ink-muted">
          {OPEN_STAGES.filter((s) => p.stages[s]).map((s) => <span key={s} className="inline-flex items-center gap-1"><span className={cn('h-1.5 w-1.5 rounded-full', STAGE_META[s].dot)} />{p.stages[s]} {STAGE_META[s].label.toLowerCase()}</span>)}
          {p.stages.PUBLISHED > 0 && <span className="inline-flex items-center gap-1"><span className={cn('h-1.5 w-1.5 rounded-full', STAGE_META.PUBLISHED.dot)} />{p.stages.PUBLISHED} published</span>}
          {!total && <span>No posts yet</span>}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/70 pt-3">
        <span className="flex min-w-0 items-center gap-1.5 truncate text-body-sm text-ink-muted">
          <CalendarClock size={13} className="shrink-0" />
          <span className="truncate">{p.next ? <>{p.next.at ? when(p.next.at) : 'Next'}: <span className="text-ink">{p.next.title}</span></> : 'Nothing scheduled'}</span>
        </span>
        <AvatarStack people={p.team} max={4} size={22} />
      </div>
    </div>
  )
}

function NewProject({ onClose, onCreated }: { onClose: () => void; onCreated: (slug: string) => void }) {
  const [name, setName] = useState('')
  const [about, setAbout] = useState('')
  const [color, setColor] = useState<string>(PROJECT_TONES[0])
  const [accounts, setAccounts] = useState<{ platform: string; handle: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toggle = (platform: string) => setAccounts((list) => (list.some((a) => a.platform === platform) ? list.filter((a) => a.platform !== platform) : [...list, { platform, handle: '' }]))

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const r = await socialApi.createProject({ name: name.trim(), about: about.trim() || null, color, accounts: accounts.map((a) => ({ platform: a.platform, handle: a.handle.trim() || null })) })
      onCreated(r.project.slug)
    } catch (e) { setError(errMsg(e, 'Could not make the project')) } finally { setBusy(false) }
  }

  return (
    <Modal open onClose={onClose} title="New social project" size="md"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || name.trim().length < 2} onClick={() => void submit()}>{busy ? 'Making…' : 'Make the project'}</Button></>}>
      <form className="space-y-3.5" onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) void submit() }}>
        <label className="block">
          <span className="mb-1 block text-body-sm font-medium text-ink">Name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="The brand or client, e.g. RTI" className={fieldCls} />
        </label>
        <label className="block">
          <span className="mb-1 block text-body-sm font-medium text-ink">About <span className="font-normal text-ink-muted">(optional)</span></span>
          <input value={about} onChange={(e) => setAbout(e.target.value)} maxLength={500} placeholder="Who it is for, what its social is for" className={fieldCls} />
        </label>
        <div>
          <span className="mb-1 block text-body-sm font-medium text-ink">Colour</span>
          <div className="flex flex-wrap gap-2">
            {PROJECT_TONES.map((t) => <button key={t} type="button" onClick={() => setColor(t)} aria-label={`Colour ${t}`} aria-pressed={color === t} className={cn(toneOf(t), 'g-fill h-7 w-7 rounded-full ring-offset-2 ring-offset-card transition', color === t && 'ring-2 ring-ink')} />)}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-body-sm font-medium text-ink">Where does it post? <span className="font-normal text-ink-muted">(you can add more later)</span></span>
          <div className="flex flex-wrap gap-1.5">
            {PLATFORMS.filter((p) => p !== 'OTHER').map((p) => {
              const on = accounts.some((a) => a.platform === p)
              return (
                <button key={p} type="button" aria-pressed={on} onClick={() => toggle(p)} className={cn('inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-[12.5px] font-medium transition-colors', on ? 'border-primary/40 bg-primary/10 text-ink' : 'border-line bg-card text-ink-muted hover:border-line-strong')}>
                  <NetworkMark platform={p} size={20} className="rounded-full" />{networkLabel(p)}
                </button>
              )
            })}
          </div>
          {accounts.length > 0 && (
            <div className="mt-2 space-y-1.5">
              {accounts.map((a) => (
                <div key={a.platform} className="flex items-center gap-2">
                  <NetworkMark platform={a.platform} size={24} />
                  <input value={a.handle} onChange={(e) => setAccounts((list) => list.map((x) => (x.platform === a.platform ? { ...x, handle: e.target.value } : x)))} placeholder={`${networkLabel(a.platform)} name, e.g. @rti`} aria-label={`${networkLabel(a.platform)} account name`} maxLength={120} className={cn(fieldBare, 'h-8 w-full text-[13px] px-3')} />
                  <button type="button" onClick={() => toggle(a.platform)} aria-label={`Take out ${networkLabel(a.platform)}`} className="rounded-btn p-1.5 text-ink-faint hover:bg-slate-100 hover:text-ink"><X size={14} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
        {error && <p className="text-body-sm text-danger-ink" role="alert">{error}</p>}
        <p className="text-body-sm text-ink-muted">You run the project you make. Next you add its team: who writes, who designs, who approves.</p>
      </form>
    </Modal>
  )
}
