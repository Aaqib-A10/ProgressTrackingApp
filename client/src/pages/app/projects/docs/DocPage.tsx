import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import {
  AlertTriangle, ArrowLeft, CaseSensitive, Check, ChevronDown, ChevronUp, CloudOff, Download, FileText, FileUp, GitCompareArrows, History, Info, Loader2, MessageSquare,
  Link2, MoreHorizontal, PenLine, Printer, Search, X,
} from 'lucide-react'
import { useToast } from '../../../../components/ui/Toast'
import { BackLink } from '../../../../components/ui/BackLink'
import { fmtAgo } from '../../../../components/projects/pmUi'
import { useAuth } from '../../../../lib/auth'
import { flagOn } from '../../../../lib/flags'
import { errMsg, projectsApi, type PersonRef, type PmFileItem } from '../../../../lib/projectsApi'
import { docImageUrl, docsApi, refusal, type DocJson, type DocOpen, type DocState } from '../../../../lib/pmDocsApi'
import { cn } from '../../../../lib/cn'
import { FloatingMenu, MenuButton } from '../FileStatus'
import { ZOOMS } from './choices'
import { exportWebPage, exportWord, printDoc, takeInHtml } from './convert'
import { countsOf, docExtensions, outlineOf, searchOf } from './editorKit'
import { ChangesPanel, CommentsPanel, DetailsPanel, HistoryPanel, compareChoices, type CompareFrom } from './panels'
import { Toolbar, putLink } from './Toolbar'
import { LinkPicker, copyLink, nameOfLink, ownLink, pageUrl } from '../projectLinks'
import { ChangedBadge, HandOver, StatusMenu, WorkflowButtons } from './workflow'
import { WaitingFor } from '../SendForApproval'
import './docs.css'

/**
 * A document written in Metriq: /app/projects/KEY/docs/<file id>.
 *
 * What is typed is saved by itself a moment after the typing stops. One person writes at a time:
 * the first change takes the pen (kept while they are active), others read and can take over.
 * A save that started from an older text is refused instead of overwriting someone's work.
 */

type Panel = 'changes' | 'history' | 'comments' | 'details'
const PANELS: Panel[] = ['changes', 'history', 'comments', 'details']
const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
const MAX_PICTURE = 10 * 1024 * 1024
const IDLE_MS = 5 * 60_000

export default function DocPage() {
  const { key = '', fileId = '' } = useParams()
  const [open, setOpen] = useState<DocOpen | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let off = false
    setOpen(null)
    setError('')
    docsApi.open(fileId).then((o) => { if (!off) setOpen(o) }).catch((e) => { if (!off) setError(errMsg(e, 'This document could not be opened')) })
    return () => { off = true }
  }, [fileId])
  if (!flagOn('project-docs') || error) {
    return (
      <div className="mx-auto mt-16 max-w-md text-center">
        <FileText size={28} className="mx-auto text-ink-faint" />
        <p className="mt-3 text-body-lg font-medium text-ink">{error || 'Documents are switched off for your company.'}</p>
        <BackLink to={`/app/projects/${key}?view=content`} label="Go back" className="mt-4 inline-flex items-center gap-1.5 text-body-md font-medium text-primary-ink hover:underline"><ArrowLeft size={14} />Go back</BackLink>
      </div>
    )
  }
  if (!open) return <div className="mx-auto mt-6 max-w-[816px] space-y-3"><div className="h-9 animate-pulse rounded-md bg-slate-100" /><div className="h-[60vh] animate-pulse rounded-md bg-slate-100" /></div>
  return <DocEditor key={open.file.id} first={open} />
}

function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 1024px)').matches)
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1024px)')
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

const Banner = ({ tone, icon, children }: { tone: 'amber' | 'red' | 'blue'; icon: ReactNode; children: ReactNode }) => (
  <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2 text-body-md', tone === 'amber' ? 'border-yellow-ring bg-yellow-subtle text-yellow-ink' : tone === 'red' ? 'border-red-ring bg-red-subtle text-red-ink' : 'border-primary/20 bg-primary/5 text-ink')}>
    <span className="shrink-0">{icon}</span>{children}
  </div>
)
const BannerBtn = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button type="button" onClick={onClick} className="rounded-md border border-current/30 bg-card/60 px-2.5 py-1 text-[12.5px] font-semibold hover:bg-card">{children}</button>

function DocEditor({ first }: { first: DocOpen }) {
  const { user } = useAuth()
  const { addToast } = useToast()
  const [params, setParams] = useSearchParams()
  const id = first.file.id
  const projectKey = first.project.key
  const wide = useWide()

  const [file, setFile] = useState<PmFileItem>(first.file)
  const [doc, setDoc] = useState<DocState>(first.doc)
  const [writer, setWriter] = useState(first.editing)
  const [conflict, setConflict] = useState<{ by: PersonRef | null; at?: string } | null>(null)
  const [save, setSave] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved')
  const [saveError, setSaveError] = useState('')
  const [version, setVersion] = useState(0)
  const [openComments, setOpenComments] = useState(first.openComments)
  const [name, setName] = useState(first.file.name)
  const [finding, setFinding] = useState(false)
  const [zoom, setZoom] = useState(100)
  const [busyImage, setBusyImage] = useState(false)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [working, setWorking] = useState('')
  const [linking, setLinking] = useState(false)
  // The version this person saw last time: kept as it was when the page opened, for "what changed since".
  const seen = useRef(first.seenRevision).current
  const [seenNote, setSeenNote] = useState(seen !== null && seen < first.doc.revision && first.doc.updatedBy?.id !== user?.id)

  const startPanel = (): Panel | null => {
    const p = params.get('panel') as Panel | null
    if (p && PANELS.includes(p)) return p
    return params.get('changes') ? 'changes' : null
  }
  const [panel, setPanel] = useState<Panel | null>(startPanel)
  const [compare, setCompare] = useState<CompareFrom | null>(() => compareChoices(first.doc, seen).find((c) => c.key === params.get('changes')) ?? null)
  const showPanel = (p: Panel | null) => {
    setPanel(p)
    const n = new URLSearchParams(params)
    n.delete('changes')
    if (p) n.set('panel', p); else n.delete('panel')
    setParams(n, { replace: true })
  }
  const showChanges = (c: CompareFrom | null) => { setCompare(c); showPanel('changes') }

  const etag = useRef(first.doc.etag)
  const dirty = useRef(false)
  const dirtySince = useRef(0)
  const active = useRef(0)
  const claimed = useRef(false)
  const saving = useRef<Promise<boolean> | null>(null)
  const timer = useRef<number>()
  const fileRef = useRef(file)
  fileRef.current = file
  const insertPictures = useRef<(files: File[], pos?: number) => void>(() => {})
  const pasteOwnLink = useRef<(url: string) => void>(() => {})
  const onChanged = useRef<() => void>(() => {})

  const canWrite = !!file.canWrite
  const editable = canWrite && !writer && !conflict

  const editor = useEditor({
    extensions: useMemo(() => docExtensions({ imageSrc: (im) => docImageUrl(id, im), placeholder: 'Start writing, or paste your text here' }), [id]),
    content: first.doc.content,
    editable: !!first.file.canWrite && !first.editing,
    editorProps: {
      attributes: { class: 'doc-body', spellcheck: 'true', 'aria-label': 'The text of the document' },
      // A picture on the clipboard (a screenshot) goes into the document. Text copied from Word or
      // Google Docs also carries a picture of itself: that one is ignored, the text is what is wanted.
      handlePaste: (view, event) => {
        const data = event.clipboardData
        // The address of a page or sheet of Metriq, pasted where nothing is selected, is written as its name.
        const text = (data?.getData('text/plain') ?? '').trim()
        // An address of a page or sheet of Metriq goes in as a link (inside a link that is there, it is pasted as text).
        if (view.state.selection.empty && !view.state.selection.$from.marks().some((m) => m.type.name === 'link') && ownLink(text)) { event.preventDefault(); pasteOwnLink.current(text); return true }
        const pics = Array.from(data?.files ?? []).filter((f) => PICTURE_TYPES.includes(f.type))
        if (!pics.length || data?.types.includes('text/html')) return false
        event.preventDefault()
        insertPictures.current(pics)
        return true
      },
      handleDrop: (view, event, _slice, moved) => {
        const pics = Array.from(event.dataTransfer?.files ?? []).filter((f) => PICTURE_TYPES.includes(f.type))
        if (moved || !pics.length) return false
        event.preventDefault()
        insertPictures.current(pics, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos)
        return true
      },
      // Ctrl (or Cmd) and a click on a link opens it; a plain click puts the cursor there, as in any editor.
      handleClick: (view, _pos, event) => {
        // Someone who only reads follows a link with a plain click, as on any page.
        if (!view.editable || !(event.ctrlKey || event.metaKey)) return false
        const href = (event.target as HTMLElement | null)?.closest?.('a[href]')?.getAttribute('href') ?? ''
        if (!/^(https?:\/\/|mailto:|tel:)/i.test(href)) return false
        window.open(href, '_blank', 'noopener,noreferrer')
        return true
      },
    },
    // Only a change of the text counts (not the editor switching between read and write).
    onUpdate: ({ transaction }) => { if (transaction.docChanged) onChanged.current() },
  })

  useEffect(() => { editor?.setEditable(editable, false) }, [editor, editable])

  // ----- Saving -----

  const refreshFile = useCallback(async () => {
    try {
      const o = await docsApi.open(id)
      setFile(o.file)
      setOpenComments(o.openComments)
      setDoc((d) => ({ ...d, submittedRevision: o.doc.submittedRevision, approvedRevision: o.doc.approvedRevision, liveRevision: o.doc.liveRevision }))
    } catch { /* the next refresh brings it */ }
  }, [id])

  /** Save what is on screen now. True when the server has it (or there was nothing to save). */
  const saveNow = useCallback(async (force = false): Promise<boolean> => {
    if (saving.current) await saving.current
    if (!editor || (!dirty.current && !force)) return true
    window.clearTimeout(timer.current)
    dirty.current = false
    dirtySince.current = 0
    setSave('saving')
    const run = (async () => {
      try {
        const r = await docsApi.save(id, editor.getJSON() as DocJson, etag.current, force)
        etag.current = r.etag
        setDoc((d) => ({ ...d, revision: r.revision, words: r.words, etag: r.etag, updatedAt: r.savedAt, updatedBy: user ? { id: user.id, name: user.name } : d.updatedBy }))
        setConflict(null)
        setSaveError('')
        setSave(dirty.current ? 'dirty' : 'saved')
        if (r.changed) {
          setVersion((v) => v + 1)
          const f = fileRef.current
          // The first change after approval shows at once as "Changed since approval".
          if ((f.status === 'APPROVED' || f.status === 'LIVE') && !(f.doc?.changedSinceApproval || f.doc?.changedSinceLive)) void refreshFile()
        }
        return true
      } catch (e) {
        dirty.current = true
        const r = refusal(e)
        if (r?.status === 423) { claimed.current = false; setWriter({ by: r.by ?? null, at: r.at ?? new Date().toISOString() }) }
        else if (r?.status === 409) setConflict({ by: r.by ?? null, at: r.at })
        else {
          setSaveError(errMsg(e, 'Not saved: no connection'))
          // A dropped connection: try again by itself. A refusal (too big, not allowed) waits for the next change.
          if (!r || r.status >= 500 || r.status === 0) timer.current = window.setTimeout(() => void saveNow(), 5000)
        }
        setSave('error')
        return false
      }
    })()
    saving.current = run
    const ok = await run
    saving.current = null
    return ok
  }, [editor, id, user, refreshFile])

  const claim = useCallback(() => {
    claimed.current = true
    docsApi.editing(id).catch((e) => {
      const r = refusal(e)
      if (r?.status === 423) { claimed.current = false; setWriter({ by: r.by ?? null, at: r.at ?? new Date().toISOString() }) }
    })
  }, [id])

  onChanged.current = () => {
    dirty.current = true
    active.current = Date.now()
    setSave((s) => (s === 'saving' ? s : 'dirty'))
    if (!claimed.current) claim()
    if (!dirtySince.current) dirtySince.current = Date.now()
    window.clearTimeout(timer.current)
    // A moment after the typing stops; while someone types without a pause, at least every ten seconds.
    timer.current = window.setTimeout(() => void saveNow(), Date.now() - dirtySince.current > 8500 ? 0 : 1500)
  }

  /** Take the newest text from the server (what is on screen is dropped). */
  const reload = useCallback(async () => {
    if (!editor) return
    try {
      const o = await docsApi.open(id)
      window.clearTimeout(timer.current)
      dirty.current = false
      dirtySince.current = 0
      etag.current = o.doc.etag
      editor.commands.setContent(o.doc.content, { emitUpdate: false })
      setFile(o.file); setDoc(o.doc); setWriter(o.editing); setConflict(null); setOpenComments(o.openComments); setSave('saved'); setSaveError(''); setVersion((v) => v + 1)
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }, [editor, id, addToast])

  const takeOver = async () => {
    try {
      await docsApi.editing(id, true)
      claimed.current = true
      active.current = Date.now()
      // Nothing typed here yet: start from their newest text. Otherwise the next save says if the two differ.
      if (!dirty.current) await reload()
      setWriter(null)
      if (dirty.current) void saveNow()
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
  }

  // The pen is kept while this person is active; left alone for five minutes it is free again.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!claimed.current) return
      if (Date.now() - active.current > IDLE_MS && !dirty.current) { claimed.current = false; void docsApi.stopEditing(id).catch(() => {}); return }
      docsApi.editing(id).catch((e) => {
        const r = refusal(e)
        if (r?.status === 423) { claimed.current = false; setWriter({ by: r.by ?? null, at: r.at ?? new Date().toISOString() }) }
      })
    }, 30_000)
    return () => window.clearInterval(t)
  }, [id])

  // While nothing is being typed here: status, comments and (for a reader) the newest text follow the server.
  useEffect(() => {
    if (!editor) return
    const t = window.setInterval(async () => {
      if (document.hidden || dirty.current || saving.current) return
      try {
        const o = await docsApi.open(id)
        if (dirty.current || saving.current) return
        setFile(o.file); setOpenComments(o.openComments); setWriter(o.editing)
        if (o.doc.etag !== etag.current) {
          etag.current = o.doc.etag
          editor.commands.setContent(o.doc.content, { emitUpdate: false })
          setDoc(o.doc)
          setVersion((v) => v + 1)
        } else setDoc((d) => ({ ...d, submittedRevision: o.doc.submittedRevision, approvedRevision: o.doc.approvedRevision, liveRevision: o.doc.liveRevision, metaTitle: o.doc.metaTitle, metaDescription: o.doc.metaDescription, pageUrl: o.doc.pageUrl }))
      } catch { /* offline for a moment */ }
    }, 20_000)
    return () => window.clearInterval(t)
  }, [editor, id])

  // Opening it counts as having seen it; leaving saves what is not saved and gives the pen back.
  useEffect(() => {
    void docsApi.seen(id).catch(() => {})
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current || saving.current) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      window.clearTimeout(timer.current)
    }
  }, [id])
  useEffect(() => () => {
    void (async () => {
      try { await saveNow() } catch { /* the page is gone */ }
      if (claimed.current) void docsApi.stopEditing(id).catch(() => {})
      void docsApi.seen(id).catch(() => {})
    })()
  }, [saveNow, id])

  // ----- Pictures, Word files -----

  insertPictures.current = (files, pos) => {
    if (!editor || !editable) return
    void (async () => {
      setBusyImage(true)
      try {
        for (const f of files) {
          if (!PICTURE_TYPES.includes(f.type)) { addToast({ type: 'error', message: `${f.name}: only PNG, JPG, GIF and WebP pictures go into a document` }); continue }
          if (f.size > MAX_PICTURE) { addToast({ type: 'error', message: `${f.name} is larger than 10 MB` }); continue }
          const r = await docsApi.uploadImage(id, f)
          const node = { type: 'docImage', attrs: { imageId: r.id, alt: '' } }
          if (pos !== undefined) editor.chain().focus().insertContentAt(pos, node).run()
          else editor.chain().focus().insertContent(node).run()
        }
      } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setBusyImage(false) }
    })()
  }
  pasteOwnLink.current = (url) => {
    if (!editor || !editable) return
    // The address goes in at once, where the cursor is. Its name takes its place when it is known and the
    // address still stands there as it was pasted.
    const at = editor.state.selection.from
    putLink(editor, url, url)
    void nameOfLink(url).then((name) => {
      if (!name || name === url || editor.isDestroyed || !editor.isEditable) return
      const found: { pos: number; size: number; marks: Parameters<typeof editor.schema.text>[1] }[] = []
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === url && node.marks.some((m) => m.type.name === 'link' && m.attrs.href === url)) found.push({ pos, size: node.nodeSize, marks: node.marks })
      })
      const hit = found.sort((a, b) => Math.abs(a.pos - at) - Math.abs(b.pos - at))[0]
      if (hit) editor.view.dispatch(editor.state.tr.replaceWith(hit.pos, hit.pos + hit.size, editor.schema.text(name, hit.marks)))
    })
  }
  const pictureInput = useRef<HTMLInputElement>(null)
  const wordInput = useRef<HTMLInputElement>(null)
  const bringInWord = async (f: File) => {
    if (!editor) return
    setWorking('Reading the Word file')
    try {
      const page = await docsApi.convertWord(projectKey, f, f.name)
      const taken = await takeInHtml(page.html, id)
      if (editor.isEmpty) editor.commands.setContent(taken.html, { emitUpdate: true })
      else editor.chain().focus().insertContent(taken.html).run()
      addToast({ type: 'success', message: `${f.name} was added to the text${taken.pictures ? `, with ${taken.pictures} picture${taken.pictures === 1 ? '' : 's'}` : ''}${taken.dropped ? `. ${taken.dropped} picture${taken.dropped === 1 ? '' : 's'} could not be brought in` : ''}` })
    } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setWorking('') }
  }
  const takeOut = async (how: 'word' | 'web' | 'print') => {
    if (!editor) return
    setMenu(null)
    setWorking(how === 'print' ? 'Getting it ready to print' : 'Making the file')
    try { await (how === 'word' ? exportWord(editor, file.name) : how === 'web' ? exportWebPage(editor, file.name) : printDoc(editor, file.name)) }
    catch (e) { addToast({ type: 'error', message: errMsg(e) }) } finally { setWorking('') }
  }

  // ----- Name, keys, measures -----

  const rename = async () => {
    const next = name.trim()
    if (!next || next === file.name) { setName(file.name); return }
    try { setFile((await projectsApi.updateFile(id, { name: next })).file) } catch (e) { setName(file.name); addToast({ type: 'error', message: errMsg(e) }) }
  }
  useEffect(() => { document.title = `${file.name} · Metriq` }, [file.name])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const k = e.key?.toLowerCase()
      if (k === 'f') { e.preventDefault(); setFinding(true) }
      else if (k === 's') { e.preventDefault(); void saveNow() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [saveNow])

  // The bar stays at the top of the page; the side panel fills the height that is left under it.
  const head = useRef<HTMLDivElement>(null)
  // `pad` is the page area's own padding: a pinned element is placed inside it, so the bar is pulled up by that much to sit
  // right under the top bar, and what is pinned below the bar is placed from the same line.
  const [box, setBox] = useState({ head: 150, height: 600, top: 64, pad: 28 })
  useEffect(() => {
    const el = head.current
    const main = el?.closest('main')
    if (!el || !main) return
    const measure = () => setBox({ head: el.offsetHeight, height: main.clientHeight, top: main.getBoundingClientRect().top, pad: parseFloat(getComputedStyle(main).paddingTop) || 0 })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    ro.observe(main)
    return () => ro.disconnect()
  }, [])

  const members = useMemo<PersonRef[]>(() => first.members.map((m) => ({ id: m.id, name: m.name })), [first.members])
  const back = first.member ? `/app/projects/${projectKey}?view=content` : '/app/projects/shared'
  const tab = (p: Panel, label: string, icon: ReactNode, count?: number) => (
    <button type="button" title={label} aria-pressed={panel === p} onClick={() => showPanel(panel === p ? null : p)} className={cn('inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium transition-colors', panel === p ? 'bg-primary/10 text-primary-ink' : 'text-ink-muted hover:bg-slate-100 hover:text-ink')}>
      {icon}<span className="hidden 2xl:inline">{label}</span>{!!count && <span className="rounded-full bg-yellow-subtle px-1.5 text-[11px] font-semibold tabular-nums text-yellow-ink">{count}</span>}
    </button>
  )

  return (
    <div className="-mx-4 -mt-4 sm:-mx-8 sm:-mt-7" style={{ ['--doc-head' as string]: `${box.head}px` }}>
      <div ref={head} className="sticky z-20 border-b border-line bg-card shadow-xs" style={{ top: -box.pad }}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2">
          <BackLink to={back} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><ArrowLeft size={16} /></BackLink>
          <FileText size={18} className="shrink-0 text-primary-ink" />
          <div className="min-w-[140px] flex-1 basis-[220px]">
            <input
              value={name} disabled={!file.canEdit} aria-label="Name of the document" maxLength={200}
              onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(file.name); e.currentTarget.blur() } }}
              className="w-full truncate rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-[15px] font-semibold text-ink hover:border-line focus:border-primary focus:outline-none disabled:hover:border-transparent"
            />
            <p className="flex items-center gap-2 truncate px-1.5 text-[12px] text-ink-muted">
              <span className="truncate">{first.project.name}{file.category ? ` · ${file.category.name}` : ''}</span>
              <SaveState state={save} error={saveError} canWrite={canWrite} at={doc.updatedAt} onRetry={() => void saveNow()} />
            </p>
          </div>
          <StatusMenu file={file} members={members} onChanged={setFile} />
          <WaitingFor file={file} className="hidden max-w-[180px] lg:inline" />
          <ChangedBadge file={file} onClick={() => showChanges(compareChoices(doc, seen).find((c) => c.key === (file.doc?.changedSinceApproval ? 'approved' : 'live')) ?? null)} />
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <WorkflowButtons file={file} members={members} onChanged={(f) => { setFile(f); void refreshFile(); setVersion((v) => v + 1) }} before={async () => { if (!(await saveNow())) throw new Error('The text could not be saved, so nothing was sent. See the message at the top of the page.') }} />
            <HandOver file={file} members={members} onChanged={setFile} />
            <span className="mx-0.5 hidden h-5 w-px bg-line sm:block" />
            {tab('changes', 'What changed', <GitCompareArrows size={15} />)}
            {tab('history', 'Versions', <History size={15} />)}
            {tab('comments', 'Comments', <MessageSquare size={15} />, openComments)}
            {tab('details', 'Details', <Info size={15} />)}
            <button type="button" title="Copy the link to this page" aria-label="Copy the link to this page" onClick={() => void copyLink(pageUrl(projectKey, id), 'this page', addToast)} className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-ink-muted transition-colors hover:bg-slate-100 hover:text-ink"><Link2 size={15} /><span className="hidden 2xl:inline">Copy link</span></button>
            <button type="button" title="More" aria-label="More" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><MoreHorizontal size={16} /></button>
          </div>
        </div>
        {editor && editable && <Toolbar editor={editor} busyImage={busyImage} onPickImage={() => pictureInput.current?.click()} onFind={() => setFinding(true)} onPickLink={first.member ? () => setLinking(true) : undefined} />}
        {editor && finding && <FindBar editor={editor} canReplace={editable} onClose={() => setFinding(false)} />}
        {writer && (
          <Banner tone="amber" icon={<PenLine size={15} />}>
            <span className="flex-1"><b className="font-semibold">{writer.by?.name ?? 'Someone else'}</b> is writing in this document now, so you can read it but not change it.{dirty.current && ' What you typed here is not saved yet.'}</span>
            {canWrite && <BannerBtn onClick={takeOver}>Take over</BannerBtn>}
          </Banner>
        )}
        {conflict && (
          <Banner tone="red" icon={<AlertTriangle size={15} />}>
            <span className="flex-1">{conflict.by?.name ?? 'Someone'} changed this document{conflict.at ? ` ${fmtAgo(conflict.at)}` : ''} after you opened it, so your text was not saved over theirs.</span>
            <BannerBtn onClick={() => void reload()}>Take their text</BannerBtn>
            <BannerBtn onClick={() => { setConflict(null); void saveNow(true) }}>Keep mine</BannerBtn>
          </Banner>
        )}
        {seenNote && !writer && !conflict && (
          <Banner tone="blue" icon={<GitCompareArrows size={15} className="text-primary-ink" />}>
            <span className="flex-1">This document changed since you last opened it{doc.updatedBy ? `: ${doc.updatedBy.name}, ${fmtAgo(doc.updatedAt)}` : ''}.</span>
            <BannerBtn onClick={() => { setSeenNote(false); showChanges(compareChoices(doc, seen).find((c) => c.key === 'seen') ?? null) }}>See what changed</BannerBtn>
            <button type="button" aria-label="Close" onClick={() => setSeenNote(false)} className="rounded p-1 text-ink-muted hover:text-ink"><X size={14} /></button>
          </Banner>
        )}
        {!canWrite && !writer && <p className="border-t border-line bg-slate-50 px-4 py-1.5 text-[12.5px] text-ink-muted">You can read this document and comment on it, but not change the text.</p>}
        {editor && <StatusLine editor={editor} zoom={zoom} onZoom={setZoom} working={working} />}
      </div>

      <div className="flex items-start">
        {editor && <Outline editor={editor} top={box.head - box.pad} height={box.height - box.head} />}
        <div className="min-w-0 flex-1 px-0 py-0 sm:px-5 sm:py-5" onMouseDown={(e) => { if (e.target === e.currentTarget && editable) { e.preventDefault(); editor?.commands.focus('end') } }}>
          <div className="doc-sheet" style={zoom === 100 ? undefined : { zoom: zoom / 100 }}>
            <EditorContent editor={editor} />
          </div>
        </div>
        {panel && (
          <aside
            aria-label={panel}
            className={cn('z-10 flex w-full max-w-[400px] shrink-0 flex-col border-l border-line bg-card', wide ? 'sticky' : 'fixed right-0 shadow-xl')}
            style={wide ? { top: box.head - box.pad, height: Math.max(240, box.height - box.head) } : { top: box.top + box.head, height: Math.max(240, box.height - box.head) }}
          >
            <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
              <h2 className="flex-1 text-body-md font-semibold text-ink">{panel === 'changes' ? 'What changed' : panel === 'history' ? 'Versions' : panel === 'comments' ? 'Comments' : 'Details'}</h2>
              <button type="button" aria-label="Close the panel" onClick={() => showPanel(null)} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><X size={15} /></button>
            </div>
            <div className="min-h-0 flex-1">
              {panel === 'changes' && <ChangesPanel fileId={id} doc={doc} seen={seen} compare={compare} onCompare={setCompare} version={version} />}
              {panel === 'history' && <HistoryPanel fileId={id} version={version} onCompare={showChanges} onRestored={() => void reload()} />}
              {panel === 'comments' && <CommentsPanel fileId={id} editor={editor} version={version} onCount={setOpenComments} />}
              {panel === 'details' && <DetailsPanel file={file} doc={doc} categories={first.categories} members={members} version={version} onFile={setFile} onMeta={(m) => setDoc((d) => ({ ...d, ...m }))} />}
            </div>
          </aside>
        )}
      </div>

      <input ref={pictureInput} type="file" accept={PICTURE_TYPES.join(',')} multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; if (f.length) insertPictures.current(f) }} />
      <input ref={wordInput} type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void bringInWord(f) }} />
      {linking && editor && <LinkPicker projectKey={projectKey} not={{ kind: 'page', id }} onPick={(picked) => { setLinking(false); if (editable && picked[0]) putLink(editor, picked[0].url, picked[0].name) }} onClose={() => setLinking(false)} />}
      {menu && (
        <FloatingMenu anchor={menu} onClose={() => setMenu(null)} width={230}>
          {editable && <MenuButton onClick={() => { setMenu(null); wordInput.current?.click() }}><FileUp size={14} className="text-ink-muted" />Add a Word file to the text</MenuButton>}
          <MenuButton onClick={() => void takeOut('word')}><Download size={14} className="text-ink-muted" />Download for Word</MenuButton>
          <MenuButton onClick={() => void takeOut('web')}><Download size={14} className="text-ink-muted" />Download as a web page</MenuButton>
          <MenuButton onClick={() => void takeOut('print')}><Printer size={14} className="text-ink-muted" />Print or save as PDF</MenuButton>
          <div className="my-1 border-t border-line" />
          <MenuButton onClick={() => { setMenu(null); void copyLink(pageUrl(projectKey, id), 'this page', addToast) }}><Link2 size={14} className="text-ink-muted" />Copy the link to this page</MenuButton>
          <div className="my-1 border-t border-line" />
          <MenuButton onClick={() => { setMenu(null); setFinding(true) }}><Search size={14} className="text-ink-muted" />Find{editable ? ' and replace' : ''}</MenuButton>
        </FloatingMenu>
      )}
    </div>
  )
}

function SaveState({ state, error, canWrite, at, onRetry }: { state: 'saved' | 'dirty' | 'saving' | 'error'; error: string; canWrite: boolean; at: string; onRetry: () => void }) {
  if (!canWrite) return <span className="shrink-0">Changed {fmtAgo(at)}</span>
  if (state === 'error') return error ? <button type="button" onClick={onRetry} title="Try to save again" className="inline-flex shrink-0 items-center gap-1 font-medium text-danger-ink hover:underline"><CloudOff size={12} />{error}</button> : <span className="inline-flex shrink-0 items-center gap-1 font-medium text-danger-ink"><CloudOff size={12} />Not saved</span>
  if (state === 'saved') return <span className="inline-flex shrink-0 items-center gap-1"><Check size={12} className="text-green-ink" />Saved</span>
  return <span className="inline-flex shrink-0 items-center gap-1"><Loader2 size={12} className="animate-spin" />Saving</span>
}

/** Words and characters (of the selection, when there is one) and the zoom. */
function StatusLine({ editor, zoom, onZoom, working }: { editor: Editor; zoom: number; onZoom: (z: number) => void; working: string }) {
  const c = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const { from, to, empty } = e.state.selection
      const picked = empty ? '' : e.state.doc.textBetween(from, to, ' ')
      return { ...countsOf(e), selWords: picked.trim() ? picked.trim().split(/\s+/).length : 0, selChars: picked.length }
    },
  })
  return (
    <div className="flex items-center gap-3 border-t border-line bg-slate-50 px-4 py-1 text-[12px] tabular-nums text-ink-muted">
      <span>{c.selWords ? `${c.selWords.toLocaleString()} of ` : ''}{c.words.toLocaleString()} words</span>
      <span className="hidden sm:inline">{c.selWords ? `${c.selChars.toLocaleString()} of ` : ''}{c.characters.toLocaleString()} characters</span>
      {working && <span className="inline-flex items-center gap-1.5 text-ink"><Loader2 size={12} className="animate-spin" />{working}</span>}
      <label className="ml-auto flex items-center gap-1.5">Zoom
        <select value={zoom} onChange={(e) => onZoom(Number(e.target.value))} className="h-6 rounded border border-line bg-card px-1 text-[12px] text-ink">{ZOOMS.map((z) => <option key={z} value={z}>{z}%</option>)}</select>
      </label>
    </div>
  )
}

/** The headings of the document at its left: click one to go there. The one being read is marked. */
function Outline({ editor, top, height }: { editor: Editor; top: number; height: number }) {
  const items = useEditorState({ editor, selector: ({ editor: e }) => outlineOf(e) })
  const nav = useRef<HTMLElement>(null)
  const [at, setAt] = useState<number | null>(null)
  const many = items.length >= 2
  // The heading being read: the last one that has passed under the bar at the top.
  useEffect(() => {
    const main = nav.current?.closest('main')
    if (!main || !many) return
    let frame = 0
    const find = () => {
      frame = 0
      const line = main.getBoundingClientRect().top + main.clientHeight - height + 40
      let now: number | null = null
      for (const h of outlineOf(editor)) {
        const el = editor.view.nodeDOM(h.pos)
        if (!(el instanceof HTMLElement)) continue
        if (now !== null && el.getBoundingClientRect().top > line) break
        now = h.pos
      }
      setAt(now)
    }
    const later = () => { if (!frame) frame = requestAnimationFrame(find) }
    find()
    main.addEventListener('scroll', later, { passive: true })
    editor.on('update', later)
    return () => { main.removeEventListener('scroll', later); editor.off('update', later); if (frame) cancelAnimationFrame(frame) }
  }, [editor, many, height])
  if (!many) return <div className="hidden w-4 shrink-0 2xl:block" />
  const go = (pos: number) => {
    const el = editor.view.nodeDOM(pos)
    if (el instanceof HTMLElement) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return (
    <nav ref={nav} aria-label="Outline" className="sticky hidden w-[304px] shrink-0 self-start overflow-y-auto overscroll-contain py-5 pl-6 pr-3 2xl:block" style={{ top, maxHeight: Math.max(200, height) }}>
      <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Outline</p>
      <ul className="border-l border-line">
        {items.map((h) => (
          <li key={h.pos}>
            <button
              type="button" onClick={() => go(h.pos)} title={h.text} aria-current={at === h.pos ? 'location' : undefined} style={{ paddingLeft: 12 + Math.max(0, h.level - 1) * 12 }}
              className={cn(
                '-ml-px block w-full rounded-r-md border-l-2 border-transparent py-1.5 pr-2 text-left text-[13px] leading-snug text-ink-muted transition-colors hover:bg-slate-100 hover:text-ink',
                h.level <= 1 && 'font-medium text-ink',
                at === h.pos && 'border-primary bg-primary/10 text-primary-ink hover:bg-primary/10 hover:text-primary-ink',
              )}
            >
              <span className="line-clamp-2">{h.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function FindBar({ editor, canReplace, onClose }: { editor: Editor; canReplace: boolean; onClose: () => void }) {
  const [term, setTerm] = useState(() => { const { from, to, empty } = editor.state.selection; const t = empty ? '' : editor.state.doc.textBetween(from, to, ' '); return t.length <= 80 ? t : '' })
  const [replace, setReplace] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const s = useEditorState({ editor, selector: ({ editor: e }) => { const x = searchOf(e); return { n: x.results.length, i: x.index } } })
  const show = () => requestAnimationFrame(() => document.querySelector('.doc-found-current')?.scrollIntoView({ block: 'center' }))
  useEffect(() => { editor.commands.setSearch(term, matchCase); show() }, [editor, term, matchCase])
  useEffect(() => () => { editor.commands.setSearch('') }, [editor])
  const step = (dir: 1 | -1) => { editor.commands.searchStep(dir); show() }
  const inputCls = 'h-7 w-44 rounded-md border border-line bg-card px-2 text-[13px] text-ink focus:border-primary focus:outline-none'
  const btn = 'flex h-7 items-center justify-center rounded-md px-2 text-[12.5px] font-medium text-ink-muted hover:bg-slate-100 hover:text-ink disabled:opacity-40'
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line bg-card px-3 py-1.5" onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <Search size={14} className="text-ink-faint" />
      <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1) } }} placeholder="Find in the document" aria-label="Find" className={inputCls} />
      <span className="w-16 text-[12px] tabular-nums text-ink-muted">{term ? (s.n ? `${s.i + 1} of ${s.n}` : 'Not found') : ''}</span>
      <button type="button" title="Previous" aria-label="Previous" disabled={!s.n} onClick={() => step(-1)} className={btn}><ChevronUp size={15} /></button>
      <button type="button" title="Next" aria-label="Next" disabled={!s.n} onClick={() => step(1)} className={btn}><ChevronDown size={15} /></button>
      <button type="button" title="Match capital letters" aria-pressed={matchCase} onClick={() => setMatchCase((v) => !v)} className={cn(btn, matchCase && 'bg-primary/10 text-primary-ink')}><CaseSensitive size={16} /></button>
      {canReplace && (
        <>
          <span className="mx-1 h-5 w-px bg-line" />
          <input value={replace} onChange={(e) => setReplace(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); editor.commands.replaceFound(replace); show() } }} placeholder="Replace with" aria-label="Replace with" className={inputCls} />
          <button type="button" disabled={!s.n} onClick={() => { editor.commands.replaceFound(replace); show() }} className={btn}>Replace</button>
          <button type="button" disabled={!s.n} onClick={() => editor.commands.replaceAllFound(replace)} className={btn}>Replace all</button>
        </>
      )}
      <button type="button" aria-label="Close find" onClick={onClose} className={cn(btn, 'ml-auto w-7 px-0')}><X size={15} /></button>
    </div>
  )
}
