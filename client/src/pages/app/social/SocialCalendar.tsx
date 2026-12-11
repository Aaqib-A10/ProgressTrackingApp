import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { socialApi, type Project, type ProjectCard } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { localDay, fieldBare } from './socialUi'
import { NewPostDialog } from './PostBoard'
import { PostCalendar } from './PostCalendar'
import { PostWindow } from './PostWindow'

/**
 * /app/social/calendar — what goes out when, across every social project the person is in (or one
 * of them, `?project=`). With one project picked, a day's "+" starts a post for that day.
 */
export default function SocialCalendar() {
  const [params, setParams] = useSearchParams()
  const slug = params.get('project') ?? ''
  const postId = params.get('post')
  const [projects, setProjects] = useState<ProjectCard[]>([])
  const [project, setProject] = useState<Project | null>(null)
  const [tick, setTick] = useState(0)
  const [day, setDay] = useState<string | null>(null)

  useEffect(() => {
    const today = localDay(new Date())
    socialApi.overview(today, today).then((r) => setProjects(r.projects)).catch(() => undefined)
  }, [])
  useEffect(() => {
    let on = true
    setProject(null)
    if (slug) socialApi.project(slug).then((r) => { if (on) setProject(r.project) }).catch(() => undefined)
    return () => { on = false }
  }, [slug])

  const set = useCallback((next: Record<string, string | null>) => {
    setParams((prev) => { const p = new URLSearchParams(prev); for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k) } return p }, { replace: !('post' in next) })
  }, [setParams])

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-headline-lg text-ink">Social Calendar</h1>
          <p className="text-body-md text-ink-muted">Every post on the day it goes out, coloured by how far it is.</p>
        </div>
        {projects.length > 1 && (
          <select value={slug} onChange={(e) => set({ project: e.target.value || null })} aria-label="Project" className={cn(fieldBare, 'h-9 w-auto px-3 text-body-md')}>
            <option value="">Every project</option>
            {projects.map((p) => <option key={p.id} value={p.slug}>{p.name}</option>)}
          </select>
        )}
      </div>
      <PostCalendar project={slug || null} refresh={tick} showProject={!slug} onOpen={(id) => set({ post: id })} onNew={project?.me.works && !project.archived ? setDay : undefined} />
      {!slug && projects.length > 1 && <p className="text-body-sm text-ink-muted">Pick one project to start a post from a day of the calendar.</p>}
      {postId && <PostWindow key={postId} postId={postId} project={project} onClose={() => set({ post: null })} onChanged={() => setTick((n) => n + 1)} onOpen={(id) => set({ post: id })} />}
      {day && project && <NewPostDialog project={project} day={day} onClose={() => setDay(null)} onCreated={(p) => { setDay(null); setTick((n) => n + 1); set({ post: p.id }) }} />}
    </div>
  )
}
