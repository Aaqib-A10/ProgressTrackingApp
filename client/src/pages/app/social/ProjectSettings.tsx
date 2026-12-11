import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Archive, Plus, Search, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { TextField } from '../../../components/ui/Input'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fieldCls } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { PILLAR_COLORS, PLATFORMS, PROJECT_TONES, socialApi, type Project, type SocialJob, type SocialRole } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { HUE_CHIP, NetworkMark, networkLabel, toneOf, fieldBare } from './socialUi'

/**
 * A social project's settings: its name and colour, its team (who writes, who designs, who
 * approves, and who runs the project), its accounts on each network, and its content pillars.
 * Only whoever runs the project changes them; everyone in it can read them.
 */

const ROLE_LABEL: Record<SocialRole, string> = { MANAGER: 'Runs the project', MEMBER: 'Works in it', VIEWER: 'Reads only' }
const JOB_LABEL: Record<SocialJob, string> = { SOCIAL: 'Social (writes and posts)', DESIGN: 'Designer (makes the creative)', REVIEW: 'Approver' }

export function ProjectSettings({ project, onChanged }: { project: Project; onChanged: (p: Project) => void }) {
  const { addToast } = useToast()
  const navigate = useNavigate()
  const can = project.me.manages
  const run = async (fn: () => Promise<{ project: Project }>, done?: string) => {
    try { const r = await fn(); onChanged(r.project); if (done) addToast({ type: 'success', message: done }); return r.project } catch (e) { addToast({ type: 'error', message: errMsg(e) }); return null }
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Details project={project} can={can} onSave={async (body) => {
        const p = await run(() => socialApi.updateProject(project.slug, body), 'Saved')
        if (p && p.slug !== project.slug) navigate(`/app/social/p/${p.slug}?view=settings`, { replace: true })
      }} />
      <Team project={project} can={can} run={run} />
      <Accounts project={project} can={can} run={run} />
      <Pillars project={project} can={can} canAdd={project.me.works} run={run} />
      {can && (
        <Card title={project.archived ? 'Archived' : 'Archive this project'} className="xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-2xl text-body-md text-ink-muted">{project.archived ? 'This project is archived: nothing in it can be changed. Bring it back to work in it again.' : 'An archived project leaves the projects page and nothing in it can be changed. Its posts, counts and history are kept, and it can be brought back.'}</p>
            <Button variant={project.archived ? 'primary' : 'secondary'} leadingIcon={<Archive size={14} />} onClick={() => {
              if (!project.archived && !window.confirm(`Archive ${project.name}? Its posts and counts are kept.`)) return
              void run(() => socialApi.updateProject(project.slug, { archived: !project.archived }), project.archived ? 'Project brought back' : 'Project archived')
            }}>{project.archived ? 'Bring it back' : 'Archive'}</Button>
          </div>
        </Card>
      )}
    </div>
  )
}

type Run = (fn: () => Promise<{ project: Project }>, done?: string) => Promise<Project | null>

function Details({ project, can, onSave }: { project: Project; can: boolean; onSave: (body: { name: string; about: string | null; color: string | null; website: string | null }) => Promise<void> }) {
  const [name, setName] = useState(project.name)
  const [about, setAbout] = useState(project.about ?? '')
  const [website, setWebsite] = useState(project.website ?? '')
  const [color, setColor] = useState(project.color ?? '')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setName(project.name); setAbout(project.about ?? ''); setWebsite(project.website ?? ''); setColor(project.color ?? '') }, [project.id, project.name, project.about, project.website, project.color])
  const dirty = name !== project.name || about !== (project.about ?? '') || website !== (project.website ?? '') || color !== (project.color ?? '')
  return (
    <Card title="Project">
      <div className="space-y-3">
        <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} disabled={!can} maxLength={80} />
        <label className="block">
          <span className="mb-1 block text-body-sm font-semibold text-ink">About</span>
          <textarea value={about} onChange={(e) => setAbout(e.target.value)} disabled={!can} rows={2} maxLength={500} placeholder="Who this is for and what its social accounts are for" className={cn(fieldCls, 'h-auto resize-y py-2')} />
        </label>
        <TextField label="Website" value={website} onChange={(e) => setWebsite(e.target.value)} disabled={!can} placeholder="https://" maxLength={500} />
        <div>
          <span className="mb-1 block text-body-sm font-semibold text-ink">Colour</span>
          <div className="flex flex-wrap gap-2">
            {PROJECT_TONES.map((t) => (
              <button key={t} type="button" disabled={!can} onClick={() => setColor(t)} aria-label={`Colour ${t}`} aria-pressed={color === t}
                className={cn(toneOf(t), 'g-fill h-7 w-7 rounded-full ring-offset-2 ring-offset-card transition', color === t && 'ring-2 ring-ink')} />
            ))}
          </div>
        </div>
        {can && <div className="flex justify-end"><Button disabled={!dirty || busy || name.trim().length < 2} onClick={async () => { setBusy(true); await onSave({ name: name.trim(), about: about.trim() || null, color: color || null, website: website.trim() || null }); setBusy(false) }}>{busy ? 'Saving…' : 'Save'}</Button></div>}
      </div>
    </Card>
  )
}

function Team({ project, can, run }: { project: Project; can: boolean; run: Run }) {
  const { addToast } = useToast()
  const [adding, setAdding] = useState(false)
  const [people, setPeople] = useState<{ id: string; name: string; department: string | null; team: string | null }[] | null>(null)
  const [q, setQ] = useState('')
  const [job, setJob] = useState<SocialJob>('DESIGN')
  useEffect(() => {
    if (!adding || people) return
    socialApi.people().then((r) => setPeople(r.people)).catch((e) => { addToast({ type: 'error', message: errMsg(e) }); setAdding(false) })
  }, [adding]) // eslint-disable-line react-hooks/exhaustive-deps
  const inTeam = useMemo(() => new Set(project.members.map((m) => m.id)), [project.members])
  const term = q.trim().toLowerCase()
  const shown = (people ?? []).filter((p) => !inTeam.has(p.id) && (!term || p.name.toLowerCase().includes(term) || (p.department ?? '').toLowerCase().includes(term) || (p.team ?? '').toLowerCase().includes(term))).slice(0, 40)
  const managers = project.members.filter((m) => m.role === 'MANAGER').length

  return (
    <Card title="Team" subtitle="Who writes, who designs, who approves" action={can && !project.archived ? <Button size="sm" variant="secondary" leadingIcon={<Plus size={14} />} onClick={() => setAdding(!adding)}>{adding ? 'Done' : 'Add a person'}</Button> : undefined}>
      {adding && (
        <div className="mb-3 rounded-btn border border-line">
          <div className="flex items-center gap-2 border-b border-line p-2">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find anyone in the company" aria-label="Find a person" className={cn(fieldBare, 'h-8 w-full pl-8 text-[13px] px-3')} />
            </div>
            <select value={job} onChange={(e) => setJob(e.target.value as SocialJob)} aria-label="Their job in this project" className={cn(fieldBare, 'h-8 w-auto text-[13px] px-3')}>
              <option value="DESIGN">as a designer</option><option value="SOCIAL">as social</option><option value="REVIEW">as an approver</option>
            </select>
          </div>
          <div className="max-h-56 overflow-y-auto py-1">
            {!people ? <p className="px-3 py-3 text-body-sm text-ink-muted">Loading…</p> : shown.map((p) => (
              <button key={p.id} type="button" onClick={() => void run(() => socialApi.addMember(project.slug, { userId: p.id, role: 'MEMBER', job }), `${p.name} added`)} className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-slate-50">
                <PersonAvatar person={p} size={24} />
                <span className="min-w-0 flex-1"><span className="block truncate text-body-md text-ink">{p.name}</span><span className="block truncate text-[11.5px] text-ink-muted">{[p.department, p.team].filter(Boolean).join(' · ') || 'No department'}</span></span>
                <Plus size={14} className="shrink-0 text-ink-faint" />
              </button>
            ))}
            {people && !shown.length && <p className="px-3 py-3 text-body-sm text-ink-muted">Nobody by that name who is not in the team already.</p>}
          </div>
        </div>
      )}
      <div className="divide-y divide-line">
        {project.members.map((m) => {
          const last = m.role === 'MANAGER' && managers === 1
          return (
            <div key={m.id} className="flex flex-wrap items-center gap-2.5 py-2">
              <PersonAvatar person={m} size={28} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-md font-medium text-ink">{m.name}{m.id === project.me.id && <span className="ml-1.5 text-[11px] font-normal text-ink-faint">you</span>}</p>
                <p className="truncate text-[11.5px] text-ink-muted">{m.department ?? 'No department'}</p>
              </div>
              {can && !project.archived ? (
                <>
                  <select value={m.job} onChange={(e) => void run(() => socialApi.updateMember(project.slug, m.id, { job: e.target.value as SocialJob }))} aria-label={`Job of ${m.name}`} className={cn(fieldBare, 'h-8 w-auto text-[12.5px] px-3')}>
                    {(Object.keys(JOB_LABEL) as SocialJob[]).map((j) => <option key={j} value={j}>{JOB_LABEL[j].split(' (')[0]}</option>)}
                  </select>
                  <select value={m.role} disabled={last} title={last ? 'A project needs someone who runs it' : undefined} onChange={(e) => void run(() => socialApi.updateMember(project.slug, m.id, { role: e.target.value as SocialRole }))} aria-label={`Role of ${m.name}`} className={cn(fieldBare, 'h-8 w-auto text-[12.5px] px-3')}>
                    {(Object.keys(ROLE_LABEL) as SocialRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </select>
                  <button type="button" disabled={last} onClick={() => { if (window.confirm(`Take ${m.name} off ${project.name}?`)) void run(() => socialApi.removeMember(project.slug, m.id), `${m.name} taken off the project`) }} aria-label={`Remove ${m.name}`} title={last ? 'A project needs someone who runs it' : 'Take off the project'} className="rounded-btn p-1.5 text-ink-faint hover:bg-slate-100 hover:text-danger-ink disabled:opacity-40"><X size={15} /></button>
                </>
              ) : <span className="text-[12px] text-ink-muted">{JOB_LABEL[m.job].split(' (')[0]} · {ROLE_LABEL[m.role]}</span>}
            </div>
          )
        })}
        {!project.members.length && <p className="py-3 text-body-sm text-ink-muted">Nobody is in the team yet.</p>}
      </div>
      <p className="mt-2 text-body-sm text-ink-muted">Marketing team leads and Super Admins run every social project without being added. A designer from another department sees only the projects they are added to.</p>
    </Card>
  )
}

function Accounts({ project, can, run }: { project: Project; can: boolean; run: Run }) {
  const [platform, setPlatform] = useState<string>('INSTAGRAM')
  const [handle, setHandle] = useState('')
  const [url, setUrl] = useState('')
  const ok = (handle.trim() || url.trim()) && (!url.trim() || /^https?:\/\/\S+$/i.test(url.trim()))
  return (
    <Card title="Accounts" subtitle="Where this project posts, and what its growth is counted for">
      <div className="divide-y divide-line">
        {project.accounts.map((a) => (
          <div key={a.id} className={cn('flex items-center gap-2.5 py-2', a.status === 'ARCHIVED' && 'opacity-60')}>
            <NetworkMark platform={a.platform} size={28} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-body-md font-medium text-ink">{a.handle || networkLabel(a.platform)}</p>
              <p className="truncate text-[11.5px] text-ink-muted">{networkLabel(a.platform)}{a.url && <> · <a href={a.url} target="_blank" rel="noreferrer noopener" className="text-primary-ink hover:underline">open</a></>}</p>
            </div>
            {can && !project.archived ? (
              <select value={a.status} onChange={(e) => void run(() => socialApi.updateAccount(a.id, { status: e.target.value as 'ACTIVE' | 'PAUSED' | 'ARCHIVED' }))} aria-label={`Status of ${a.handle || networkLabel(a.platform)}`} className={cn(fieldBare, 'h-8 w-auto text-[12.5px] px-3')}>
                <option value="ACTIVE">In use</option><option value="PAUSED">Paused</option><option value="ARCHIVED">Not used any more</option>
              </select>
            ) : <span className="text-[12px] text-ink-muted">{a.status === 'ACTIVE' ? 'In use' : a.status === 'PAUSED' ? 'Paused' : 'Not used'}</span>}
          </div>
        ))}
        {!project.accounts.length && <p className="py-3 text-body-sm text-ink-muted">No account yet. Add the project&apos;s Instagram, Facebook, LinkedIn and the others it posts on.</p>}
      </div>
      {can && !project.archived && (
        <form className="mt-3 grid gap-2 sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1.2fr)_auto]" onSubmit={(e) => {
          e.preventDefault()
          if (!ok) return
          void run(() => socialApi.addAccount(project.slug, { platform, handle: handle.trim() || null, url: url.trim() || null }), 'Account added').then((p) => { if (p) { setHandle(''); setUrl('') } })
        }}>
          <select value={platform} onChange={(e) => setPlatform(e.target.value)} aria-label="Network" className={fieldCls}>{PLATFORMS.map((p) => <option key={p} value={p}>{networkLabel(p)}</option>)}</select>
          <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@name" aria-label="Account name" maxLength={120} className={fieldCls} />
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link — https://" aria-label="Link to the account" maxLength={500} className={fieldCls} />
          <Button type="submit" disabled={!ok} leadingIcon={<Plus size={14} />}>Add</Button>
        </form>
      )}
    </Card>
  )
}

function Pillars({ project, can, canAdd, run }: { project: Project; can: boolean; canAdd: boolean; run: Run }) {
  const [name, setName] = useState('')
  const [color, setColor] = useState<string>('blue')
  return (
    <Card title="Content pillars" subtitle="The themes the posts are sorted by: education, proof, offers, people…">
      <div className="flex flex-wrap gap-2">
        {project.pillars.map((p) => (
          <span key={p.id} className={cn('inline-flex items-center gap-1.5 rounded-full py-0.5 pl-2.5 pr-1 text-[12.5px] font-medium', (HUE_CHIP[p.color] ?? HUE_CHIP.blue).chip)}>
            {p.name}<span className="tabular-nums opacity-70">{p.posts}</span>
            {can && !project.archived
              ? <button type="button" onClick={() => { if (!p.posts || window.confirm(`Remove the pillar ${p.name}? Its ${p.posts} post${p.posts === 1 ? '' : 's'} stay, without a pillar.`)) void run(() => socialApi.removePillar(p.id)) }} aria-label={`Remove ${p.name}`} className="rounded-full p-0.5 hover:bg-ink/10"><X size={12} /></button>
              : <span className="w-1" />}
          </span>
        ))}
        {!project.pillars.length && <p className="text-body-sm text-ink-muted">No pillars yet. They are optional: add a few to see which themes the project posts about.</p>}
      </div>
      {canAdd && !project.archived && (
        <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; void run(() => socialApi.addPillar(project.slug, { name: name.trim(), color })).then((p) => { if (p) setName('') }) }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New pillar" aria-label="New pillar" maxLength={40} className={cn(fieldBare, 'h-9 w-48 px-3 text-body-md')} />
          <span className="flex items-center gap-1" role="radiogroup" aria-label="Colour">
            {PILLAR_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c} onClick={() => setColor(c)} className={cn('h-5 w-5 rounded-full ring-offset-2 ring-offset-card', HUE_CHIP[c].dot, color === c && 'ring-2 ring-ink')} />)}
          </span>
          <Button type="submit" size="sm" variant="secondary" disabled={!name.trim()} leadingIcon={<Plus size={14} />}>Add</Button>
        </form>
      )}
    </Card>
  )
}
