import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, FolderInput, GripVertical, Import, Link2, MessageSquare, MoreHorizontal, Plus, ScrollText, Search, Settings2, Trash2, X } from 'lucide-react'
import { Button } from '../../../../components/ui/Button'
import { Modal } from '../../../../components/ui/Modal'
import { useToast } from '../../../../components/ui/Toast'
import { PersonAvatar, fieldCls, fmtAgo, fmtDateTime } from '../../../../components/projects/pmUi'
import { useAuth } from '../../../../lib/auth'
import { errMsg, projectsApi, type FileStatus, type NameTaken, type PersonRef, type PmFileItem } from '../../../../lib/projectsApi'
import { docsApi, type ContentMap, type ContentPage, type ContentSection } from '../../../../lib/pmDocsApi'
import { cn } from '../../../../lib/cn'
import { CATEGORY_TONES, CategoriesDialog, FloatingMenu, LiveLink, MenuButton, STATUSES } from '../FileStatus'
import { copyLink, pageUrl } from '../projectLinks'
import { ChangedBadge, HandOver, StatusMenu, WorkflowButtons } from './workflow'
import { PeriodSummary } from './PeriodSummary'
import { AlreadyHere, CopiesBar, askNames } from '../Copies'

/**
 * The Content tab of a project: every page the team writes, by section (Home page, Services,
 * Blogs...), in the team's own order. One line a page: where it stands, who wrote it, who
 * approved it, who it is with now, and whether it changed since you last looked.
 * This is the list the team used to keep in a spreadsheet of links.
 */

/** Whose pages: a ready-made choice, or one person ("p:<their id>"). */
type Who = '' | 'mine' | 'with-me' | 'to-approve' | 'unseen' | `p:${string}`

// The import window reads documents with the editor's own code, so it loads only when it is opened.
const ImportDialog = lazy(() => import('./ImportDialog'))

export function ContentView({ projectKey }: { projectKey: string }) {
  const { user } = useAuth()
  const { addToast } = useToast()
  const navigate = useNavigate()
  const [data, setData] = useState<ContentMap | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<FileStatus | 'NONE' | ''>('')
  const [who, setWho] = useState<Who>('')
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState<{ sectionId: string | null } | null>(null)
  // A page of that name is in the project already: open it, or make another all the same.
  const [taken, setTaken] = useState<{ found: NameTaken; sectionId: string | null } | null>(null)
  const [managing, setManaging] = useState(false)
  const [importing, setImporting] = useState(false)
  const [deleting, setDeleting] = useState<ContentPage | null>(null)
  // Pages ticked to delete together (duplicates, pages nobody needs), and the window that asks first.
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [removing, setRemoving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{ anchor: HTMLElement; page: ContentPage; section: ContentSection } | null>(null)
  const drag = useRef<{ id: string; from: string | null } | null>(null)
  const [over, setOver] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setData(await docsApi.content(projectKey)); setError('') } catch (e) { setError(errMsg(e)) }
  }, [projectKey])
  useEffect(() => { void load() }, [load])
  // Someone else approves or hands over while this list is open: it follows by itself.
  useEffect(() => {
    const t = window.setInterval(() => { if (!document.hidden && !drag.current) void load() }, 30_000)
    return () => window.clearInterval(t)
  }, [load])

  const all = useMemo(() => (data?.sections ?? []).flatMap((s) => s.pages), [data])
  // The numbers of the period are asked again when a page changes hands or words (not on every look at the list).
  const stamp = useMemo(() => all.reduce((n, p) => n + (p.doc?.revision ?? 0) + (p.status ? p.status.length : 0), all.length), [all])
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of all) m.set(p.status ?? 'NONE', (m.get(p.status ?? 'NONE') ?? 0) + 1)
    return m
  }, [all])
  const term = q.trim().toLowerCase()
  // One person picked: the pages they started or changed last, and their numbers for the period.
  const one = who.startsWith('p:') ? who.slice(2) : ''
  const person = one || (who === 'mine' ? user?.id ?? '' : '')
  const shows = (p: ContentPage) =>
    (!term || p.name.toLowerCase().includes(term) || (p.doc?.metaTitle ?? '').toLowerCase().includes(term) || p.uploadedBy.name.toLowerCase().includes(term) || (p.assignee?.name ?? '').toLowerCase().includes(term)) &&
    (!status || (status === 'NONE' ? !p.status : p.status === status)) &&
    (!who || (one ? p.uploadedBy.id === one || p.doc?.updatedBy?.id === one : who === 'mine' ? p.uploadedBy.id === user?.id : who === 'with-me' ? p.assignee?.id === user?.id : who === 'to-approve' ? p.status === 'IN_REVIEW' && p.reviewer?.id === user?.id : p.unseen))
  const filtering = !!term || !!status || !!who

  const patch = (f: PmFileItem) => setData((d) => d && { ...d, sections: d.sections.map((s) => ({ ...s, pages: s.pages.map((p) => (p.id === f.id ? { ...p, ...f } : p)) })) })
  const make = async (name: string, sectionId: string | null) => { const r = await docsApi.create(projectKey, { name, categoryId: sectionId }); navigate(`/app/projects/${projectKey}/docs/${r.file.id}`) }
  const open = (p: ContentPage) => navigate(`/app/projects/${projectKey}/docs/${p.id}`)

  /** Put a page at a place in a section (its own or another) and save the new order. */
  const place = async (pageId: string, sectionId: string | null, before: string | null) => {
    if (!data) return
    const page = all.find((p) => p.id === pageId)
    if (!page || before === pageId) return
    const target = data.sections.find((s) => s.id === sectionId)
    if (!target) return
    const ids = target.pages.filter((p) => p.id !== pageId).map((p) => p.id)
    const at = before ? ids.indexOf(before) : -1
    ids.splice(at < 0 ? ids.length : at, 0, pageId)
    // Shown at once; the server's answer follows.
    setData({ ...data, sections: data.sections.map((s) => {
      const rest = s.pages.filter((p) => p.id !== pageId)
      return s.id === sectionId ? { ...s, pages: ids.map((i) => (i === pageId ? page : rest.find((p) => p.id === i)!)) } : { ...s, pages: rest }
    }) })
    try { await docsApi.order(projectKey, { pages: { categoryId: sectionId, ids } }) } catch (e) { addToast({ type: 'error', message: errMsg(e) }) }
    void load()
  }
  const nudge = (section: ContentSection, page: ContentPage, dir: 1 | -1) => {
    const i = section.pages.findIndex((p) => p.id === page.id)
    const j = i + dir
    if (j < 0 || j >= section.pages.length) return
    const rest = section.pages.filter((p) => p.id !== page.id)
    void place(page.id, section.id, rest[j]?.id ?? null)
  }

  if (error && !data) return <p className="mt-10 text-center text-body-md text-ink-muted">{error}</p>
  if (!data) return <div className="mt-4 space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-12 animate-pulse rounded-card bg-slate-100" />)}</div>
  const canOrder = data.perms.canAdd && !filtering
  const sections = data.sections.filter((s) => s.id !== null || s.pages.length > 0)
  const live = counts.get('LIVE') ?? 0
  // Tick boxes show when this person may delete at least one page. Only pages that are on screen count as ticked:
  // a page hidden by the search, by a filter or inside a closed section is never deleted unseen.
  const ticks = all.some((p) => p.canDelete)
  const onScreen = sections.flatMap((s) => (closed.has(s.id ?? 'none') && !filtering ? [] : s.pages.filter(shows)))
  const picked = onScreen.filter((p) => p.canDelete && sel.has(p.id))
  // A tick never opens the window by itself: it is closed here in case the pages it asked about went away
  // (deleted by someone else) while it was open, which leaves it waiting behind the list.
  const tick = (change: (c: Set<string>) => Set<string>) => { setRemoving(false); setSel(change) }

  /** Every ticked page to the Trash, one after the other; says how many went and why the rest did not. */
  const removePicked = async () => {
    if (busy) return
    setBusy(true)
    let gone = 0
    let why = ''
    for (const p of picked) {
      try { await projectsApi.trashFile(p.id); gone++ } catch (e) { why = errMsg(e) }
    }
    const left = picked.length - gone
    setBusy(false); setRemoving(false); setSel(new Set())
    if (gone) addToast({ type: left ? 'error' : 'success', message: `${gone} ${gone === 1 ? 'page' : 'pages'} moved to the Trash of the Files tab${left ? `. ${left} could not be deleted: ${why}` : ', where they stay for 30 days.'}` })
    else addToast({ type: 'error', message: why || 'Nothing was deleted' })
    await load()
  }

  return (
    <div className="mt-1">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <Pill active={!status} onClick={() => setStatus('')}>All <b className="font-semibold tabular-nums">{all.length}</b></Pill>
          {STATUSES.filter((s) => counts.get(s.key)).map((s) => (
            <Pill key={s.key} active={status === s.key} onClick={() => setStatus(status === s.key ? '' : s.key)}><span className={cn('h-2 w-2 rounded-full', s.dot)} />{s.label} <b className="font-semibold tabular-nums">{counts.get(s.key)}</b></Pill>
          ))}
          {!!counts.get('NONE') && <Pill active={status === 'NONE'} onClick={() => setStatus(status === 'NONE' ? '' : 'NONE')}>No status <b className="font-semibold tabular-nums">{counts.get('NONE')}</b></Pill>}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="w-48"><select aria-label="Whose pages" value={who} onChange={(e) => setWho(e.target.value as Who)} className={cn(fieldCls, 'h-8 text-[12.5px]')}>
            <option value="">Everyone's pages</option>
            <option value="mine">Written by me</option>
            <option value="with-me">Handed to me</option>
            <option value="to-approve">Waiting for my approval</option>
            <option value="unseen">Changed since I looked</option>
            {data.members.length > 0 && <optgroup label="One person's pages">{data.members.map((m) => <option key={m.id} value={`p:${m.id}`}>{m.name}</option>)}</optgroup>}
          </select></div>
          <div className="relative w-52">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages and people" aria-label="Search pages" className={cn(fieldCls, 'h-8 pl-8 text-[12.5px]')} />
            {q && <button type="button" onClick={() => setQ('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"><X size={13} /></button>}
          </div>
          {data.perms.canAdd && <Button size="sm" variant="secondary" leadingIcon={<Settings2 size={15} />} onClick={() => setManaging(true)}>Sections</Button>}
          {data.perms.canAdd && <Button size="sm" variant="secondary" leadingIcon={<Import size={15} />} onClick={() => setImporting(true)}>Import</Button>}
          {data.perms.canAdd && <Button size="sm" leadingIcon={<Plus size={15} />} onClick={() => setAdding({ sectionId: null })}>New page</Button>}
        </div>
      </div>

      {all.length > 0 && (
        <div className="mt-3 flex items-center gap-3 text-body-sm text-ink-muted">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-vivid transition-[width]" style={{ width: `${Math.round((live / all.length) * 100)}%` }} /></div>
          <span className="tabular-nums">{live} of {all.length} live · {counts.get('APPROVED') ?? 0} approved · {counts.get('IN_REVIEW') ?? 0} waiting for approval</span>
        </div>
      )}

      {all.length > 0 && <PeriodSummary projectKey={projectKey} person={person} onPerson={(id) => setWho(id ? `p:${id}` : '')} refresh={stamp} />}

      {all.length > 0 && <div className="mt-4 empty:hidden"><CopiesBar projectKey={projectKey} canTidy={data.perms.canAdd} stamp={stamp} onChanged={() => void load()} /></div>}

      {all.length === 0 ? (
        <div className="mt-6 rounded-card border border-dashed border-line-strong bg-card px-6 py-14 text-center">
          <ScrollText size={26} className="mx-auto text-ink-faint" />
          <p className="mt-3 text-body-lg font-medium text-ink">No pages yet</p>
          <p className="mx-auto mt-1 max-w-md text-body-md text-ink-muted">Write each page of the project here: home page, services, blogs. Every change is kept, and a page goes from the writer to approval to whoever builds it.</p>
          {data.perms.canAdd && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button leadingIcon={<Plus size={15} />} onClick={() => setAdding({ sectionId: null })}>Write the first page</Button>
              <Button variant="secondary" leadingIcon={<Import size={15} />} onClick={() => setImporting(true)}>Import from Google Sheets, Docs or Word</Button>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {picked.length > 0 && (
            <div className="sticky top-2 z-10 flex animate-rise-in flex-wrap items-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-body-sm shadow-raised">
              <span className="mr-1 inline-flex h-6 items-center rounded-md bg-primary/10 px-2 font-medium tabular-nums text-primary-ink">{picked.length} selected</span>
              <Button size="sm" variant="danger" leadingIcon={<Trash2 size={14} />} onClick={() => setRemoving(true)}>Delete</Button>
              <button type="button" className="ml-auto text-ink-muted hover:text-ink" onClick={() => setSel(new Set())}>Clear</button>
            </div>
          )}
          {sections.map((s) => {
            const key = s.id ?? 'none'
            const pages = s.pages.filter(shows)
            const tickable = pages.filter((p) => p.canDelete)
            if (filtering && pages.length === 0) return null
            const shut = closed.has(key) && !filtering
            const tone = CATEGORY_TONES[s.color] ?? CATEGORY_TONES.slate
            const done = s.pages.filter((p) => p.status === 'LIVE').length
            return (
              <section
                key={key} className={cn('overflow-hidden rounded-card border bg-card', over === `s:${key}` ? 'border-primary ring-2 ring-primary/20' : 'border-line')}
                onDragOver={(e) => { if (drag.current && canOrder) { e.preventDefault(); setOver(`s:${key}`) } }}
                onDrop={(e) => { if (!drag.current || !canOrder) return; e.preventDefault(); const d = drag.current; drag.current = null; setOver(null); void place(d.id, s.id, null) }}
              >
                <header className="flex items-center gap-2 border-b border-line bg-slate-50/70 px-3 py-2">
                  <button type="button" aria-expanded={!shut} onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(key)) n.delete(key); else n.add(key); return n })} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    {shut ? <ChevronRight size={15} className="shrink-0 text-ink-faint" /> : <ChevronDown size={15} className="shrink-0 text-ink-faint" />}
                    <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', tone?.dot)} />
                    <span className="truncate text-body-md font-semibold text-ink">{s.name}</span>
                    <span className="shrink-0 text-body-sm tabular-nums text-ink-muted">{filtering ? `${pages.length} of ${s.pages.length}` : s.pages.length}{s.pages.length > 0 && ` · ${done} live`}</span>
                  </button>
                  {data.perms.canAdd && <button type="button" onClick={() => setAdding({ sectionId: s.id })} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-ink-muted hover:bg-slate-100 hover:text-ink"><Plus size={14} />Add page</button>}
                </header>
                {!shut && (pages.length === 0 ? <p className="px-4 py-5 text-body-sm text-ink-muted">No pages in this section yet{canOrder ? ': add one, or drag one here.' : '.'}</p> : (
                  <div className="overflow-x-auto">
                    {/* By the width of the window, so that a laptop (1280 px, the menu open) shows every page's name,
                        its next step and its menu without scrolling sideways:
                        - below 1600 px: Page, Status, Handed to, Next step. Who changed it last, when and how many
                          words go on a line under the name; who approved it (or who it waits for) under the status.
                          From 1240 px the next step has room for its two buttons side by side ("Ask for changes"
                          and "Approve", 234 px of buttons in 256); below that they sit one over the other (164).
                        - 1600 to 1799 px: all eight columns, each as wide as the widest thing it holds.
                        - from 1800 px: all eight columns, roomy.
                        The widths sit on the header cells (a fixed table takes them from its first row), so a column
                        that is hidden takes its width with it. The name gets what the others leave, and the table is
                        never narrower than the others plus 170 px for a name. */}
                    <table className={cn('w-full table-fixed text-body-md', ticks ? 'min-w-[730px] min-[1240px]:min-w-[822px] min-[1600px]:min-w-[1106px]' : 'min-w-[706px] min-[1240px]:min-w-[798px] min-[1600px]:min-w-[1082px]')}>
                      <thead>
                        <tr className="border-b border-line text-left text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
                          <th className={cn('pl-2', ticks ? 'w-[52px]' : 'w-7')}>
                            {ticks && tickable.length > 0 && (
                              <span className="flex items-center gap-1.5"><span className="w-3.5 shrink-0" />
                                <input type="checkbox" checked={tickable.every((p) => sel.has(p.id))} onChange={() => tick((c) => { const n = new Set(c); const on = tickable.every((p) => n.has(p.id)); for (const p of tickable) { if (on) n.delete(p.id); else n.add(p.id) } return n })} className="h-4 w-4 accent-primary" aria-label={`Select every page in ${s.name}`} title={`Select every page in ${s.name}`} />
                              </span>
                            )}
                          </th>
                          <th className="px-2 py-2 font-semibold">Page</th>
                          <th className="w-[172px] px-2 py-2 font-semibold min-[1600px]:w-[152px] min-[1800px]:w-[230px]">Status</th>
                          <th className="hidden w-[120px] px-2 py-2 font-semibold min-[1600px]:table-cell min-[1800px]:w-[150px]">Last change</th>
                          <th className="hidden w-[124px] px-2 py-2 font-semibold min-[1600px]:table-cell min-[1800px]:w-[150px]">Approved by</th>
                          <th className="w-[136px] px-2 py-2 font-semibold min-[1800px]:w-[160px]">Handed to</th>
                          <th className="hidden w-[60px] px-2 py-2 text-right font-semibold min-[1600px]:table-cell min-[1800px]:w-[72px]">Words</th>
                          <th className="w-[164px] px-2 py-2 font-semibold min-[1240px]:w-[256px]">Next step</th>
                          <th className="w-9" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {pages.map((p) => (
                          <tr
                            key={p.id} draggable={canOrder && !!p.canWrite} className={cn('group hover:bg-slate-50', over === p.id && 'shadow-[inset_0_2px_0_rgb(var(--primary))]')}
                            onDragStart={(e) => { drag.current = { id: p.id, from: s.id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', p.name) }}
                            onDragEnd={() => { drag.current = null; setOver(null) }}
                            onDragOver={(e) => { if (drag.current && canOrder) { e.preventDefault(); e.stopPropagation(); setOver(p.id) } }}
                            onDrop={(e) => { if (!drag.current || !canOrder) return; e.preventDefault(); e.stopPropagation(); const d = drag.current; drag.current = null; setOver(null); void place(d.id, s.id, p.id) }}
                          >
                            <td className="pl-2 text-ink-faint">
                              <span className="flex items-center gap-1.5">
                                {canOrder && p.canWrite ? <GripVertical size={14} className="shrink-0 cursor-grab opacity-0 group-hover:opacity-100" aria-hidden /> : ticks && <span className="w-3.5 shrink-0" />}
                                {ticks && p.canDelete && <input type="checkbox" checked={sel.has(p.id)} onChange={() => tick((c) => { const n = new Set(c); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n })} className="h-4 w-4 accent-primary" aria-label={`Select ${p.name}`} />}
                              </span>
                            </td>
                            <td className="px-2 py-2">
                              <button type="button" onClick={() => open(p)} className="flex max-w-full items-center gap-2 text-left">
                                <span className={cn('h-2 w-2 shrink-0 rounded-full', p.unseen ? 'bg-primary' : 'bg-transparent')} title={p.unseen ? 'New or changed since you last opened it' : undefined} />
                                <span className="min-w-0 font-medium text-ink hover:text-primary-ink hover:underline break-words max-[1599px]:line-clamp-3 min-[1600px]:max-[1799px]:line-clamp-2 min-[1800px]:truncate" title={p.name}>{p.name}</span>
                                {p.openComments > 0 && <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-yellow-subtle px-1.5 text-[11px] font-semibold tabular-nums text-yellow-ink" title={`${p.openComments} open comment${p.openComments === 1 ? '' : 's'}`}><MessageSquare size={10} />{p.openComments}</span>}
                              </button>
                              {p.doc?.metaTitle && <p className="ml-4 truncate text-body-sm text-ink-muted" title={`Meta title: ${p.doc.metaTitle}`}>{p.doc.metaTitle}</p>}
                              {/* Below 1600 px of window: what the Last change and Words columns say. */}
                              <p className="ml-4 mt-0.5 text-[11.5px] tabular-nums text-ink-faint min-[1600px]:hidden" title={`Last changed ${fmtDateTime(p.doc?.updatedAt ?? p.updatedAt)}`}>{(p.doc?.updatedBy ?? p.uploadedBy).name} · {fmtAgo(p.doc?.updatedAt ?? p.updatedAt)} · {(p.doc?.words ?? 0).toLocaleString()} {p.doc?.words === 1 ? 'word' : 'words'}</p>
                            </td>
                            <td className="px-2 py-2">
                              <div className="flex flex-wrap items-center gap-1.5"><StatusMenu file={p} members={data.members as PersonRef[]} onChanged={patch} /><ChangedBadge short file={p} onClick={() => navigate(`/app/projects/${projectKey}/docs/${p.id}?changes=${p.doc?.changedSinceApproval ? 'approved' : 'live'}`)} /></div>
                              <LiveLink file={p} onChanged={patch} />
                              {/* Below 1600 px of window: what the Approved by column says. */}
                              {p.approvedBy
                                ? <p className="mt-1 text-[11.5px] leading-snug text-ink-faint min-[1600px]:hidden" title={p.approvedAt ? `Approved ${fmtDateTime(p.approvedAt)}` : undefined}><CheckCircle2 size={11} className="mr-1 inline align-[-1px] text-green-ink" />Approved by {p.approvedBy.name}</p>
                                : p.status === 'IN_REVIEW' && p.reviewer && <p className="mt-1 text-[11.5px] leading-snug text-ink-faint min-[1600px]:hidden" title={`Sent to ${p.reviewer.name} for approval`}>Waiting for {p.reviewer.name}</p>}
                            </td>
                            <td className="hidden px-2 py-2 min-[1600px]:table-cell"><Person person={p.doc?.updatedBy ?? p.uploadedBy} sub={fmtAgo(p.doc?.updatedAt ?? p.updatedAt)} title={fmtDateTime(p.doc?.updatedAt ?? p.updatedAt)} /></td>
                            <td className="hidden px-2 py-2 min-[1600px]:table-cell">{p.approvedBy ? <Person person={p.approvedBy} sub={p.approvedAt ? fmtAgo(p.approvedAt) : ''} title={p.approvedAt ? fmtDateTime(p.approvedAt) : undefined} icon /> : p.status === 'IN_REVIEW' && p.reviewer ? <Person person={p.reviewer} sub="asked to approve" title={`Sent to ${p.reviewer.name} for approval`} /> : <span className="text-ink-faint">—</span>}</td>
                            <td className="px-2 py-2"><HandOver compact file={p} members={data.members as PersonRef[]} onChanged={patch} /></td>
                            <td className="hidden px-2 py-2 text-right tabular-nums text-ink-muted min-[1600px]:table-cell">{(p.doc?.words ?? 0).toLocaleString()}</td>
                            <td className="px-2 py-2"><div className="flex flex-wrap items-center gap-1.5"><WorkflowButtons file={p} members={data.members as PersonRef[]} onChanged={(f) => { patch(f); void load() }} /></div></td>
                            <td className="pr-2"><button type="button" aria-label={`More for ${p.name}`} aria-haspopup="menu" onClick={(e) => setMenu({ anchor: e.currentTarget, page: p, section: s })} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-slate-100 hover:text-ink"><MoreHorizontal size={15} /></button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </section>
            )
          })}
          {filtering && !sections.some((s) => s.pages.some(shows)) && <p className="py-8 text-center text-body-md text-ink-muted">No page matches. <button type="button" className="font-medium text-primary-ink hover:underline" onClick={() => { setQ(''); setStatus(''); setWho('') }}>Show all</button></p>}
        </div>
      )}

      {menu && (
        <FloatingMenu anchor={menu.anchor} onClose={() => setMenu(null)} width={220}>
          <MenuButton onClick={() => { const p = menu.page; setMenu(null); open(p) }}><ScrollText size={14} className="text-ink-muted" />Open</MenuButton>
          <MenuButton onClick={() => { window.open(`/app/projects/${projectKey}/docs/${menu.page.id}`, '_blank', 'noopener'); setMenu(null) }}><ExternalLink size={14} className="text-ink-muted" />Open in a new tab</MenuButton>
          <MenuButton onClick={() => { const p = menu.page; setMenu(null); void copyLink(pageUrl(projectKey, p.id), `"${p.name}"`, addToast) }}><Link2 size={14} className="text-ink-muted" />Copy link</MenuButton>
          {canOrder && menu.page.canWrite && (
            <>
              <div className="my-1 border-t border-line" />
              <MenuButton onClick={() => { const m = menu; setMenu(null); nudge(m.section, m.page, -1) }}><ArrowUp size={14} className="text-ink-muted" />Move up</MenuButton>
              <MenuButton onClick={() => { const m = menu; setMenu(null); nudge(m.section, m.page, 1) }}><ArrowDown size={14} className="text-ink-muted" />Move down</MenuButton>
              <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Move to section</p>
              <div className="max-h-44 overflow-y-auto">
                {data.sections.filter((s) => s.id !== menu.section.id).map((s) => <MenuButton key={s.id ?? 'none'} onClick={() => { const m = menu; setMenu(null); void place(m.page.id, s.id, null) }}><FolderInput size={14} className="text-ink-muted" /><span className="truncate">{s.name}</span></MenuButton>)}
              </div>
            </>
          )}
          {menu.page.canDelete && <><div className="my-1 border-t border-line" /><MenuButton danger onClick={() => { setDeleting(menu.page); setMenu(null) }}><Trash2 size={14} />Delete</MenuButton></>}
        </FloatingMenu>
      )}
      {adding && <NewPage sections={data.sections} sectionId={adding.sectionId} onClose={() => setAdding(null)} onCreate={async (name, sectionId) => { const [found] = await askNames(projectKey, 'DOC', [name]); if (found) { setAdding(null); setTaken({ found, sectionId }) } else await make(name, sectionId) }} />}
      {taken && <AlreadyHere taken={taken.found} onClose={() => setTaken(null)} onOpen={(id) => navigate(`/app/projects/${projectKey}/docs/${id}`)} onAnother={() => make(taken.found.name, taken.sectionId)} />}
      {importing && <Suspense fallback={null}><ImportDialog projectKey={projectKey} sections={data.sections} canApprove={data.perms.canApprove} onClose={() => setImporting(false)} onDone={() => void load()} /></Suspense>}
      {managing && <CategoriesDialog projectKey={projectKey} categories={data.sections.filter((s) => s.id).map((s) => ({ id: s.id!, name: s.name, color: s.color, count: s.pages.length, canEdit: s.canEdit }))} onClose={() => setManaging(false)} onChanged={() => void load()} />}
      {deleting && (
        <Modal open onClose={() => setDeleting(null)} size="sm" title={`Delete "${deleting.name}"?`} footer={<><Button variant="secondary" onClick={() => setDeleting(null)}>Cancel</Button><Button variant="danger" onClick={async () => { try { await projectsApi.trashFile(deleting.id); setDeleting(null); addToast({ type: 'success', message: `"${deleting.name}" moved to the Trash of the Files tab, where it stays for 30 days.` }); await load() } catch (e) { addToast({ type: 'error', message: errMsg(e) }) } }}>Delete</Button></>}>
          <p className="text-body-md text-ink-muted">It goes to the Trash of the Files tab, where it stays for 30 days and can be brought back with all its versions.</p>
        </Modal>
      )}
      {removing && picked.length > 0 && (
        <Modal open onClose={() => { if (!busy) setRemoving(false) }} size="sm" title={`Delete ${picked.length} ${picked.length === 1 ? 'page' : 'pages'}?`} footer={<><Button variant="secondary" disabled={busy} onClick={() => setRemoving(false)}>Cancel</Button><Button variant="danger" disabled={busy} onClick={() => void removePicked()}>{busy ? 'Deleting' : `Delete ${picked.length} ${picked.length === 1 ? 'page' : 'pages'}`}</Button></>}>
          <ul className="max-h-48 space-y-1 overflow-y-auto text-body-md text-ink">
            {picked.map((p) => <li key={p.id} className="break-words">{p.name}</li>)}
          </ul>
          <p className="mt-3 text-body-md text-ink-muted">{picked.length === 1 ? 'It goes' : 'They go'} to the Trash of the Files tab, where {picked.length === 1 ? 'it stays' : 'they stay'} for 30 days and can be brought back with all {picked.length === 1 ? 'its' : 'their'} versions.</p>
        </Modal>
      )}
    </div>
  )
}

const Pill = ({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" aria-pressed={active} onClick={onClick} className={cn('inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-medium transition-colors', active ? 'border-primary/40 bg-primary/10 text-primary-ink' : 'border-line bg-card text-ink-muted hover:border-line-strong hover:text-ink')}>{children}</button>
)

function Person({ person, sub, title, icon }: { person: PersonRef; sub: string; title?: string; icon?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={title}>
      <PersonAvatar person={person} size={20} />
      <span className="min-w-0"><span className="flex items-center gap-1 truncate text-[12.5px] text-ink">{icon && <CheckCircle2 size={12} className="shrink-0 text-green-ink" />}<span className="truncate">{person.name}</span></span>{sub && <span className="block truncate text-[11.5px] text-ink-faint">{sub}</span>}</span>
    </span>
  )
}

function NewPage({ sections, sectionId, onClose, onCreate }: { sections: ContentSection[]; sectionId: string | null; onClose: () => void; onCreate: (name: string, sectionId: string | null) => Promise<void> }) {
  const { addToast } = useToast()
  const [name, setName] = useState('')
  const [section, setSection] = useState(sectionId ?? '')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    try { await onCreate(name.trim(), section || null) } catch (e) { addToast({ type: 'error', message: errMsg(e) }); setBusy(false) }
  }
  return (
    <Modal open onClose={onClose} size="sm" title="New page" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!name.trim() || busy} onClick={go}>Create and write</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void go() }} className="space-y-3">
        <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">Name of the page</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="e.g. Home page copy" className={fieldCls} /></label>
        <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">Section</span>
          <select value={section} onChange={(e) => setSection(e.target.value)} className={fieldCls}>
            <option value="">No section</option>
            {sections.filter((s) => s.id).map((s) => <option key={s.id!} value={s.id!}>{s.name}</option>)}
          </select>
        </label>
      </form>
    </Modal>
  )
}
