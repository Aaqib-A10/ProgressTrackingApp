import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import { Check, CheckCircle2, CornerDownRight, Eye, GitCompareArrows, History, MessageSquare, Pencil, RotateCcw, Tag, Trash2, Undo2 } from 'lucide-react'
import { Button } from '../../../../components/ui/Button'
import { Modal } from '../../../../components/ui/Modal'
import { useToast } from '../../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtAgo, fmtDateTime } from '../../../../components/projects/pmUi'
import { errMsg, projectsApi, type FileCategory, type FileEvent, type PersonRef, type PmFileItem } from '../../../../lib/projectsApi'
import { docImageUrl, docsApi, type DiffLine, type DocComment, type DocDiff, type DocJson, type DocRevision, type DocState } from '../../../../lib/pmDocsApi'
import { cn } from '../../../../lib/cn'
import { ApprovedBy, LiveLink, statusOf } from '../FileStatus'
import { docExtensions } from './editorKit'
import { HandOver, StatusMenu } from './workflow'

/** The panels at the side of a document: what changed, its versions, comments and details. */

const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 py-8 text-center text-body-md text-ink-muted">{children}</p>
const Loading = () => <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-md bg-slate-100" />)}</div>

// ---------- What changed ----------

export type CompareFrom = { from: number; to?: number; label: string }

/** The choices of "compared with what" this document offers. */
export function compareChoices(doc: DocState, seen: number | null): (CompareFrom & { key: string })[] {
  const out: (CompareFrom & { key: string })[] = []
  const add = (key: string, from: number | null, label: string) => { if (from !== null && from >= 0 && from < doc.revision && !out.some((o) => o.from === from)) out.push({ key, from, label }) }
  add('seen', seen, 'Since I last opened it')
  add('approved', doc.approvedRevision, 'Since it was approved')
  add('live', doc.liveRevision, 'Since it went live')
  add('submitted', doc.submittedRevision, 'Since it was sent for approval')
  add('last', doc.revision - 1, 'The last change')
  return out
}

const KIND: Partial<Record<DiffLine['kind'], string>> = { bullet: '•', number: '1.', check: '☐', quote: '“', row: 'Table', picture: 'Picture', code: 'Code', rule: 'Line' }

function Line({ l }: { l: DiffLine }) {
  const heading = l.kind === 'heading' || l.kind === 'title' || l.kind === 'subtitle'
  const tone = l.op === 'added' ? 'border-l-green-500 bg-green-subtle' : l.op === 'removed' ? 'border-l-red-500 bg-red-subtle' : l.op === 'changed' ? 'border-l-amber-500 bg-yellow-subtle' : l.op === 'look' ? 'border-l-slate-400 bg-slate-100/60' : 'border-l-transparent'
  const mark = KIND[l.kind]
  return (
    <div className={cn('border-l-2 py-1 pl-2.5 pr-2 text-[13px] leading-relaxed text-ink', tone, heading && 'font-semibold', l.op === 'same' && 'text-ink-muted')} style={l.depth ? { marginLeft: l.depth * 14 } : undefined}>
      {mark && <span className="mr-1.5 select-none text-[11px] font-medium text-ink-faint">{mark}</span>}
      {l.op === 'changed' && l.parts
        ? l.parts.map((p, i) => (p.t === 'add' ? <ins key={i} className="doc-diff-add">{p.text}</ins> : p.t === 'del' ? <del key={i} className="doc-diff-del">{p.text}</del> : <span key={i}>{p.text}</span>))
        : l.op === 'removed' ? <del className="doc-diff-del">{l.text || ' '}</del> : l.op === 'added' ? <ins className="doc-diff-add">{l.text || ' '}</ins> : <span>{l.text || ' '}</span>}
      {l.op === 'look' && <span className="ml-2 rounded-full bg-slate-200 px-1.5 py-px text-[10.5px] font-medium text-ink-muted">Only the look changed</span>}
    </div>
  )
}

export function ChangesPanel({ fileId, doc, seen, compare, onCompare, version }: { fileId: string; doc: DocState; seen: number | null; compare: CompareFrom | null; onCompare: (c: CompareFrom) => void; version: number }) {
  const choices = useMemo(() => compareChoices(doc, seen), [doc, seen])
  const current = compare ?? choices[0] ?? null
  const [diff, setDiff] = useState<DocDiff | null>(null)
  const [error, setError] = useState('')
  const [all, setAll] = useState(false)
  useEffect(() => {
    if (!current) return
    let off = false
    setDiff(null)
    setError('')
    docsApi.diff(fileId, current.from, current.to).then((d) => { if (!off) setDiff(d) }).catch((e) => { if (!off) setError(errMsg(e)) })
    return () => { off = true }
  }, [fileId, current?.from, current?.to, version]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!current) return <Empty>Nothing to compare yet: this is the first version of the document.</Empty>
  // Changed lines, each group under the heading it belongs to.
  const groups: { under: string | null; lines: DiffLine[] }[] = []
  for (const l of diff?.lines ?? []) {
    if (!all && l.op === 'same') continue
    const g = groups[groups.length - 1]
    if (g && g.under === l.under) g.lines.push(l); else groups.push({ under: l.under, lines: [l] })
  }
  const custom = !choices.some((c) => c.from === current.from && current.to === undefined)
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-line p-3">
        <select aria-label="Compare with" value={custom ? 'custom' : String(current.from)} onChange={(e) => { const c = choices.find((x) => String(x.from) === e.target.value); if (c) onCompare(c) }} className={cn(fieldCls, 'h-8 text-[13px]')}>
          {custom && <option value="custom">{current.label}</option>}
          {choices.map((c) => <option key={c.key} value={c.from}>{c.label}</option>)}
        </select>
        {diff && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-muted">
            <span className="font-medium tabular-nums text-green-ink">+{diff.added} words</span>
            <span className="font-medium tabular-nums text-red-ink">−{diff.removed} words</span>
            <span className="tabular-nums">{diff.changes} {diff.changes === 1 ? 'place' : 'places'}</span>
            {diff.by.length > 0 && <span className="flex items-center gap-1">by {diff.by.slice(0, 3).map((p) => <span key={p.id} className="inline-flex items-center gap-1"><PersonAvatar person={p} size={16} />{p.name.split(' ')[0]}</span>)}{diff.by.length > 3 && ` +${diff.by.length - 3}`}</span>}
            <label className="ml-auto flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />Whole text</label>
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error ? <Empty>{error}</Empty> : !diff ? <Loading /> : diff.changes === 0 ? <Empty>Nothing changed in the text between these two versions.</Empty> : (
          <div className="space-y-3">
            {groups.map((g, i) => (
              <section key={i}>
                {!all && g.under && !g.lines.some((l) => l.kind === 'heading' && l.text === g.under) && <p className="mb-1 truncate text-[11px] font-semibold uppercase tracking-wide text-ink-faint" title={g.under}>Under “{g.under}”</p>}
                <div className="space-y-px overflow-hidden rounded-md border border-line bg-card">{g.lines.map((l, j) => <Line key={j} l={l} />)}</div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ---------- Versions ----------

/** An older version shown as it was, read only. */
function VersionPreview({ fileId, number, onClose }: { fileId: string; number: number; onClose: () => void }) {
  const [rev, setRev] = useState<{ content: DocJson; author: PersonRef; savedAt: string; label: string | null } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { docsApi.revision(fileId, number).then(setRev).catch((e) => setError(errMsg(e))) }, [fileId, number])
  return (
    <Modal open onClose={onClose} size="xl" title={<span>Version {number}{rev && <span className="ml-2 text-body-sm font-normal text-ink-muted">{rev.label ? `${rev.label} · ` : ''}{rev.author.name}, {fmtDateTime(rev.savedAt)}</span>}</span>}>
      {error ? <Empty>{error}</Empty> : !rev ? <Loading /> : <ReadOnlyDoc fileId={fileId} content={rev.content} />}
    </Modal>
  )
}

export function ReadOnlyDoc({ fileId, content }: { fileId: string; content: DocJson }) {
  const editor = useEditor({ extensions: docExtensions({ imageSrc: (id) => docImageUrl(fileId, id) }), content, editable: false, editorProps: { attributes: { class: 'doc-body' } } })
  return <div className="max-h-[70vh] overflow-y-auto rounded-md border border-line bg-card px-8 py-6"><EditorContent editor={editor} /></div>
}

export function HistoryPanel({ fileId, version, onCompare, onRestored }: { fileId: string; version: number; onCompare: (c: CompareFrom) => void; onRestored: (doc: DocState) => void }) {
  const { addToast } = useToast()
  const [list, setList] = useState<{ revisions: DocRevision[]; canRestore: boolean } | null>(null)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<number | null>(null)
  const [naming, setNaming] = useState<DocRevision | null>(null)
  const [name, setName] = useState('')
  const [restoring, setRestoring] = useState<DocRevision | null>(null)
  const load = useCallback(() => { docsApi.revisions(fileId).then(setList).catch((e) => setError(errMsg(e))) }, [fileId])
  useEffect(load, [load, version])
  if (error) return <Empty>{error}</Empty>
  if (!list) return <Loading />
  const newest = list.revisions[0]?.number ?? 0
  return (
    <div className="h-full overflow-y-auto">
      <p className="border-b border-line px-4 py-2.5 text-[12.5px] leading-snug text-ink-muted">One version for each time someone sat down and wrote. Sending for approval, approving and going live each close a version.</p>
      <ul className="divide-y divide-line">
        {list.revisions.map((r) => (
          <li key={r.number} className="px-4 py-3">
            <div className="flex items-center gap-2">
              <PersonAvatar person={r.author} size={22} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-md font-medium text-ink">{r.label ?? (r.kind === 'IMPORT' ? 'Brought in' : r.kind === 'RESTORE' ? 'An older version brought back' : `Version ${r.number}`)}</p>
                <p className="truncate text-body-sm text-ink-muted" title={fmtDateTime(r.savedAt)}>{r.author.name} · {fmtAgo(r.savedAt)}</p>
              </div>
              <span className="shrink-0 text-right text-[11.5px] tabular-nums text-ink-muted">
                {r.added !== null && <><span className="text-green-ink">+{r.added}</span> <span className="text-red-ink">−{r.removed}</span><br /></>}
                {r.words.toLocaleString()} words
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {r.current && <Chip cls="bg-primary/10 text-primary-ink">Now</Chip>}
              {r.live && <Chip cls="bg-teal-subtle text-teal-ink">Live</Chip>}
              {r.approved && <Chip cls="bg-green-subtle text-green-ink">Approved</Chip>}
              {r.submitted && !r.approved && <Chip cls="bg-yellow-subtle text-yellow-ink">Sent for approval</Chip>}
              <span className="ml-auto flex items-center">
                <Mini title="See this version" onClick={() => setPreview(r.number)}><Eye size={14} /></Mini>
                {r.number > 0 && r.added !== null && <Mini title="What changed in this version" onClick={() => onCompare({ from: r.number - 1, to: r.number, label: `What changed in version ${r.number}` })}><GitCompareArrows size={14} /></Mini>}
                {r.number < newest && <Mini title="Everything that changed after this version" onClick={() => onCompare({ from: r.number, label: `Since version ${r.number}` })}><History size={14} /></Mini>}
                <Mini title="Name this version" onClick={() => { setNaming(r); setName(r.label ?? '') }}><Tag size={14} /></Mini>
                {list.canRestore && !r.current && <Mini title="Bring this version back" onClick={() => setRestoring(r)}><RotateCcw size={14} /></Mini>}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {preview !== null && <VersionPreview fileId={fileId} number={preview} onClose={() => setPreview(null)} />}
      {naming && (
        <Modal open onClose={() => setNaming(null)} size="sm" title={`Name version ${naming.number}`} footer={<><Button variant="secondary" onClick={() => setNaming(null)}>Cancel</Button><Button onClick={async () => { try { await docsApi.labelRevision(fileId, naming.number, name.trim() || null); setNaming(null); load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }}>Save</Button></>}>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="For example: First draft for the client" className={fieldCls} />
        </Modal>
      )}
      {restoring && (
        <Modal open onClose={() => setRestoring(null)} size="sm" title={`Bring back version ${restoring.number}?`} footer={<><Button variant="secondary" onClick={() => setRestoring(null)}>Cancel</Button><Button onClick={async () => { try { const r = await docsApi.restore(fileId, restoring.number); setRestoring(null); addToast({ type: 'success', message: `Version ${restoring.number} is the text now` }); onRestored(r.doc); load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }}>Bring back</Button></>}>
          <p className="text-body-md text-ink-muted">The text becomes what it was in version {restoring.number} ({restoring.author.name}, {fmtDateTime(restoring.savedAt)}). Nothing is lost: today's text stays in the list as a version too.</p>
        </Modal>
      )}
    </div>
  )
}

const Chip = ({ cls, children }: { cls: string; children: ReactNode }) => <span className={cn('rounded-full px-2 py-px text-[11px] font-medium', cls)}>{children}</span>
const Mini = ({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) => <button type="button" title={title} aria-label={title} onClick={onClick} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink">{children}</button>

// ---------- Comments ----------

function CommentBody({ c, onChanged, reply }: { c: DocComment; onChanged: () => void; reply?: boolean }) {
  const { addToast } = useToast()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(c.body)
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); onChanged() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }
  return (
    <div className={cn('group/c flex gap-2', reply && 'mt-2.5')}>
      <PersonAvatar person={c.author} size={reply ? 20 : 24} />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-1.5 text-body-sm"><span className="truncate font-medium text-ink">{c.author.name}</span><span className="shrink-0 text-ink-faint" title={fmtDateTime(c.createdAt)}>{fmtAgo(c.createdAt)}{c.editedAt && ' · edited'}</span>
          {!c.deleted && !editing && (
            <span className="ml-auto flex shrink-0 opacity-0 group-hover/c:opacity-100 focus-within:opacity-100">
              {c.canEdit && <button type="button" title="Edit" aria-label="Edit comment" onClick={() => { setText(c.body); setEditing(true) }} className="rounded p-1 text-ink-faint hover:text-ink"><Pencil size={12} /></button>}
              {c.canDelete && <button type="button" title="Delete" aria-label="Delete comment" onClick={() => run(() => docsApi.deleteComment(c.id))} className="rounded p-1 text-ink-faint hover:text-danger-ink"><Trash2 size={12} /></button>}
            </span>
          )}
        </p>
        {editing ? (
          <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) void run(async () => { await docsApi.updateComment(c.id, { body: text.trim() }); setEditing(false) }) }} className="mt-1 space-y-1.5">
            <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={4000} className={cn(fieldCls, 'h-auto resize-y py-1.5 text-[13px]')} />
            <div className="flex gap-1.5"><Button size="sm" type="submit" disabled={!text.trim()}>Save</Button><Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>Cancel</Button></div>
          </form>
        ) : <p className={cn('whitespace-pre-wrap break-words text-[13px] leading-relaxed', c.deleted ? 'italic text-ink-faint' : 'text-ink')}>{c.deleted ? 'This comment was deleted.' : c.body}</p>}
      </div>
    </div>
  )
}

export function CommentsPanel({ fileId, editor, version, onCount }: { fileId: string; editor: Editor | null; version: number; onCount: (open: number) => void }) {
  const { addToast } = useToast()
  const [data, setData] = useState<{ canComment: boolean; comments: DocComment[] } | null>(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [quote, setQuote] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const [showDone, setShowDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    docsApi.comments(fileId).then((d) => { setData(d); onCount(d.comments.filter((c) => !c.resolvedAt && !c.deleted).length) }).catch((e) => setError(errMsg(e)))
  }, [fileId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load, version])
  // The words selected in the text become the quote of the next comment.
  const takeQuote = () => {
    if (!editor) return
    const { from, to, empty } = editor.state.selection
    setQuote(empty ? '' : editor.state.doc.textBetween(from, to, ' ').trim().slice(0, 300))
  }
  const send = async (body: string, parentId?: string) => {
    if (!body.trim() || busy) return
    setBusy(true)
    try {
      await docsApi.addComment(fileId, { body: body.trim(), ...(parentId ? { parentId } : quote ? { quote } : {}) })
      if (parentId) { setReply(''); setReplyTo(null) } else { setText(''); setQuote('') }
      load()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusy(false) }
  }
  if (error) return <Empty>{error}</Empty>
  if (!data) return <Loading />
  const open = data.comments.filter((c) => !c.resolvedAt)
  const done = data.comments.filter((c) => c.resolvedAt)
  const shown = showDone ? done : open
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-line px-3 py-2 text-[12.5px]">
        <button type="button" onClick={() => setShowDone(false)} className={cn('rounded-full px-2.5 py-1 font-medium', !showDone ? 'bg-primary/10 text-primary-ink' : 'text-ink-muted hover:bg-slate-100')}>Open <span className="tabular-nums">{open.length}</span></button>
        <button type="button" onClick={() => setShowDone(true)} className={cn('rounded-full px-2.5 py-1 font-medium', showDone ? 'bg-primary/10 text-primary-ink' : 'text-ink-muted hover:bg-slate-100')}>Done <span className="tabular-nums">{done.length}</span></button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {shown.length === 0 && <Empty>{showDone ? 'No comments have been marked as done.' : 'No open comments. Select some words in the text and write one below.'}</Empty>}
        {shown.map((c) => (
          <article key={c.id} className="rounded-lg border border-line bg-card p-3">
            {c.quote && <p className="mb-2 line-clamp-3 border-l-2 border-yellow-ring bg-yellow-subtle px-2 py-1 text-[12.5px] italic text-ink-muted">{c.quote}</p>}
            <CommentBody c={c} onChanged={load} />
            {c.replies?.map((r) => <div key={r.id} className="ml-8"><CommentBody c={r} onChanged={load} reply /></div>)}
            {data.canComment && (
              replyTo === c.id ? (
                <form onSubmit={(e) => { e.preventDefault(); void send(reply, c.id) }} className="ml-8 mt-2 space-y-1.5">
                  <textarea autoFocus value={reply} onChange={(e) => setReply(e.target.value)} rows={2} maxLength={4000} placeholder="Reply" className={cn(fieldCls, 'h-auto resize-y py-1.5 text-[13px]')} />
                  <div className="flex gap-1.5"><Button size="sm" type="submit" disabled={!reply.trim() || busy}>Reply</Button><Button size="sm" variant="ghost" type="button" onClick={() => setReplyTo(null)}>Cancel</Button></div>
                </form>
              ) : (
                <div className="ml-8 mt-2 flex items-center gap-1">
                  <button type="button" onClick={() => { setReplyTo(c.id); setReply('') }} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12.5px] font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"><CornerDownRight size={12} />Reply</button>
                  <button type="button" onClick={async () => { try { await docsApi.updateComment(c.id, { resolved: !c.resolvedAt }); load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12.5px] font-medium text-ink-muted hover:bg-slate-100 hover:text-ink">
                    {c.resolvedAt ? <><Undo2 size={12} />Open again</> : <><Check size={12} />Mark as done</>}
                  </button>
                </div>
              )
            )}
          </article>
        ))}
      </div>
      {data.canComment && !showDone && (
        <form onSubmit={(e) => { e.preventDefault(); void send(text) }} className="space-y-2 border-t border-line p-3">
          {quote && <p className="flex items-start gap-2 border-l-2 border-yellow-ring bg-yellow-subtle px-2 py-1 text-[12.5px] italic text-ink-muted"><span className="line-clamp-2 flex-1">{quote}</span><button type="button" onClick={() => setQuote('')} className="not-italic text-ink-faint hover:text-ink" aria-label="Remove the quote">×</button></p>}
          <textarea value={text} onChange={(e) => setText(e.target.value)} onFocus={takeQuote} rows={2} maxLength={4000} placeholder="Write a comment. Select words in the text first to quote them." className={cn(fieldCls, 'h-auto resize-y py-2 text-[13px]')} />
          <Button size="sm" type="submit" disabled={!text.trim() || busy} leadingIcon={<MessageSquare size={13} />}>Comment</Button>
        </form>
      )}
    </div>
  )
}

// ---------- Details ----------

const EVENT_TEXT: Record<FileEvent['type'], string> = {
  CREATED: 'created it', EDITED: 'changed the text', SUBMITTED: 'sent it for approval', APPROVED: 'approved it', CHANGES: 'asked for changes', LIVE: 'marked it as live',
  STATUS: 'changed the status', ASSIGNED: 'handed it over', RESTORED: 'brought back an older version', COMMENT: 'commented',
}

function eventText(e: FileEvent): string {
  const d = e.data ?? {}
  if (e.type === 'ASSIGNED') return typeof d.to === 'string' ? `handed it over to ${d.to}` : 'took it back (it is with nobody now)'
  if (e.type === 'STATUS' && typeof d.status === 'string') return `set the status to ${statusOf(d.status as never)?.label ?? d.status}`
  if (e.type === 'STATUS' && d.status === null) return 'cleared the status'
  if (e.type === 'CREATED' && d.imported) return 'brought it in from a file'
  if (e.type === 'RESTORED' && typeof d.from === 'number') return `brought back version ${d.from}`
  return EVENT_TEXT[e.type] ?? 'changed it'
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="block"><span className="mb-1 flex items-baseline justify-between text-body-sm font-medium text-ink"><span>{label}</span>{hint && <span className="font-normal tabular-nums text-ink-faint">{hint}</span>}</span>{children}</label>
}

export function DetailsPanel({ file, doc, categories, members, version, onFile, onMeta }: { file: PmFileItem; doc: DocState; categories: FileCategory[]; members: PersonRef[]; version: number; onFile: (f: PmFileItem) => void; onMeta: (m: Pick<DocState, 'metaTitle' | 'metaDescription' | 'pageUrl'>) => void }) {
  const { addToast } = useToast()
  const [title, setTitle] = useState(doc.metaTitle ?? '')
  const [desc, setDesc] = useState(doc.metaDescription ?? '')
  const [url, setUrl] = useState(doc.pageUrl ?? '')
  const [events, setEvents] = useState<FileEvent[] | null>(null)
  useEffect(() => { setTitle(doc.metaTitle ?? ''); setDesc(doc.metaDescription ?? ''); setUrl(doc.pageUrl ?? '') }, [doc.metaTitle, doc.metaDescription, doc.pageUrl])
  useEffect(() => { projectsApi.fileEvents(file.id).then((r) => setEvents(r.events)).catch(() => setEvents([])) }, [file.id, version, file.status, file.assignee?.id])
  const can = !!file.canWrite
  const saveMeta = async (body: { metaTitle?: string | null; metaDescription?: string | null; pageUrl?: string | null }) => {
    try { onMeta(await docsApi.meta(file.id, body)) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }
  const count = (n: number, max: number) => <span className={n > max ? 'text-danger-ink' : undefined}>{n} / {max}</span>
  return (
    <div className="h-full space-y-4 overflow-y-auto p-4">
      <div className="grid grid-cols-[92px_1fr] items-center gap-x-3 gap-y-2.5 text-body-md">
        <span className="text-ink-muted">Status</span><span><StatusMenu file={file} members={members} onChanged={onFile} /></span>
        {file.status === 'LIVE' && (file.liveUrl || file.canSetLiveUrl) && <><span className="text-ink-muted">Live at</span><LiveLink file={file} onChanged={onFile} className="mt-0" /></>}
        {file.status === 'IN_REVIEW' && file.reviewer && <><span className="text-ink-muted">Sent to</span><span className="flex items-center gap-1.5 text-ink"><PersonAvatar person={file.reviewer} size={20} /><span className="truncate">{file.reviewer.name}</span><span className="text-ink-faint">to approve</span></span></>}
        <span className="text-ink-muted">Handed to</span><span><HandOver file={file} members={members} onChanged={onFile} /></span>
        {file.approvedBy && <><span className="text-ink-muted">Approved</span><span className="flex items-center gap-1.5 text-ink"><CheckCircle2 size={14} className="text-green-ink" /><ApprovedBy file={file} /></span></>}
        <span className="text-ink-muted">Section</span>
        <select aria-label="Section" disabled={!can} value={file.category?.id ?? ''} onChange={async (e) => { try { onFile((await projectsApi.updateFile(file.id, { categoryId: e.target.value || null })).file) } catch (err) { addToast({ type: 'error', message: errMsg(err) }) } }} className={cn(fieldCls, 'h-8 text-[13px]')}>
          <option value="">No section</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <span className="text-ink-muted">Written by</span><span className="flex items-center gap-1.5 text-ink"><PersonAvatar person={file.uploadedBy} size={20} /><span className="truncate">{file.uploadedBy.name}</span></span>
        <span className="text-ink-muted">Last change</span><span className="truncate text-ink" title={fmtDateTime(doc.updatedAt)}>{doc.updatedBy ? `${doc.updatedBy.name}, ` : ''}{fmtAgo(doc.updatedAt)}</span>
      </div>
      <div className="space-y-3 border-t border-line pt-4">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-faint">For the web page</p>
        <Field label="Meta title" hint={count(title.length, 60)}><input value={title} disabled={!can} maxLength={300} onChange={(e) => setTitle(e.target.value)} onBlur={() => { if (title.trim() !== (doc.metaTitle ?? '')) void saveMeta({ metaTitle: title.trim() || null }) }} className={fieldCls} /></Field>
        <Field label="Meta description" hint={count(desc.length, 160)}><textarea value={desc} disabled={!can} maxLength={1000} rows={3} onChange={(e) => setDesc(e.target.value)} onBlur={() => { if (desc.trim() !== (doc.metaDescription ?? '')) void saveMeta({ metaDescription: desc.trim() || null }) }} className={cn(fieldCls, 'h-auto resize-y py-2')} /></Field>
        <Field label="Page address" hint={doc.pageUrl ? <a href={doc.pageUrl} target="_blank" rel="noopener noreferrer" className="text-primary-ink hover:underline">Open</a> : undefined}><input value={url} disabled={!can} maxLength={500} placeholder="https://" onChange={(e) => setUrl(e.target.value)} onBlur={() => { if (url.trim() !== (doc.pageUrl ?? '')) void saveMeta({ pageUrl: url.trim() || null }) }} className={fieldCls} /></Field>
      </div>
      <div className="border-t border-line pt-4">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">What happened</p>
        {!events ? <Loading /> : events.length === 0 ? <p className="text-body-sm text-ink-muted">Nothing yet.</p> : (
          <ol className="space-y-2.5">
            {events.map((e) => (
              <li key={e.id} className="flex gap-2">
                <PersonAvatar person={e.actor} size={20} />
                <div className="min-w-0 flex-1 text-[12.5px] leading-snug">
                  <p className="text-ink"><span className="font-medium">{e.actor.name}</span> {eventText(e)}</p>
                  {e.note && <p className="mt-0.5 whitespace-pre-wrap break-words rounded-md bg-slate-100 px-2 py-1 text-ink-muted">{e.note}</p>}
                  <p className="text-ink-faint" title={fmtDateTime(e.at)}>{fmtAgo(e.at)}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}
