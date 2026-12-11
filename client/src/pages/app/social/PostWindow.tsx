import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, Copy, Download, ExternalLink, FileText, Link2, Trash2, Upload, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { MediaViewer, type MediaItem } from '../../../components/ui/MediaViewer'
import { useToast } from '../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtAgo, fmtBytes } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { FORMATS, assetHref, isPicture, socialApi, type PostAsset, type PostDetail, type PostInput, type PostTarget, type Project, type Step } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { FORMAT_LABEL, NetworkMark, STAGE_META, StageChip, Tabs, accountName, eventText, networkLabel, num, when, fieldBare } from './socialUi'
import { StepButtons, StepDialog } from './StageActions'

/**
 * One post, opened: its words (with a count against each network's limit and, where wanted, words
 * of its own for one account), the accounts it goes to, the brief and the creative round by round,
 * the comments, the history, and its numbers once it is live. The steps are the buttons at the top.
 */

type Draft = { title: string; format: PostDetail['format']; caption: string; hashtags: string; firstComment: string; link: string; pillarId: string; accountIds: string[]; captions: Record<string, string> }

const draftOf = (p: PostDetail): Draft => ({
  title: p.title, format: p.format, caption: p.caption ?? '', hashtags: p.hashtags ?? '', firstComment: p.firstComment ?? '', link: p.link ?? '', pillarId: p.pillar?.id ?? '',
  accountIds: p.targets.map((t) => t.profileId),
  captions: Object.fromEntries(p.targets.filter((t) => t.caption).map((t) => [t.profileId, t.caption as string])),
})
const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b)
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
  const touched = useRef(false)

  const take = useCallback((p: PostDetail) => { setPost(p); setDraft(draftOf(p)) }, [])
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
  const changed = (p: PostDetail) => { take(p); touched.current = true }
  /** A step is taken on what is saved: what is on screen is saved first. */
  async function startStep(s: Step) {
    if (dirty && !(await save())) return
    setStep(s)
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
                    ? <textarea value={draft.caption} onChange={(e) => set('caption', e.target.value)} disabled={!canEdit} rows={7} maxLength={40000} placeholder="Write the caption" className={cn(fieldCls, 'h-auto resize-y py-2 leading-[1.5]')} />
                    : <textarea value={draft.captions[words] ?? ''} onChange={(e) => set('captions', { ...draft.captions, [words]: e.target.value })} disabled={!canEdit} rows={7} maxLength={40000}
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

                {post.stage === 'PUBLISHED' && post.targets.length > 0 && <Numbers post={post} canEdit={canEdit} onSaved={changed} />}
              </div>

              {/* ---- The work ---- */}
              <div className="min-w-0 space-y-4">
                <div className="rounded-card border border-line bg-slate-50/60 p-3">
                  <p className="mb-2 text-[11.5px] font-medium uppercase tracking-wide text-ink-faint">{STAGE_META[post.stage].hint}</p>
                  <StepButtons post={post} meId={project.me.id} onStep={(s) => void startStep(s)} />
                  {!post.steps.length && <p className="text-body-sm text-ink-muted">{post.archived ? 'This post is archived.' : post.stage === 'REVIEW' && post.reviewer ? `Waiting for ${post.reviewer.name}.` : 'Nothing for you to do here right now.'}</p>}
                  <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-body-sm">
                    <Who label="Writer" person={post.owner} />
                    <Who label="Designer" person={post.designer} extra={post.designer ? (post.designReadyAt ? `ready ${fmtAgo(post.designReadyAt)}` : post.designDueAt ? `due ${when(post.designDueAt)}` : 'working on it') : undefined} late={!!post.designer && !post.designReadyAt && !!post.designDueAt && new Date(post.designDueAt) < new Date()} />
                    {post.stage === 'REVIEW' && <Who label="Waiting for" person={post.reviewer} none="Whoever runs the project" extra={post.sentAt ? `sent ${fmtAgo(post.sentAt)}` : undefined} />}
                    {post.approvedBy && <Who label="Approved by" person={post.approvedBy} extra={post.approvedAt ? fmtAgo(post.approvedAt) : undefined} />}
                    {post.scheduledAt && post.stage !== 'PUBLISHED' && <><dt className="text-ink-muted">Goes out</dt><dd className="text-ink">{when(post.scheduledAt)}</dd></>}
                    {post.publishedAt && <><dt className="text-ink-muted">Went out</dt><dd className="text-ink">{when(post.publishedAt)}</dd></>}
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

// ---------- The creative, round by round ----------

function Creative({ post, canEdit, onChanged }: { post: PostDetail; canEdit: boolean; onChanged: (p: PostDetail) => void }) {
  const { addToast } = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  const [view, setView] = useState<MediaItem | null>(null)
  const current = Math.max(post.round, 1)
  const rounds = [...new Set(post.assets.map((a) => a.round))].sort((a, b) => b - a)
  if (!rounds.includes(current)) rounds.unshift(current)

  async function upload(files: FileList | null) {
    if (!files?.length) return
    setBusy(true)
    let last: PostDetail | null = null
    try {
      for (const f of Array.from(files)) {
        if (f.size > 25 * 1024 * 1024) { addToast({ type: 'error', message: `${f.name} is larger than 25 MB: add a link to where it is kept instead` }); continue }
        last = (await socialApi.uploadAsset(post.id, f)).post
      }
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not upload') }) } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
      if (last) onChanged(last)
    }
  }
  const act = async (fn: () => Promise<{ post: PostDetail }>) => { try { onChanged((await fn()).post) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }
  const move = (list: PostAsset[], i: number, by: number) => {
    const ids = list.map((a) => a.id)
    const j = i + by
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    void act(() => socialApi.orderAssets(post.id, ids))
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-body-sm font-medium text-ink">Creative</p>
        {canEdit && (
          <span className="flex items-center gap-1">
            <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
            <Button size="sm" variant="secondary" leadingIcon={<Upload size={13} />} disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Add files'}</Button>
            <Button size="sm" variant="ghost" leadingIcon={<Link2 size={13} />} onClick={() => setLink(link == null ? '' : null)}>Add a link</Button>
          </span>
        )}
      </div>
      {link != null && (
        <form className="mb-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (!link.trim()) return; void act(() => socialApi.addLink(post.id, link.trim())).then(() => setLink(null)) }}>
          <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="Figma, Canva or Drive link — https://" aria-label="Link to the creative" className={cn(fieldBare, 'h-8 w-full text-[13px] px-3')} />
          <Button size="sm" type="submit" disabled={!/^https?:\/\/\S+$/i.test(link.trim())}>Add</Button>
        </form>
      )}
      {rounds.map((r) => {
        const list = post.assets.filter((a) => a.round === r)
        const now = r === current
        return (
          <div key={r} className={cn('mb-2 rounded-btn border px-2.5 py-2', now ? 'border-line' : 'border-dashed border-line opacity-75')}>
            {(rounds.length > 1 || current > 1) && <p className="mb-1.5 text-[11.5px] font-medium text-ink-muted">Round {r}{now ? ' · current' : ' · earlier'}</p>}
            {!list.length ? <p className="py-3 text-center text-body-sm text-ink-faint">{now && current > 1 ? 'The new creative goes here.' : 'No creative yet. Add the picture, the video or a link to it.'}</p> : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {list.map((a, i) => (
                  <div key={a.id} className="group relative">
                    {isPicture(a) ? (
                      <button type="button" onClick={() => setView({ href: assetHref(a.id), name: a.name, kind: 'image', size: fmtBytes(a.size) })} className="block aspect-square w-full overflow-hidden rounded-md border border-line bg-slate-100" title={a.name}>
                        <img src={`${assetHref(a.id)}?inline=1`} alt={a.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                      </button>
                    ) : (
                      <a href={a.file ? assetHref(a.id) : a.url ?? '#'} target={a.file ? undefined : '_blank'} rel="noreferrer noopener" title={a.name}
                        className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-md border border-line bg-slate-50 px-1.5 text-center text-[11px] text-ink-muted hover:border-line-strong hover:text-ink">
                        {a.file ? <FileText size={18} /> : <ExternalLink size={18} />}<span className="line-clamp-2 break-all">{a.name}</span>{a.file && <span className="inline-flex items-center gap-0.5 text-[10px] text-ink-faint"><Download size={9} />{fmtBytes(a.size)}</span>}
                      </a>
                    )}
                    {canEdit && now && (
                      <span className="absolute inset-x-0.5 top-0.5 flex justify-between opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                        <span className="flex gap-0.5">
                          {list.length > 1 && i > 0 && <IconBtn label="Move earlier" onClick={() => move(list, i, -1)}><ArrowLeft size={11} /></IconBtn>}
                          {list.length > 1 && i < list.length - 1 && <IconBtn label="Move later" onClick={() => move(list, i, 1)}><ArrowRight size={11} /></IconBtn>}
                        </span>
                        <IconBtn label={`Remove ${a.name}`} onClick={() => void act(() => socialApi.removeAsset(a.id))}><X size={11} /></IconBtn>
                      </span>
                    )}
                    {list.length > 1 && now && <span className="absolute bottom-0.5 left-0.5 rounded bg-card/90 px-1 text-[10px] font-medium tabular-nums text-ink-muted">{i + 1}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
      {view && <MediaViewer item={view} onClose={() => setView(null)} />}
    </div>
  )
}

const IconBtn = ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className="rounded bg-card/95 p-1 text-ink-muted shadow-xs ring-1 ring-line hover:text-ink">{children}</button>
)

// ---------- Comments ----------

function Thread({ post, project, onChanged }: { post: PostDetail; project: Project; onChanged: (p: PostDetail) => void }) {
  const { addToast } = useToast()
  const [body, setBody] = useState('')
  const [tell, setTell] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const others = project.approvers.filter((a) => a.id !== project.me.id)
  const nameOf = new Map(project.approvers.map((a) => [a.id, a.name]))

  async function send() {
    if (!body.trim()) return
    setBusy(true)
    try { onChanged((await socialApi.addComment(post.id, body.trim(), tell)).post); setBody(''); setTell([]) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  return (
    <div className="mt-2 space-y-2.5">
      {post.thread.map((c) => (
        <div key={c.id} className="group flex gap-2 text-body-sm">
          <PersonAvatar person={c.author} size={22} />
          <div className="min-w-0 flex-1">
            <p className="text-ink"><b className="font-medium">{c.author.name}</b> <span className="text-[11px] text-ink-faint">{fmtAgo(c.createdAt)}</span>
              {(c.author.id === project.me.id || project.me.manages) && (
                <button type="button" onClick={async () => { try { onChanged((await socialApi.removeComment(c.id)).post) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }} className="ml-1.5 text-[11px] text-ink-faint opacity-0 hover:text-danger-ink focus-visible:opacity-100 group-hover:opacity-100">Remove</button>
              )}</p>
            <p className="whitespace-pre-wrap break-words text-ink">{c.body}</p>
            {c.mentions.length > 0 && <p className="text-[11px] text-ink-faint">Told {c.mentions.map((id) => nameOf.get(id) ?? 'someone').join(', ')}</p>}
          </div>
        </div>
      ))}
      {!post.thread.length && <p className="py-2 text-body-sm text-ink-faint">No comments yet. Ask the designer or the approver something here.</p>}
      {!post.archived && (
        <div className="rounded-btn border border-line p-2 focus-within:border-primary">
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} maxLength={4000} placeholder="Write a comment" aria-label="Write a comment"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send() }} className="w-full resize-y bg-transparent text-body-md text-ink placeholder:text-ink-faint focus:outline-none" />
          <div className="flex flex-wrap items-center gap-1">
            {others.length > 0 && <span className="text-[11.5px] text-ink-muted">Tell</span>}
            {others.slice(0, 8).map((p) => {
              const on = tell.includes(p.id)
              return <button key={p.id} type="button" aria-pressed={on} onClick={() => setTell(on ? tell.filter((x) => x !== p.id) : [...tell, p.id])} className={cn('rounded-full px-2 py-px text-[11.5px] font-medium', on ? 'bg-primary/10 text-primary-ink' : 'bg-slate-100 text-ink-muted hover:text-ink')}>{p.name.split(' ')[0]}</button>
            })}
            <Button size="sm" className="ml-auto" disabled={busy || !body.trim()} onClick={() => void send()}>Comment</Button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- Numbers of a live post ----------

const METRICS = ['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const

function Numbers({ post, canEdit, onSaved }: { post: PostDetail; canEdit: boolean; onSaved: (p: PostDetail) => void }) {
  return (
    <div>
      <p className="mb-1 text-body-sm font-medium text-ink">How it did <span className="font-normal text-ink-muted">· type the numbers from each network</span></p>
      <div className="space-y-2">{post.targets.map((t) => <TargetRow key={t.id} target={t} canEdit={canEdit} onSaved={onSaved} />)}</div>
    </div>
  )
}

function TargetRow({ target, canEdit, onSaved }: { target: PostTarget; canEdit: boolean; onSaved: (p: PostDetail) => void }) {
  const { addToast } = useToast()
  const start = () => ({ publishedUrl: target.publishedUrl ?? '', ...Object.fromEntries(METRICS.map((k) => [k, target[k] == null ? '' : String(target[k])])) }) as Record<string, string>
  const [v, setV] = useState(start)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setV(start()) }, [target]) // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(v) !== JSON.stringify(start())
  async function save() {
    setBusy(true)
    try {
      const body = { publishedUrl: v.publishedUrl.trim() || null, ...Object.fromEntries(METRICS.map((k) => [k, v[k].trim() === '' ? null : Math.max(0, Math.round(Number(v[k])))])) }
      if (METRICS.some((k) => v[k].trim() !== '' && !Number.isFinite(Number(v[k])))) { addToast({ type: 'error', message: 'The numbers have to be whole numbers' }); return }
      onSaved((await socialApi.saveTarget(target.id, body)).post)
      addToast({ type: 'success', message: 'Numbers saved' })
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  return (
    <div className="rounded-btn border border-line p-2.5">
      <div className="mb-2 flex items-center gap-2">
        <NetworkMark platform={target.platform} size={22} live={!!target.publishedUrl} />
        <span className="truncate text-body-md font-medium text-ink">{accountName(target)}</span>
        {target.publishedUrl && <a href={target.publishedUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-body-sm text-primary-ink hover:underline"><ExternalLink size={12} /> Open</a>}
        {target.metricsAt && <span className="ml-auto text-[11px] text-ink-faint">numbers from {fmtAgo(target.metricsAt)}</span>}
      </div>
      {canEdit ? (
        <>
          <input value={v.publishedUrl} onChange={(e) => setV({ ...v, publishedUrl: e.target.value })} placeholder="Link to the post — https://" aria-label="Link to the post" className={cn(fieldBare, 'mb-2 w-full h-8 text-[13px] px-3')} />
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
            {METRICS.map((k) => (
              <label key={k} className="block">
                <span className="mb-0.5 block text-[11px] capitalize text-ink-muted">{k}</span>
                <input inputMode="numeric" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d]/g, '') })} className={cn(fieldBare, 'h-8 w-full px-2 text-[13px] tabular-nums')} />
              </label>
            ))}
          </div>
          {dirty && <div className="mt-2 flex justify-end"><Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save numbers'}</Button></div>}
        </>
      ) : (
        <div className="grid grid-cols-4 gap-1.5 text-body-sm sm:grid-cols-7">{METRICS.map((k) => <div key={k}><span className="block text-[11px] capitalize text-ink-muted">{k}</span><span className="tabular-nums text-ink">{num(target[k])}</span></div>)}</div>
      )}
    </div>
  )
}
