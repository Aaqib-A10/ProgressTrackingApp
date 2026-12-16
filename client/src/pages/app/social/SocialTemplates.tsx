import { useCallback, useEffect, useState } from 'react'
import { Braces, Hash, Images, LayoutTemplate, Pencil, Plus, Trash2, X } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Card } from '../../../components/ui/Card'
import { EmptyState } from '../../../components/ui/EmptyState'
import { Modal } from '../../../components/ui/Modal'
import { useToast } from '../../../components/ui/Toast'
import { fieldCls, fmtAgo } from '../../../components/projects/pmUi'
import { errMsg } from '../../../lib/projectsApi'
import { FORMATS, socialApi, type Format, type MediaItem, type Snippet, type Template } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'
import { FORMAT_LABEL, Tabs } from './socialUi'
import { MediaPicker, MediaThumb, NoProject, PageHead, ProjectSelect, usePickedProject } from './suiteUi'
import { PostWindow } from './PostWindow'

/**
 * /app/social/templates — what a project writes again and again, kept ready: templates (a whole post to start
 * from: words, hashtags, first comment, link and files), hashtag groups (a set of hashtags under a name) and
 * variables (a text under a name, written {{name}} in a caption and filled in when the post goes out).
 */

type Tab = 'templates' | 'hashtags' | 'variables'
const Label = ({ children, hint }: { children: React.ReactNode; hint?: string }) => <span className="mb-1 flex items-baseline justify-between gap-2 text-body-sm font-medium text-ink">{children}{hint && <span className="text-[11.5px] font-normal text-ink-muted">{hint}</span>}</span>

export default function SocialTemplates() {
  const { addToast } = useToast()
  const picked = usePickedProject()
  const { slug, params, set } = picked
  const tab = (['hashtags', 'variables'].includes(params.get('tab') ?? '') ? params.get('tab') : 'templates') as Tab
  const postId = params.get('post')
  const [list, setList] = useState<Template[] | null>(null)
  const [canAdd, setCanAdd] = useState(false)
  const [snips, setSnips] = useState<{ hashtags: Snippet[]; variables: Snippet[]; canEdit: boolean } | null>(null)
  const [edit, setEdit] = useState<Template | 'new' | null>(null)
  const [gone, setGone] = useState<Template | null>(null)
  const [using, setUsing] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const [broken, setBroken] = useState(false)
  const [tick, setTick] = useState(0)
  const load = useCallback(() => setTick((n) => n + 1), [])

  // Another project: nothing of the one before stays on screen, also not a window open on one of its templates.
  useEffect(() => { setList(null); setSnips(null); setEdit(null); setGone(null) }, [slug])
  useEffect(() => {
    if (!slug) return
    let on = true
    setBroken(false)
    Promise.all([socialApi.templates(slug), socialApi.snippets(slug)])
      .then(([t, sn]) => { if (on) { setList(t.templates); setCanAdd(t.canAdd); setSnips(sn) } })
      .catch((e) => { if (on) { setBroken(true); addToast({ type: 'error', message: errMsg(e, 'Could not load the templates') }) } })
    return () => { on = false }
  }, [slug, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(t: Template) {
    if (removing) return
    setRemoving(true)
    try { await socialApi.dropTemplate(t.id); addToast({ type: 'success', message: 'Template removed' }); setGone(null); load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setRemoving(false) }
  }
  async function use(t: Template) {
    if (using) return
    setUsing(t.id)
    try { const r = await socialApi.useTemplate(t.id); addToast({ type: 'success', message: `A new draft from "${t.name}"` }); set({ post: r.post.id }) } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not start a post from it') }) } finally { setUsing(null) }
  }

  return (
    <div className="mx-auto w-full max-w-[1800px] space-y-4">
      <PageHead title="Templates" hint="Posts, hashtags and texts you use again and again, kept ready.">
        <ProjectSelect picked={picked} />
        {tab === 'templates' && canAdd && <Button leadingIcon={<Plus size={16} />} onClick={() => setEdit('new')}>New template</Button>}
      </PageHead>
      {NoProject({ picked }) ?? (broken ? (
        <Card><EmptyState icon={<LayoutTemplate />} title="This could not be read" hint="Metriq got no answer. Check the connection, then try again." action={<Button variant="secondary" onClick={load}>Try again</Button>} /></Card>
      ) : (
        <>
          <Tabs label="What to look at" value={tab} onChange={(t) => set({ tab: t === 'templates' ? null : t })} options={[
            { value: 'templates', label: 'Templates', icon: <LayoutTemplate size={14} />, count: list?.length },
            { value: 'hashtags', label: 'Hashtag groups', icon: <Hash size={14} />, count: snips?.hashtags.length },
            { value: 'variables', label: 'Variables', icon: <Braces size={14} />, count: snips?.variables.length },
          ]} />

          {tab === 'templates' && (!list ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-44 w-full" />)}</div>
            : !list.length ? (
              <Card><EmptyState guide icon={<LayoutTemplate />} title="No templates yet" hint={canAdd ? 'A template is a post to start from: its words, hashtags, first comment, link and files. Make one here, or press "Save as template" on any post.' : 'Nobody has kept a template in this project yet.'}
                action={canAdd ? <Button variant="secondary" leadingIcon={<Plus size={14} />} onClick={() => setEdit('new')}>New template</Button> : undefined} /></Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {list.map((t) => (
                  <article key={t.id} className="flex flex-col rounded-card border border-line bg-card p-3.5 shadow-xs">
                    <header className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-body-md font-semibold text-ink" title={t.name}>{t.name}</h2>
                        <p className="text-[11.5px] text-ink-muted">{FORMAT_LABEL[t.format]} · {t.createdBy.name.split(' ')[0]} · changed {fmtAgo(t.updatedAt)}</p>
                      </div>
                      {t.canChange && (
                        <span className="flex shrink-0 gap-0.5">
                          <button type="button" aria-label={`Change ${t.name}`} title="Change" onClick={() => setEdit(t)} className="rounded-md p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink"><Pencil size={14} /></button>
                          <button type="button" aria-label={`Remove ${t.name}`} title="Remove" onClick={() => setGone(t)} className="rounded-md p-1.5 text-ink-muted hover:bg-slate-100 hover:text-danger-ink"><Trash2 size={14} /></button>
                        </span>
                      )}
                    </header>
                    <p className="mt-2 line-clamp-4 min-h-[3.75rem] whitespace-pre-wrap break-words text-body-sm text-ink">{t.caption || <span className="text-ink-faint">No caption</span>}</p>
                    {t.hashtags && <p className="mt-1 truncate text-[12px] text-primary-ink">{t.hashtags}</p>}
                    {t.media.length > 0 && (
                      <div className="mt-2 flex gap-1.5">
                        {t.media.slice(0, 5).map((m) => <span key={m.id} className="block h-12 w-12 overflow-hidden rounded-md border border-line" title={m.name}><MediaThumb item={m} /></span>)}
                        {t.media.length > 5 && <span className="flex h-12 w-12 items-center justify-center rounded-md border border-line bg-slate-50 text-[12px] font-medium text-ink-muted">+{t.media.length - 5}</span>}
                      </div>
                    )}
                    <div className="mt-auto flex items-center gap-2 pt-3">
                      {canAdd && <Button size="sm" disabled={using === t.id} onClick={() => void use(t)}>{using === t.id ? 'Starting…' : 'Use this template'}</Button>}
                      {t.firstComment && <span className="text-[11.5px] text-ink-muted">with a first comment</span>}
                    </div>
                  </article>
                ))}
              </div>
            ))}

          {tab === 'hashtags' && <Snippets key={`h:${slug}`} kind="HASHTAGS" slug={slug} items={snips?.hashtags ?? null} canEdit={!!snips?.canEdit} onChanged={load} />}
          {tab === 'variables' && <Snippets key={`v:${slug}`} kind="VARIABLE" slug={slug} items={snips?.variables ?? null} canEdit={!!snips?.canEdit} onChanged={load} />}
        </>
      ))}
      {edit && <TemplateForm key={edit === 'new' ? `new:${slug}` : edit.id} slug={slug} template={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load() }} />}
      {gone && (
        <Modal open onClose={() => setGone(null)} title="Remove this template?" size="sm"
          footer={<><Button variant="secondary" onClick={() => setGone(null)}>Keep it</Button><Button variant="danger" disabled={removing} onClick={() => void remove(gone)}>{removing ? 'Removing…' : 'Remove'}</Button></>}>
          <p className="text-body-md text-ink"><b className="font-medium">{gone.name}</b> is removed for everyone in the project. Posts already started from it stay as they are, and its files stay in the Media Library.</p>
        </Modal>
      )}
      {postId && <PostWindow key={postId} postId={postId} project={picked.project} onClose={() => set({ post: null })} onChanged={() => undefined} onOpen={(id) => set({ post: id })} />}
    </div>
  )
}

function TemplateForm({ slug, template, onClose, onSaved }: { slug: string; template: Template | null; onClose: () => void; onSaved: () => void }) {
  const { addToast } = useToast()
  const [name, setName] = useState(template?.name ?? '')
  const [format, setFormat] = useState<Format>(template?.format ?? 'IMAGE')
  const [caption, setCaption] = useState(template?.caption ?? '')
  const [hashtags, setHashtags] = useState(template?.hashtags ?? '')
  const [firstComment, setFirstComment] = useState(template?.firstComment ?? '')
  const [link, setLink] = useState(template?.link ?? '')
  const [media, setMedia] = useState<MediaItem[]>(template?.media ?? [])
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  async function save() {
    if (!name.trim() || busy) return
    setBusy(true)
    const body = { name: name.trim(), format, caption: caption || null, hashtags: hashtags.trim() || null, firstComment: firstComment || null, link: link.trim() || null, mediaIds: media.map((m) => m.id) }
    try {
      if (template) await socialApi.updateTemplate(template.id, body); else await socialApi.createTemplate(slug, body)
      addToast({ type: 'success', message: template ? 'Template saved' : 'Template made' })
      onSaved()
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not save the template') }) } finally { setBusy(false) }
  }
  return (
    <>
      <Modal open onClose={onClose} title={template ? 'Change the template' : 'New template'} size="lg"
        footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy || !name.trim()} onClick={() => void save()}>{busy ? 'Saving…' : template ? 'Save' : 'Make the template'}</Button></>}>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
            <label className="block"><Label>Name</Label><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Monday tip, product launch…" className={fieldCls} /></label>
            <label className="block"><Label>Format</Label><select value={format} onChange={(e) => setFormat(e.target.value as Format)} className={fieldCls}>{FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABEL[f]}</option>)}</select></label>
          </div>
          <label className="block"><Label hint="{{name}} puts in a variable of the project">Caption</Label><textarea value={caption} onChange={(e) => setCaption(e.target.value)} rows={6} maxLength={40000} className={cn(fieldCls, 'h-auto resize-y py-2 leading-[1.5]')} /></label>
          <label className="block"><Label>Hashtags</Label><textarea value={hashtags} onChange={(e) => setHashtags(e.target.value)} rows={2} maxLength={2000} placeholder="#itad #recycling" className={cn(fieldCls, 'h-auto resize-y py-2')} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><Label>First comment</Label><textarea value={firstComment} onChange={(e) => setFirstComment(e.target.value)} rows={2} maxLength={8000} className={cn(fieldCls, 'h-auto resize-y py-2')} /></label>
            <label className="block"><Label>Link in the post</Label><input value={link} onChange={(e) => setLink(e.target.value)} maxLength={1000} placeholder="https://" className={fieldCls} /></label>
          </div>
          <div>
            <Label hint={media.length ? `${media.length} of 20` : undefined}>Files from the Media Library</Label>
            <div className="flex flex-wrap gap-1.5">
              {media.map((m) => (
                <span key={m.id} className="relative block h-16 w-16 overflow-hidden rounded-md border border-line" title={m.name}>
                  <MediaThumb item={m} />
                  <button type="button" aria-label={`Take ${m.name} off the template`} onClick={() => setMedia(media.filter((x) => x.id !== m.id))} className="absolute right-0.5 top-0.5 rounded bg-card/95 p-0.5 text-ink-muted shadow-xs ring-1 ring-line hover:text-ink"><X size={11} /></button>
                </span>
              ))}
              {media.length < 20 && <button type="button" onClick={() => setPicking(true)} className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-md border border-dashed border-line text-[11px] text-ink-muted hover:border-line-strong hover:text-ink"><Images size={16} />Add</button>}
            </div>
            <p className="mt-1 text-[11.5px] text-ink-muted">A post started from the template gets its own copy of these files.</p>
          </div>
        </div>
      </Modal>
      {picking && <MediaPicker slug={slug} max={20 - media.length} confirm="Add to the template" onClose={() => setPicking(false)} onPick={(items) => { setMedia((cur) => [...cur, ...items.filter((i) => !cur.some((c) => c.id === i.id))].slice(0, 20)); setPicking(false) }} />}
    </>
  )
}

const WORDS: Record<Snippet['kind'], { one: string; title: string; hint: string; name: string; body: string; nameHint: string }> = {
  HASHTAGS: { one: 'hashtag group', title: 'No hashtag groups yet', hint: 'A group is a set of hashtags kept under a name. On a post, "Hashtag groups" puts the whole set in with one press.', name: 'Brand, campaign, city…', body: '#itad #recycling #datasecurity', nameHint: 'What the group is called' },
  VARIABLE: { one: 'variable', title: 'No variables yet', hint: 'A variable is a text kept under a name. Write {{site}} in a caption and the post goes out with the text; change the text here and every post not yet published follows (an approved one waits for approval again first).', name: 'site', body: 'https://example.com', nameHint: 'One word: letters, digits, - and _' },
}

function Snippets({ kind, slug, items, canEdit, onChanged }: { kind: Snippet['kind']; slug: string; items: Snippet[] | null; canEdit: boolean; onChanged: () => void }) {
  const { addToast } = useToast()
  const w = WORDS[kind]
  const [edit, setEdit] = useState<string | 'new' | null>(null)
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [gone, setGone] = useState<Snippet | null>(null)
  const start = (s: Snippet | null) => { setEdit(s ? s.id : 'new'); setName(s?.name ?? ''); setBody(s?.body ?? '') }
  /** Approved posts that use a variable are not sent with other words than the ones approved: say how many wait again. */
  const held = (n: number) => { if (n > 0) addToast({ type: 'info', message: `${n} approved post${n === 1 ? ' uses' : 's use'} this variable: ${n === 1 ? 'it waits' : 'they wait'} for approval again before ${n === 1 ? 'it goes' : 'they go'} out` }) }
  async function remove(s: Snippet) {
    if (busy) return
    setBusy(true)
    try { const r = await socialApi.dropSnippet(s.id); setGone(null); held(r.held); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  async function save() {
    if (!name.trim() || !body.trim() || busy) return
    setBusy(true)
    try {
      const r = edit === 'new' ? await socialApi.createSnippet(slug, { kind, name: name.trim(), body }) : edit ? await socialApi.updateSnippet(edit, { name: name.trim(), body }) : null
      setEdit(null)
      held(r?.held ?? 0)
      onChanged()
    } catch (e) { addToast({ type: 'error', message: errMsg(e, 'Could not save it') }) } finally { setBusy(false) }
  }
  const form = (
    <form className="space-y-2 rounded-btn border border-primary/40 bg-primary/5 p-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <div className="grid gap-2 sm:grid-cols-[220px_minmax(0,1fr)]">
        <label className="block"><Label hint={kind === 'VARIABLE' && name.trim() ? `{{${name.trim()}}}` : undefined}>Name</Label><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={w.name} title={w.nameHint} className={fieldCls} /></label>
        <label className="block"><Label>{kind === 'HASHTAGS' ? 'Hashtags' : 'Text'}</Label><textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} maxLength={4000} placeholder={w.body} className={cn(fieldCls, 'h-auto resize-y py-2')} /></label>
      </div>
      <div className="flex justify-end gap-1.5"><Button size="sm" variant="ghost" type="button" onClick={() => setEdit(null)}>Cancel</Button><Button size="sm" type="submit" disabled={busy || !name.trim() || !body.trim()}>{busy ? 'Saving…' : 'Save'}</Button></div>
    </form>
  )
  if (!items) return <div className="skeleton h-40 w-full" />
  return (
    <Card title={kind === 'HASHTAGS' ? 'Hashtag groups' : 'Variables'} subtitle={w.hint} action={canEdit && edit == null ? <Button size="sm" variant="secondary" leadingIcon={<Plus size={14} />} onClick={() => start(null)}>New {w.one}</Button> : undefined}>
      <div className="space-y-2">
        {edit === 'new' && form}
        {!items.length && edit !== 'new' && <EmptyState compact icon={kind === 'HASHTAGS' ? <Hash /> : <Braces />} title={w.title} hint={canEdit ? `Press "New ${w.one}" to add the first.` : undefined} />}
        {items.map((s) => (edit === s.id ? <div key={s.id}>{form}</div> : (
          <div key={s.id} className="group flex items-start gap-3 rounded-btn border border-line px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-body-md font-medium text-ink">{kind === 'VARIABLE' ? `{{${s.name}}}` : s.name}</p>
              <p className={cn('whitespace-pre-wrap break-words text-body-sm', kind === 'HASHTAGS' ? 'text-primary-ink' : 'text-ink-muted')}>{s.body}</p>
            </div>
            {canEdit && (
              <span className="flex shrink-0 gap-0.5">
                <button type="button" aria-label={`Change ${s.name}`} title="Change" onClick={() => start(s)} className="rounded-md p-1.5 text-ink-muted hover:bg-slate-100 hover:text-ink"><Pencil size={14} /></button>
                <button type="button" aria-label={`Remove ${s.name}`} title="Remove" onClick={() => setGone(s)} className="rounded-md p-1.5 text-ink-muted hover:bg-slate-100 hover:text-danger-ink"><Trash2 size={14} /></button>
              </span>
            )}
          </div>
        )))}
      </div>
      {gone && (
        <Modal open onClose={() => setGone(null)} title={`Remove this ${w.one}?`} size="sm"
          footer={<><Button variant="secondary" onClick={() => setGone(null)}>Keep it</Button><Button variant="danger" disabled={busy} onClick={() => void remove(gone)}>{busy ? 'Removing…' : 'Remove'}</Button></>}>
          <p className="text-body-md text-ink"><b className="font-medium">{kind === 'VARIABLE' ? `{{${gone.name}}}` : gone.name}</b> is removed for everyone in the project.</p>
          <p className="mt-2 text-body-sm text-ink-muted">{kind === 'VARIABLE' ? `A caption that still says {{${gone.name}}} is not posted until it is put right, and approved posts that use it wait for approval again.` : 'Posts that already have these hashtags keep them.'}</p>
        </Modal>
      )}
    </Card>
  )
}
