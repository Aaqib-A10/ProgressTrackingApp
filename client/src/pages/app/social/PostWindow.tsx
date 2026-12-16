import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BookmarkPlus, Copy, ExternalLink, ListPlus, Trash2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { FORMATS, socialApi, type PostDetail, type PostInput, type Project, type Step, type TargetOptions } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { TimeRows, postTime } from '../../../components/time/TimeTracking'
import { FORMAT_LABEL, NetworkMark, STAGE_META, StageChip, Tabs, eventText, fieldBare, networkLabel, when } from './socialUi'
import { StepButtons, StepDialog } from './StageActions'
import { Creative } from './PostMedia'
import { HowItGoesOut, Numbers, tidy } from './PostOut'
import { Thread } from './PostThread'
import { CaptionTools, addTags } from './ComposerTools'

/**
 * One post, opened: its words (with a count against each network's limit and, where wanted, words
 * of its own for one account), the accounts it goes to and how it goes out to each (PostOut.tsx), the
 * brief and the creative round by round (PostMedia.tsx), the comments, the history, and its numbers
 * once it is live. The steps are the buttons at the top.
 */

type Draft = { title: string; format: PostDetail['format']; caption: string; hashtags: string; firstComment: string; link: string; pillarId: string; accountIds: string[]; captions: Record<string, string>; options: Record<string, TargetOptions>; autos: Record<string, boolean> }

const draftOf = (p: PostDetail): Draft => ({
  title: p.title, format: p.format, caption: p.caption ?? '', hashtags: p.hashtags ?? '', firstComment: p.firstComment ?? '', link: p.link ?? '', pillarId: p.pillar?.id ?? '',
  accountIds: p.targets.map((t) => t.profileId),
  captions: Object.fromEntries(p.targets.filter((t) => t.caption).map((t) => [t.profileId, t.caption as string])),
  options: Object.fromEntries(p.targets.map((t) => [t.profileId, tidy(t.options)])),
  autos: Object.fromEntries(p.targets.map((t) => [t.profileId, t.auto])),
})
/** Compared without the order of the keys: an option set and taken back is no change. */
const flat = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x))
const clean = (d: Draft): Draft => ({ ...d, options: Object.fromEntries(d.accountIds.map((id) => [id, tidy(d.options[id])])), autos: Object.fromEntries(d.accountIds.filter((id) => id in d.autos).map((id) => [id, d.autos[id]])) })
const same = (a: Draft, b: Draft) => flat(clean(a)) === flat(clean(b))
/** The post changed on the server (a file, a step, Metriq posting it): what was typed here and not saved stays, the rest follows the post. */
const rebase = (d: Draft, was: Draft, now: Draft): Draft => Object.fromEntries((Object.keys(now) as (keyof Draft)[]).map((k) => [k, flat(d[k]) === flat(was[k]) ? now[k] : d[k]])) as unknown as Draft
const tagsIn = (s: string) => (s.match(/#[^\s#]+/g) ?? []).length
const Label = ({ children, hint }: { children: React.ReactNode; hint?: React.ReactNode }) => (
  <span className="mb-1 flex items-baseline justify-between gap-2 text-body-sm font-medium text-ink">{children}{hint && <span className="text-[11.5px] font-normal text-ink-muted">{hint}</span>}</span>
)

export function PostWindow({ postId, project: given, onClose, onChanged, onOpen }: { postId: string; project?: Project | null; onClose: () => void; onChanged: () => void; /** Open another post in this window's place (the copy, after Duplicate). */ onOpen?: (id: string) => void }) {
  const { addToast } = useToast()
  const [post, setPost] = useState<PostDetail | null>(null)
  const [project, setProject] = useState<Project | null>(given ?? null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [failed, setFailed] = useState('')
  const [saving, setSaving] = useState(false)
  const [step, setStep] = useState<Step | null>(null)
  const [side, setSide] = useState<'comments' | 'history'>('comments')
  const [words, setWords] = useState<string>('all')
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [tplName, setTplName] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const captionBox = useRef<HTMLTextAreaElement>(null)
  const timeSource = useMemo(() => postTime(postId), [postId])
  const touched = useRef(false)
  const shown = useRef<PostDetail | null>(null)
  shown.current = post

  // Counts what was put on screen: an answer asked for before a save and arriving after it is older than the screen, and is dropped.
  const version = useRef(0)
  const take = useCallback((p: PostDetail) => { version.current++; setPost(p); setDraft(draftOf(p)) }, [])
  const changed = useCallback((p: PostDetail) => {
    version.current++
    const was = shown.current
    setDraft((d) => (d && was ? rebase(d, draftOf(was), draftOf(p)) : draftOf(p)))
    setPost(p)
    touched.current = true
  }, [])
  useEffect(() => {
    let on = true
    setPost(null)
    setFailed('')
    socialApi.post(postId).then(async (r) => {
      if (!on) return
      take(r.post)
      if (!given || given.slug !== r.post.project.slug) {
        const pr = await socialApi.project(r.post.project.slug)
        if (on) setProject(pr.project)
      }
    }).catch((e) => { if (on) setFailed(errMsg(e, 'Could not open the post')) })
    return () => { on = false }
  }, [postId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (given) setProject(given) }, [given])
  // While Metriq is posting it, the window follows along (nothing typed here is thrown away: only what is saved is read again).
  // "Being posted" and "waits" both count: a post sent now waits a moment before it is picked up, and a video goes
  // back to waiting between its steps. A post that waits for a later day is left alone until its time is near.
  const sending = !!post?.targets.some((t) => t.state === 'SENDING' || t.state === 'WAITING')
  useEffect(() => {
    if (!sending) return
    let asked = 0
    const timer = window.setInterval(() => {
      const p = shown.current
      if (!p || p.archived) return
      const busy = p.targets.some((t) => t.state === 'SENDING')
      const over = p.scheduledAt ? Date.now() - new Date(p.scheduledAt).getTime() : -Infinity
      const due = !p.changedAfterApproval && over >= -90_000 && p.targets.some((t) => t.state === 'WAITING')
      if (!busy && !due) return
      // Every 5 seconds while it is going out. A post that still waits long after its time (posting was switched
      // off, the server is behind) is looked at once a minute, and after 4 hours not at all: by then it was given up.
      if (!busy && (over > 4 * 3600_000 || (over > 10 * 60_000 && Date.now() - asked < 60_000))) return
      asked = Date.now()
      const v = version.current
      socialApi.post(postId).then((r) => { if (version.current === v) changed(r.post) }).catch(() => undefined)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [sending, postId, changed])

  const dirty = !!post && !!draft && !same(draft, draftOf(post))
  const canEdit = !!post?.canEdit
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d))

  async function save(): Promise<PostDetail | null> {
    if (!post || !draft) return post
    if (!dirty) return post
    if (!draft.title.trim()) { addToast({ type: 'error', message: 'Give the post a title' }); return null }
    setSaving(true)
    try {
      const body: PostInput = {
        title: draft.title.trim(), format: draft.format, caption: draft.caption || null, hashtags: draft.hashtags || null, firstComment: draft.firstComment || null,
        link: draft.link.trim() || null, pillarId: draft.pillarId || null, accountIds: draft.accountIds,
        captions: Object.fromEntries(draft.accountIds.map((id) => [id, draft.captions[id] || null])),
      }
      // What an account gets of its own and who posts it: sent only where it was changed here.
      const was = draftOf(post)
      const options = Object.fromEntries(draft.accountIds.filter((id) => flat(tidy(draft.options[id])) !== flat(was.options[id] ?? {})).map((id) => [id, tidy(draft.options[id])]))
      const autos = Object.fromEntries(draft.accountIds.filter((id) => id in draft.autos && draft.autos[id] !== was.autos[id]).map((id) => [id, draft.autos[id]]))
      if (Object.keys(options).length) body.options = options
      if (Object.keys(autos).length) body.autos = autos
      const r = await socialApi.updatePost(post.id, body)
      take(r.post)
      touched.current = true
      return r.post
    } catch (e) {
      addToast({ type: 'error', message: errMsg(e, 'Could not save') })
      return null
    } finally {
      setSaving(false)
    }
  }

  function close() {
    if (dirty && !window.confirm('Close without saving what you changed?')) return
    if (touched.current) onChanged()
    onClose()
  }
  /** One of "Add to queue" and "Save as template" is on its way (a ref: state is not there yet on a second press). */
  const going = useRef(false)
  /** A step is taken on what is saved: what is on screen is saved first. */
  async function startStep(s: Step) {
    if (dirty && !(await save())) return
    setStep(s)
  }
  /** "Add to queue": the post goes on the project's next free posting time. */
  async function queueIt() {
    // Taken before the first wait: a second press while the post is still being saved does nothing.
    if (working || going.current) return
    going.current = true
    setWorking(true)
    try {
      if ((dirty && !(await save())) || !post) return
      const r = await socialApi.queuePost(post.id)
      changed(r.post)
      addToast({ type: 'success', message: r.post.scheduledAt ? `On the next free posting time: ${when(r.post.scheduledAt)}` : 'Added to the queue' })
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not add it to the queue') }) } finally { going.current = false; setWorking(false) }
  }
  async function keepAsTemplate() {
    const name = (tplName ?? '').trim()
    if (!name || working || going.current) return
    going.current = true
    setWorking(true)
    try {
      if ((dirty && !(await save())) || !post) return
      await socialApi.saveAsTemplate(post.id, name)
      setTplName(null)
      addToast({ type: 'success', message: `Kept as the template "${name}": start new posts from it on the Templates screen` })
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not keep it as a template') }) } finally { going.current = false; setWorking(false) }
  }
  /** Text put in where the cursor is, in the caption that is on screen (the shared one, or one account's own). */
  function intoCaption(text: string) {
    if (!draft) return
    const own = words !== 'all' && draft.accountIds.includes(words)
    const cur = own ? draft.captions[words] ?? '' : draft.caption
    const el = captionBox.current
    const from = el?.selectionStart ?? cur.length
    const to = el?.selectionEnd ?? cur.length
    const next = (cur.slice(0, from) + text + cur.slice(to)).slice(0, 40000)
    if (own) set('captions', { ...draft.captions, [words]: next }); else set('caption', next)
    window.requestAnimationFrame(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = Math.min(next.length, from + text.length) } })
  }

  const accounts = project?.accounts.filter((a) => a.status !== 'ARCHIVED' || draft?.accountIds.includes(a.id)) ?? []
  const picked = useMemo(() => accounts.filter((a) => draft?.accountIds.includes(a.id)), [accounts, draft?.accountIds])
  const networks = project?.networks ?? {}
  const textFor = (accountId: string) => {
    const own = draft?.captions[accountId]
    const base = own && own.trim() ? own : draft?.caption ?? ''
    return draft?.hashtags.trim() ? `${base}${base ? '\n\n' : ''}${draft.hashtags}` : base
  }
  const tagCount = draft ? tagsIn(`${draft.caption} ${draft.hashtags}`) : 0
  const tagLimit = picked.map((a) => networks[a.platform]?.hashtags).filter((n): n is number => n != null).sort((a, b) => a - b)[0]

  const title = post ? (
    <span className="flex min-w-0 items-center gap-2">
      <span className="truncate">{post.project.name}</span>
      <StageChip stage={post.stage} />
      {post.archived && <span className="rounded-full bg-slate-500/10 px-2 py-px text-[11px] font-medium text-ink-muted">Archived</span>}
    </span>
  ) : 'Post'

  return (
    <>
      <Modal open onClose={close} title={title} size="xl"
        footer={post && draft ? (
          <div className="flex w-full flex-wrap items-center gap-2">
            {canEdit && !post.archived && (
              <>
                <Button variant="ghost" size="sm" leadingIcon={<Copy size={14} />} onClick={async () => {
                  try { const r = await socialApi.duplicatePost(post.id); touched.current = true; addToast({ type: 'success', message: 'A copy is in Draft: this is the copy' }); onChanged(); touched.current = false; if (onOpen) onOpen(r.post.id); else take(r.post) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
                }}>Duplicate</Button>
                {confirmArchive
                  ? <span className="inline-flex items-center gap-1.5 text-body-sm text-ink-muted">Archive this post?
                    <Button variant="danger" size="sm" onClick={async () => { try { await socialApi.archivePost(post.id); addToast({ type: 'success', message: 'Post archived' }); onChanged(); onClose() } catch (e) { addToast({ type: 'error', message: errMsg(e) }); setConfirmArchive(false) } }}>Archive</Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmArchive(false)}>Keep</Button></span>
                  : <Button variant="ghost" size="sm" leadingIcon={<Trash2 size={14} />} onClick={() => setConfirmArchive(true)}>Archive</Button>}
                {tplName == null
                  ? <Button variant="ghost" size="sm" leadingIcon={<BookmarkPlus size={14} />} onClick={() => setTplName(draft.title)}>Save as template</Button>
                  : <form className="inline-flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void keepAsTemplate() }}>
                    <input autoFocus value={tplName} onChange={(e) => setTplName(e.target.value)} maxLength={120} placeholder="Name of the template" aria-label="Name of the template" className={cn(fieldBare, 'h-7 w-44 px-2 text-[12.5px]')} />
                    <Button size="sm" type="submit" disabled={!tplName.trim() || working}>Keep</Button>
                    <Button variant="ghost" size="sm" type="button" onClick={() => setTplName(null)}>Cancel</Button></form>}
              </>
            )}
            {post.archived && post.steps.length === 0 && project?.me.works && (project.me.manages || post.stage === 'DRAFT') && (
              <Button variant="secondary" size="sm" onClick={async () => { try { const r = await socialApi.restorePost(post.id); changed(r.post); addToast({ type: 'success', message: 'Post brought back' }) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }}>Bring back</Button>
            )}
            <span className="ml-auto flex items-center gap-2">
              {dirty && <span className="text-body-sm text-ink-muted">Not saved yet</span>}
              <Button variant="secondary" onClick={close}>Close</Button>
              {canEdit && <Button disabled={!dirty || saving} onClick={() => { void save().then((p) => { if (p) addToast({ type: 'success', message: 'Saved' }) }) }}>{saving ? 'Saving…' : 'Save'}</Button>}
            </span>
          </div>
        ) : undefined}>
        {failed ? <p className="py-10 text-center text-body-md text-danger-ink">{failed}</p>
          : !post || !draft || !project ? <div className="space-y-3 py-2"><div className="skeleton h-9 w-2/3" /><div className="skeleton h-40 w-full" /><div className="skeleton h-24 w-full" /></div>
          : (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
              {/* ---- The words ---- */}
              <div className="min-w-0 space-y-3.5">
                {post.stage === 'CHANGES' && post.changesNote && (
                  <div className="flex gap-2 rounded-btn border border-red-ring bg-red-subtle px-3 py-2 text-body-md text-red-ink"><AlertTriangle size={16} className="mt-0.5 shrink-0" /><span><b className="font-semibold">Changes needed:</b> {post.changesNote}</span></div>
                )}
                {post.changedAfterApproval && (
                  <div className="flex gap-2 rounded-btn border border-yellow-ring bg-yellow-subtle px-3 py-2 text-body-md text-yellow-ink"><AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>Changed after {post.approvedBy?.name ?? 'someone'} approved it. It needs to be approved again.</span></div>
                )}
                <input value={draft.title} onChange={(e) => set('title', e.target.value)} disabled={!canEdit} maxLength={140} aria-label="Title" placeholder="What is this post about?"
                  className="w-full rounded-btn border border-transparent bg-transparent px-1 py-1 text-[18px] font-semibold tracking-[-0.01em] text-ink hover:border-line focus:border-primary focus:outline-none disabled:hover:border-transparent" />

                <div>
                  <Label hint={picked.length ? `${picked.length} of ${accounts.length}` : undefined}>Goes to</Label>
                  {accounts.length === 0 ? <p className="text-body-sm text-ink-muted">This project has no account yet. Add its Instagram, Facebook or other accounts in Settings.</p> : (
                    <div className="flex flex-wrap gap-1.5">
                      {accounts.map((a) => {
                        const on = draft.accountIds.includes(a.id)
                        return (
                          <button key={a.id} type="button" disabled={!canEdit} aria-pressed={on}
                            onClick={() => { set('accountIds', on ? draft.accountIds.filter((x) => x !== a.id) : [...draft.accountIds, a.id]); if (on && words === a.id) setWords('all') }}
                            className={cn('inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-[12.5px] font-medium transition-colors', on ? 'border-primary/40 bg-primary/10 text-ink' : 'border-line bg-card text-ink-muted hover:border-line-strong', !canEdit && 'cursor-default')}>
                            <NetworkMark platform={a.platform} size={20} className="rounded-full" />{a.handle || networkLabel(a.platform)}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-body-sm font-medium text-ink">Caption</span>
                    {picked.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Words for">
                        {[{ id: 'all', label: 'Everywhere', platform: '' }, ...picked.map((a) => ({ id: a.id, label: a.handle || networkLabel(a.platform), platform: a.platform }))].map((t) => (
                          <button key={t.id} type="button" role="tab" aria-selected={words === t.id} onClick={() => setWords(t.id)} title={t.id === 'all' ? 'The words every account gets' : `Words of its own for ${t.label}`}
                            className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium', words === t.id ? 'bg-primary/10 text-primary-ink' : 'text-ink-muted hover:bg-slate-100')}>
                            {t.platform && <NetworkMark platform={t.platform} size={14} />}{t.label}{t.id !== 'all' && draft.captions[t.id]?.trim() && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {words === 'all' || !draft.accountIds.includes(words)
                    ? <textarea ref={captionBox} value={draft.caption} onChange={(e) => set('caption', e.target.value)} disabled={!canEdit} rows={7} maxLength={40000} placeholder="Write the caption" className={cn(fieldCls, 'h-auto resize-y py-2 leading-[1.5]')} />
                    : <textarea ref={captionBox} value={draft.captions[words] ?? ''} onChange={(e) => set('captions', { ...draft.captions, [words]: e.target.value })} disabled={!canEdit} rows={7} maxLength={40000}
                      placeholder={draft.caption ? `Leave empty to use the shared caption:\n\n${draft.caption.slice(0, 400)}` : 'Words only this account gets'} className={cn(fieldCls, 'h-auto resize-y py-2 leading-[1.5]')} />}
                  {picked.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {picked.map((a) => {
                        const limit = networks[a.platform]?.caption ?? null
                        const n = [...textFor(a.id)].length
                        const over = limit != null && n > limit
                        return (
                          <span key={a.id} title={limit != null ? `${networkLabel(a.platform)} takes ${limit.toLocaleString()} characters (caption and hashtags together)` : networkLabel(a.platform)}
                            className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-px text-[11.5px] tabular-nums', over ? 'bg-danger/10 font-medium text-danger-ink' : 'bg-slate-100 text-ink-muted')}>
                            <NetworkMark platform={a.platform} size={14} />{n.toLocaleString()}{limit != null && ` / ${limit.toLocaleString()}`}{over && ` · ${(n - limit).toLocaleString()} too long`}
                          </span>
                        )
                      })}
                    </div>
                  )}
                  {canEdit && !post.archived && <div className="mt-1.5"><CaptionTools slug={project.slug} onText={intoCaption} onTags={(tags) => set('hashtags', addTags(draft.hashtags, tags).slice(0, 2000))} /></div>}
                  {Object.keys(post.vars).length > 0 && /\{\{\s*[\w-]+\s*\}\}/.test(`${draft.caption} ${draft.firstComment}`) && <p className="mt-1 text-[11.5px] text-ink-muted">A {'{{name}}'} goes out as the text the project keeps under that name.</p>}
                </div>

                <label className="block">
                  <Label hint={tagCount ? `${tagCount} hashtag${tagCount === 1 ? '' : 's'}${tagLimit != null && tagCount > tagLimit ? ` · more than ${tagLimit} rarely helps here` : ''}` : undefined}>Hashtags</Label>
                  <textarea value={draft.hashtags} onChange={(e) => set('hashtags', e.target.value)} disabled={!canEdit} rows={2} maxLength={2000} placeholder="#itad #recycling" className={cn(fieldCls, 'h-auto resize-y py-2')} />
                </label>
                <label className="block">
                  <Label hint="Posted as the first comment, e.g. the link or more hashtags">First comment</Label>
                  <textarea value={draft.firstComment} onChange={(e) => set('firstComment', e.target.value)} disabled={!canEdit} rows={2} maxLength={8000} className={cn(fieldCls, 'h-auto resize-y py-2')} />
                </label>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block">
                    <Label>Format</Label>
                    <select value={draft.format} onChange={(e) => set('format', e.target.value as Draft['format'])} disabled={!canEdit} className={fieldCls}>{FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select>
                  </label>
                  <label className="block">
                    <Label>Pillar</Label>
                    <select value={draft.pillarId} onChange={(e) => set('pillarId', e.target.value)} disabled={!canEdit} className={fieldCls}><option value="">None</option>{project.pillars.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                  </label>
                  <label className="block">
                    <Label>Link in the post</Label>
                    <input value={draft.link} onChange={(e) => set('link', e.target.value)} disabled={!canEdit} maxLength={1000} placeholder="https://" className={fieldCls} />
                  </label>
                </div>

                <HowItGoesOut post={post} project={project} accounts={picked} format={draft.format} options={draft.options} autos={draft.autos} dirty={dirty} canEdit={canEdit && !post.archived}
                  onOptions={(id, o) => set('options', { ...draft.options, [id]: o })} onAuto={(id, v) => set('autos', { ...draft.autos, [id]: v })} onChanged={changed} />

                {post.stage === 'PUBLISHED' && post.targets.length > 0 && <Numbers post={post} canEdit={canEdit} onSaved={changed} />}
              </div>

              {/* ---- The work ---- */}
              <div className="min-w-0 space-y-4">
                <div className="rounded-card border border-line bg-slate-50/60 p-3">
                  <p className="mb-2 text-[11.5px] font-medium uppercase tracking-wide text-ink-faint">{STAGE_META[post.stage].hint}</p>
                  <StepButtons post={post} meId={project.me.id} onStep={(s) => void startStep(s)} />
                  {post.stage === 'APPROVED' && post.steps.includes('SCHEDULE') && !post.changedAfterApproval && (
                    <div className="mt-1.5"><Button size="sm" variant="ghost" leadingIcon={<ListPlus size={14} />} disabled={working} onClick={() => void queueIt()} title="Schedules it on the project's next free posting time (Posting Schedule)">Add to queue</Button></div>
                  )}
                  {!post.steps.length && <p className="text-body-sm text-ink-muted">{post.archived ? 'This post is archived.' : post.stage === 'REVIEW' && post.reviewer ? `Waiting for ${post.reviewer.name}.` : 'Nothing for you to do here right now.'}</p>}
                  <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-body-sm">
                    <Who label="Writer" person={post.owner} />
                    <Who label="Designer" person={post.designer} extra={post.designer ? (post.designReadyAt ? `ready ${fmtAgo(post.designReadyAt)}` : post.designDueAt ? `due ${when(post.designDueAt)}` : 'working on it') : undefined} late={!!post.designer && !post.designReadyAt && !!post.designDueAt && new Date(post.designDueAt) < new Date()} />
                    {post.stage === 'REVIEW' && <Who label="Waiting for" person={post.reviewer} none="Whoever runs the project" extra={post.sentAt ? `sent ${fmtAgo(post.sentAt)}` : undefined} />}
                    {post.approvedBy && <Who label="Approved by" person={post.approvedBy} extra={post.approvedAt ? fmtAgo(post.approvedAt) : undefined} />}
                    {post.scheduledAt && post.stage !== 'PUBLISHED' && <><dt className="text-ink-muted">Goes out</dt><dd className="text-ink">{when(post.scheduledAt)}</dd></>}
                    {post.publishedAt && <><dt className="text-ink-muted">Went out</dt><dd className="text-ink">{when(post.publishedAt)}</dd></>}
                    <TimeRows source={timeSource} canEdit={!post.archived} dtCls="self-center text-ink-muted" fieldClassName={cn(fieldBare, 'h-7 px-2 text-[12.5px]')} />
                  </dl>
                </div>

                {(post.brief || post.briefSize || post.briefLink) && (
                  <div>
                    <p className="mb-1 text-body-sm font-medium text-ink">Brief for the designer</p>
                    <div className="space-y-1 rounded-btn border border-line px-3 py-2 text-body-md text-ink">
                      {post.brief && <p className="whitespace-pre-wrap">{post.brief}</p>}
                      {post.briefSize && <p className="text-body-sm text-ink-muted">Size: {post.briefSize}</p>}
                      {post.briefLink && <a href={post.briefLink} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-body-sm text-primary-ink hover:underline"><ExternalLink size={12} /> Reference</a>}
                    </div>
                  </div>
                )}

                <Creative post={post} canEdit={canEdit && !post.archived} onChanged={changed} />

                <div>
                  <Tabs label="Comments and history" value={side} onChange={setSide} options={[{ value: 'comments', label: 'Comments', count: post.thread.length }, { value: 'history', label: 'History' }]} />
                  {side === 'comments' ? <Thread post={post} project={project} onChanged={changed} /> : (
                    <ol className="mt-2 space-y-2">
                      {post.history.map((h) => (
                        <li key={h.id} className="flex gap-2 text-body-sm">
                          <PersonAvatar person={h.actor} size={20} />
                          <span className="min-w-0 flex-1 text-ink"><b className="font-medium">{h.actor.name}</b> <span className="text-ink-muted">{eventText(h)}</span>
                            {h.note && h.type !== 'MOVED' && <span className="mt-0.5 block whitespace-pre-wrap rounded-md bg-slate-100 px-2 py-1 text-ink-muted">{h.note}</span>}
                            <span className="block text-[11px] text-ink-faint">{when(h.at)}</span></span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            </div>
          )}
      </Modal>
      {step && post && project && <StepDialog post={post} step={step} project={project} onClose={() => setStep(null)} onDone={(p) => { setStep(null); changed(p) }} />}
    </>
  )
}

function Who({ label, person, extra, none = 'Nobody yet', late }: { label: string; person: { id: string; name: string } | null; extra?: string; none?: string; late?: boolean }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1.5 text-ink">
        {person ? <><PersonAvatar person={person} size={18} /><span className="truncate">{person.name}</span></> : <span className="text-ink-faint">{none}</span>}
        {extra && <span className={cn('shrink-0 text-[11.5px]', late ? 'font-medium text-danger-ink' : 'text-ink-muted')}>· {late ? `late, ${extra}` : extra}</span>}
      </dd>
    </>
  )
}
