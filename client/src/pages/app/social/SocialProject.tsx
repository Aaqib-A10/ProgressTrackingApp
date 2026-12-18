import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Activity, CalendarDays, ChevronLeft, FolderKanban, KanbanSquare, LayoutGrid, Plus, Rows3, Search, Settings2, TrendingUp } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { EmptyState } from '../../../components/ui/EmptyState'
import { useToast } from '../../../components/ui/Toast'
import { AvatarStack } from '../../../components/projects/pmUi'
import { ApiError } from '../../../lib/api'
import { visiblePoll } from '../../../lib/chatApi'
import { errMsg } from '../../../lib/projectsApi'
import { socialApi, type PostCard, type Project, type Step } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { NetworkMark, ProjectMark, Tabs, accountName, linkBtn, fieldBare } from './socialUi'
import { NewPostDialog, PostBoard, PostList } from './PostBoard'
import { PostCalendar } from './PostCalendar'
import { PostWindow } from './PostWindow'
import { StepDialog } from './StageActions'
import { GrowthView } from './GrowthView'
import { WorkView } from './WorkView'
import { ProjectSettings } from './ProjectSettings'
import { useFillPage } from '../../../lib/fillPage'

/**
 * /app/social/p/:slug — one social project: its posts as a board or a list, its calendar, the growth
 * of its accounts, the work done in it, and its settings. `?view=` picks the tab, `?post=` opens a post.
 */

type View = 'posts' | 'calendar' | 'growth' | 'work' | 'settings'
type Showing = 'current' | 'all' | 'archived'
const VIEWS: View[] = ['posts', 'calendar', 'growth', 'work', 'settings']

/** Does this post wait for this person (a design to make, a post to approve, a post that came back)? */
const waitsFor = (p: PostCard, meId: string, manages: boolean) =>
  ((p.stage === 'DESIGN' || p.stage === 'CHANGES') && p.designer?.id === meId && !p.designReadyAt)
  || (p.stage === 'REVIEW' && (p.reviewer?.id === meId || (!p.reviewer && manages)))
  || (p.stage === 'CHANGES' && p.owner?.id === meId)

export default function SocialProject() {
  const { slug = '' } = useParams()
  const { addToast } = useToast()
  const [params, setParams] = useSearchParams()
  const view: View = VIEWS.includes(params.get('view') as View) ? (params.get('view') as View) : 'posts'
  const postId = params.get('post')
  const [project, setProject] = useState<Project | null>(null)
  const [missing, setMissing] = useState(false)
  const [posts, setPosts] = useState<PostCard[] | null>(null)
  const [tick, setTick] = useState(0)
  const [layout, setLayoutState] = useState<'board' | 'list'>(() => { try { return localStorage.getItem('pt-social-view') === 'list' ? 'list' : 'board' } catch { return 'board' } })
  const [showing, setShowing] = useState<Showing>('current')
  const [q, setQ] = useState('')
  const [mine, setMine] = useState(false)
  const [pillar, setPillar] = useState('')
  const [account, setAccount] = useState('')
  const [creating, setCreating] = useState<{ day: string | null } | null>(null)
  const [stepFor, setStepFor] = useState<{ post: PostCard; step: Step } | null>(null)

  const setLayout = (v: 'board' | 'list') => { setLayoutState(v); try { localStorage.setItem('pt-social-view', v) } catch { /* ignore */ } }
  const go = useCallback((next: Record<string, string | null>) => {
    setParams((prev) => {
      const p = new URLSearchParams(prev)
      for (const [k, v] of Object.entries(next)) { if (v == null || v === '' || (k === 'view' && v === 'posts')) p.delete(k); else p.set(k, v) }
      return p
    }, { replace: !('post' in next) })
  }, [setParams])

  useEffect(() => {
    let on = true
    setProject(null)
    setMissing(false)
    setPosts(null)
    socialApi.project(slug).then((r) => { if (on) setProject(r.project) }).catch((e) => {
      if (!on) return
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) setMissing(true)
      else addToast({ type: 'error', message: errMsg(e, 'Could not open the project') })
    })
    return () => { on = false }
  }, [slug]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadPosts = useCallback(() => socialApi.posts({ project: slug, all: showing === 'all', archived: showing === 'archived' }).then((r) => setPosts(r.posts)).catch(() => undefined), [slug, showing])
  useEffect(() => { if (project) void loadPosts() }, [project?.id, loadPosts, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  // Someone else moves a post: the board catches up while the tab is in front (not while a card is being answered).
  useEffect(() => {
    if (!project || view !== 'posts' || stepFor || postId || creating) return
    return visiblePoll(() => { void loadPosts() }, 20000)
  }, [project?.id, view, stepFor, postId, creating, loadPosts]) // eslint-disable-line react-hooks/exhaustive-deps

  const changed = useCallback(() => {
    setTick((n) => n + 1)
    socialApi.project(slug).then((r) => setProject(r.project)).catch(() => undefined)
  }, [slug])

  const meId = project?.me.id ?? ''
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (posts ?? []).filter((p) =>
      (!t || p.title.toLowerCase().includes(t) || p.preview.toLowerCase().includes(t))
      && (!mine || waitsFor(p, meId, !!project?.me.manages))
      && (!pillar || p.pillar?.id === pillar)
      && (!account || p.accounts.some((a) => a.id === account)))
  }, [posts, q, mine, pillar, account, meId, project?.me.manages])
  const waiting = useMemo(() => (posts ?? []).filter((p) => waitsFor(p, meId, !!project?.me.manages)).length, [posts, meId, project?.me.manages])
  const open = project ? project.stages.DRAFT + project.stages.DESIGN + project.stages.REVIEW + project.stages.CHANGES + project.stages.APPROVED + project.stages.SCHEDULED : 0

  // The posts board, from tablets up, is as tall as the screen and each column scrolls inside itself, so the page does
  // not grow with a long column. Phones scroll the page, as before.
  const board = !missing && !!project && view === 'posts' && !!posts && !(!posts.length && showing === 'current') && layout === 'board' && showing !== 'archived'
  useFillPage(board)

  if (missing) {
    return (
      <div className="mx-auto w-full max-w-[1800px]">
        <EmptyState icon={<FolderKanban />} title="This social project is not here" hint="It may have been renamed, or you are not in its team. Ask whoever runs it to add you." action={<Link to="/app/social" className={linkBtn}>All social projects</Link>} />
      </div>
    )
  }

  const works = !!project?.me.works
  const accounts = project?.accounts.filter((a) => a.status !== 'ARCHIVED') ?? []

  return (
    <div className={cn('mx-auto w-full max-w-[1800px] space-y-4', board && 'md:flex md:h-full md:flex-col')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Link to="/app/social" aria-label="All social projects" title="All social projects" className="mt-1 rounded-btn p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink"><ChevronLeft size={18} /></Link>
          {project ? <ProjectMark project={project} size={40} /> : <div className="skeleton h-10 w-10" />}
          <div className="min-w-0">
            {project ? <h1 className="truncate text-headline-lg text-ink">{project.name}{project.archived && <span className="ml-2 align-middle text-[12px] font-medium text-ink-muted">Archived</span>}</h1> : <div className="skeleton h-7 w-48" />}
            {project && (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-ink-muted">
                <span>{open} post{open === 1 ? '' : 's'} on the way · {project.stages.PUBLISHED} published</span>
                {accounts.length > 0 && <span className="inline-flex items-center gap-1">{accounts.slice(0, 8).map((a) => <span key={a.id} title={accountName(a)}><NetworkMark platform={a.platform} size={18} /></span>)}</span>}
                {project.members.length > 0 && <AvatarStack people={project.members} max={5} size={20} />}
                {project.about && <span className="max-w-xl truncate">{project.about}</span>}
              </div>
            )}
          </div>
        </div>
        {works && <Button size="sm" leadingIcon={<Plus size={15} />} onClick={() => setCreating({ day: null })}>New post</Button>}
      </div>

      {/* In its own block, so it keeps its width when the page is a column (the posts board). */}
      <div>
      <Tabs label="Parts of the project" value={view} onChange={(v) => go({ view: v })} options={[
        { value: 'posts', label: 'Posts', icon: <KanbanSquare size={14} />, count: waiting },
        { value: 'calendar', label: 'Calendar', icon: <CalendarDays size={14} /> },
        { value: 'growth', label: 'Growth', icon: <TrendingUp size={14} /> },
        { value: 'work', label: 'Team work', icon: <Activity size={14} /> },
        { value: 'settings', label: 'Settings', icon: <Settings2 size={14} /> },
      ]} />
      </div>

      {!project ? <div className="grid grid-cols-1 gap-3 sm:grid-cols-3"><div className="skeleton h-40" /><div className="skeleton h-40" /><div className="skeleton h-40" /></div> : view === 'posts' ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-[240px]">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a post" aria-label="Find a post" className={cn(fieldBare, 'h-8 w-full pl-8 text-[13px] px-3')} />
            </div>
            <button type="button" aria-pressed={mine} onClick={() => setMine(!mine)} className={cn('inline-flex h-8 items-center gap-1.5 rounded-btn border px-2.5 text-[12.5px] font-medium', mine ? 'border-primary/40 bg-primary/10 text-primary-ink' : 'border-line bg-card text-ink-muted hover:text-ink')}>
              Waiting for me{waiting > 0 && <span className="rounded-full bg-primary/15 px-1.5 text-[10.5px] tabular-nums text-primary-ink">{waiting}</span>}
            </button>
            {project.pillars.length > 0 && (
              <select value={pillar} onChange={(e) => setPillar(e.target.value)} aria-label="Pillar" className={cn(fieldBare, 'h-8 w-auto text-[12.5px] px-3')}><option value="">Every pillar</option>{project.pillars.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            )}
            {accounts.length > 1 && (
              <select value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account" className={cn(fieldBare, 'h-8 w-auto text-[12.5px] px-3')}><option value="">Every account</option>{accounts.map((a) => <option key={a.id} value={a.id}>{accountName(a)}</option>)}</select>
            )}
            <select value={showing} onChange={(e) => { setPosts(null); setShowing(e.target.value as Showing) }} aria-label="Which posts" className={cn(fieldBare, 'ml-auto h-8 w-auto text-[12.5px] px-3')}>
              <option value="current">Current posts</option><option value="all">With older published</option><option value="archived">Archived</option>
            </select>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 ring-1 ring-inset ring-line/60" role="group" aria-label="Layout">
              {(['board', 'list'] as const).map((v) => (
                <button key={v} type="button" onClick={() => setLayout(v)} aria-pressed={layout === v} title={v === 'board' ? 'Board' : 'List'}
                  className={cn('rounded-md p-1.5 transition-colors', layout === v ? 'bg-card text-ink shadow-[0_1px_2px_rgb(var(--shadow)/0.08),0_0_0_1px_rgb(var(--line-strong)/0.5)]' : 'text-ink-muted hover:text-ink')}>
                  {v === 'board' ? <LayoutGrid size={15} /> : <Rows3 size={15} />}
                </button>
              ))}
            </div>
          </div>

          {!posts ? <div className="flex gap-3 overflow-hidden">{Array.from({ length: 5 }, (_, i) => <div key={i} className="skeleton h-64 w-[264px] shrink-0" />)}</div>
            : !posts.length && showing === 'current' ? (
              <div className="rounded-card border border-dashed border-line-strong bg-card">
                <EmptyState guide icon={<KanbanSquare />} title="No posts yet" hint={works ? 'Start the first one: write what it is about, hand it to the designer, then send it for approval.' : 'When the team starts a post, it shows here.'}
                  action={works ? <Button size="sm" leadingIcon={<Plus size={15} />} onClick={() => setCreating({ day: null })}>New post</Button> : undefined} />
              </div>
            )
            : layout === 'board' && showing !== 'archived'
              ? <div className="md:min-h-[22rem] md:flex-1"><PostBoard posts={shown} onOpen={(id) => go({ post: id })} onStep={(post, step) => setStepFor({ post, step })} onAdd={works ? () => setCreating({ day: null }) : undefined} /></div>
              : <PostList posts={shown} onOpen={(id) => go({ post: id })} />}
        </>
      ) : view === 'calendar' ? (
        <PostCalendar project={slug} refresh={tick} onOpen={(id) => go({ post: id })} onNew={works ? (day) => setCreating({ day }) : undefined} />
      ) : view === 'growth' ? (
        <GrowthView key={slug} slug={slug} refresh={tick} />
      ) : view === 'work' ? (
        <WorkView slug={slug} refresh={tick} onOpenPost={(id) => go({ post: id })} />
      ) : (
        <ProjectSettings project={project} onChanged={setProject} />
      )}

      {postId && project && <PostWindow key={postId} postId={postId} project={project} onClose={() => go({ post: null })} onChanged={changed} onOpen={(id) => go({ post: id })} />}
      {creating && project && <NewPostDialog project={project} day={creating.day} onClose={() => setCreating(null)} onCreated={(p) => { setCreating(null); changed(); go({ post: p.id }) }} />}
      {stepFor && project && <StepDialog post={stepFor.post} step={stepFor.step} project={project} onClose={() => setStepFor(null)} onDone={() => { setStepFor(null); changed() }} />}
    </div>
  )
}
