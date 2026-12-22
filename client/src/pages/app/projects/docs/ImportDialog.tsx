import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, CheckCircle2, FileSpreadsheet, FileText, Link2, Loader2, RotateCcw, Table2 } from 'lucide-react'
import { Button } from '../../../../components/ui/Button'
import { Modal } from '../../../../components/ui/Modal'
import { fieldCls } from '../../../../components/projects/pmUi'
import { errMsg, projectsApi } from '../../../../lib/projectsApi'
import { docsApi, type ContentSection, type ImportKind, type ImportedRow, type ImportedSheet } from '../../../../lib/pmDocsApi'
import { cn } from '../../../../lib/cn'
import { htmlToDoc, takeInHtml } from './convert'

/**
 * Bring old work into the Content tab: the spreadsheet that listed a site's pages with a link to
 * each page's Google Doc, single Google Docs, or Word files. Every document becomes a page here,
 * with its text, headings, lists, tables and pictures, in the section it was listed under.
 *
 * A sheet is shown first as we read it (which row is a section, which is a page) so the person
 * can put right what we guessed wrong. Nothing is made before they press the button.
 */

type Source = 'sheet' | 'excel' | 'gdocs' | 'word'
type Step = 'source' | 'check' | 'run'

interface Job {
  id: string
  name: string
  section: string | null
  docUrl?: string | null
  file?: File
  metaTitle?: string | null
  metaDescription?: string | null
  pageUrl?: string | null
  reviewed?: boolean
  /** 'here': the project has a page of this name already, so it was left out. */
  state: 'waiting' | 'working' | 'done' | 'failed' | 'here'
  /** The person said to bring it in all the same. */
  anyway?: boolean
  /** The section the page of this name is in. */
  where?: string
  error?: string
  pictures?: number
  dropped?: number
  fileId?: string
}

type EditRow = ImportedRow & { on: boolean; here: boolean }

/** Which Google Doc a link opens (its tabs are one document). */
const docOf = (url: string | null | undefined) => /\/document\/(?:u\/\d+\/)?d\/([\w-]+)/.exec(url ?? '')?.[1] ?? null
/** Names compared as the server does: capitals, spaces and signs do not count. */
const plainName = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#]+/gu, ' ').trim() || s.trim().toLowerCase()

const SOURCES: { key: Source; icon: typeof Table2; title: string; text: string }[] = [
  { key: 'sheet', icon: Table2, title: 'Google Sheet of pages', text: 'A sheet that lists the pages, each with a link to its Google Doc. Every page and its document is brought in.' },
  { key: 'excel', icon: FileSpreadsheet, title: 'Excel file of pages', text: 'The same kind of list, saved as an .xlsx file.' },
  { key: 'gdocs', icon: Link2, title: 'Google Docs', text: 'One or more Google Docs, by their links.' },
  { key: 'word', icon: FileText, title: 'Word files', text: 'One or more .docx files from your computer.' },
]

const key = (section: string | null, name: string) => `${(section ?? '').trim().toLowerCase()}|${name.trim().toLowerCase()}`

/** The section each row falls under, as the rows stand now (a heading row names the pages below it). */
function withSections(rows: EditRow[]): (EditRow & { under: string | null })[] {
  let current: string | null = null
  return rows.map((r) => {
    if (r.kind === 'SECTION') { current = r.name.trim().slice(0, 60) || null; return { ...r, under: null } }
    return { ...r, under: r.columnSection ?? current }
  })
}

export default function ImportDialog({ projectKey, sections, canApprove, onClose, onDone }: {
  projectKey: string
  sections: ContentSection[]
  canApprove: boolean
  onClose: () => void
  /** Something was brought in: the list behind is read again. */
  onDone: () => void
}) {
  const [step, setStep] = useState<Step>('source')
  const [source, setSource] = useState<Source>('sheet')
  const [url, setUrl] = useState('')
  const [links, setLinks] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [intoSection, setIntoSection] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sheet, setSheet] = useState<ImportedSheet | null>(null)
  const [tab, setTab] = useState(0)
  const [edits, setEdits] = useState<Record<number, EditRow[]>>({})
  const [emptyToo, setEmptyToo] = useState(true)
  const [approve, setApprove] = useState(canApprove)
  const [jobs, setJobs] = useState<Job[]>([])
  const [running, setRunning] = useState(false)
  const [notes, setNotes] = useState<string[]>([])
  const stop = useRef(false)
  const made = useRef(false)

  // What is already in the project, so the same page is not brought in twice.
  const already = useMemo(() => new Set(sections.flatMap((s) => s.pages.map((p) => key(s.id ? s.name : null, p.name)))), [sections])
  // The same name in another section is most often the same page too: left out unless the person ticks it.
  const names = useMemo(() => new Map(sections.flatMap((s) => s.pages.map((p) => [plainName(p.name), s.id ? s.name : 'No section'] as const))), [sections])

  const rowsOf = (i: number): EditRow[] => {
    if (edits[i]) return edits[i]
    const t = sheet?.tabs[i]
    if (!t) return []
    return t.rows.map((r) => ({ ...r, on: r.kind !== 'SKIP' && !(r.kind === 'PAGE' && names.has(plainName(r.name))), here: false }))
  }
  const shown = useMemo(() => withSections(rowsOf(tab)).map((r) => ({ ...r, here: r.kind === 'PAGE' && already.has(key(r.under, r.name)) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheet, tab, edits, already, names])
  const chosen = shown.filter((r) => r.kind === 'PAGE' && r.on && !r.here && r.name.trim() && (r.googleDoc || emptyToo))
  // Rows that link to one and the same Google Doc: each page would get the whole of it.
  const oneDoc = useMemo(() => { const m = new Map<string, number>(); for (const r of chosen) { const d = r.googleDoc ? docOf(r.docUrl) : null; if (d) m.set(d, (m.get(d) ?? 0) + 1) } return Math.max(0, ...m.values()) }, [chosen])
  const setRow = (id: string, patch: Partial<EditRow>) => setEdits((e) => ({ ...e, [tab]: rowsOf(tab).map((r) => (r.id === id ? { ...r, ...patch } : r)) }))
  const setAll = (on: boolean) => setEdits((e) => ({ ...e, [tab]: rowsOf(tab).map((r) => (r.kind === 'PAGE' ? { ...r, on } : r)) }))

  const readSheet = async (file?: File) => {
    setBusy(true); setError('')
    try {
      const got = file ? await docsApi.importSheetFile(projectKey, file, file.name) : await docsApi.importSheet(projectKey, url.trim())
      setSheet(got); setEdits({})
      // Open on the tab that has the most pages.
      setTab(got.tabs.reduce((best, t, i) => (t.pages > got.tabs[best].pages ? i : best), 0))
      setStep('check')
    } catch (e) { setError(errMsg(e, 'That could not be read')) } finally { setBusy(false) }
  }

  const patchJob = (id: string, patch: Partial<Job>) => setJobs((all) => all.map((j) => (j.id === id ? { ...j, ...patch } : j)))

  /** Make the pages, three at a time. Each one: fetch its document, make the page, put the text and pictures in. */
  const run = async (list: Job[]) => {
    stop.current = false
    setRunning(true); setStep('run')
    setJobs((all) => { const byId = new Map(all.map((j) => [j.id, j])); for (const j of list) byId.set(j.id, { ...j, state: 'waiting', error: undefined }); return [...byId.values()] })
    const problems: string[] = []

    // The sections the pages go under: the project's own where the name matches, new ones for the rest.
    const ids = new Map<string, string>()
    for (const s of sections) if (s.id) ids.set(s.name.trim().toLowerCase(), s.id)
    for (const name of [...new Set(list.map((j) => j.section).filter((s): s is string => !!s))]) {
      if (ids.has(name.toLowerCase())) continue
      try { ids.set(name.toLowerCase(), (await projectsApi.createCategory(projectKey, { name })).category.id); made.current = true }
      catch (e) { problems.push(`The section "${name}" could not be made (${errMsg(e)}): its pages went under "No section".`) }
    }
    const sectionId = (j: Job) => (j.section ? ids.get(j.section.toLowerCase()) ?? null : null)

    const done = new Map<string, string>()
    // Made in this very run: two links to the same document make one page.
    const fresh = new Map<string, string>()
    const one = async (job: Job) => {
      patchJob(job.id, { state: 'working' })
      let fileId: string | null = null
      let mine = ''
      try {
        let html: string | null = null
        let name = job.name
        if (job.docUrl) { const r = await docsApi.importGoogleDoc(projectKey, job.docUrl); html = r.html; if (!name) name = r.name ?? '' }
        // Asked just before it is made (the name of a Google Doc is known only now).
        const where = job.anyway ? undefined : names.get(plainName(name)) ?? fresh.get(plainName(name))
        if (where !== undefined && name.trim()) { patchJob(job.id, { state: 'here', name: name.trim(), where }); return }
        if (name.trim()) { fresh.set(plainName(name), job.section ?? 'No section'); mine = plainName(name) }
        if (job.file) html = (await docsApi.convertWord(projectKey, job.file, job.file.name)).html
        const res = await docsApi.create(projectKey, {
          name: name.trim() || 'Untitled page', categoryId: sectionId(job), imported: true,
          ...(job.metaTitle ? { metaTitle: job.metaTitle.slice(0, 300) } : {}), ...(job.metaDescription ? { metaDescription: job.metaDescription.slice(0, 1000) } : {}), ...(job.pageUrl ? { pageUrl: job.pageUrl.slice(0, 500) } : {}),
        })
        fileId = res.file.id
        made.current = true
        let pictures = 0, dropped = 0
        if (html) {
          const taken = await takeInHtml(html, fileId)
          pictures = taken.pictures; dropped = taken.dropped
          await docsApi.fill(fileId, htmlToDoc(taken.html, fileId))
        }
        if (approve && job.reviewed) { try { await projectsApi.setFileStatus(fileId, 'APPROVED', 'Marked as reviewed in the sheet it was brought in from') } catch { /* it stays a draft */ } }
        done.set(job.id, fileId)
        patchJob(job.id, { state: 'done', fileId, pictures, dropped, name: name.trim() || 'Untitled page' })
      } catch (e) {
        // A page made without its text is taken away again, so trying once more does not leave two.
        if (fileId) { try { await projectsApi.trashFile(fileId) } catch { /* it stays, empty */ } }
        if (mine) fresh.delete(mine)
        patchJob(job.id, { state: 'failed', error: errMsg(e, 'It could not be brought in') })
      }
    }
    let next = 0
    const worker = async () => { while (!stop.current) { const i = next++; if (i >= list.length) return; await one(list[i]) } }
    await Promise.all([worker(), worker(), worker()])

    // The pages in the order of the sheet, after the ones the section already had.
    const bySection = new Map<string | null, string[]>()
    for (const j of list) { const id = done.get(j.id); if (!id) continue; const s = sectionId(j); bySection.set(s, [...(bySection.get(s) ?? []), id]) }
    for (const [categoryId, fresh] of bySection) {
      const before = sections.find((s) => s.id === categoryId)?.pages.map((p) => p.id) ?? []
      try { await docsApi.order(projectKey, { pages: { categoryId, ids: [...before, ...fresh] } }) } catch { /* the order of arrival stays */ }
    }
    setNotes(problems)
    setRunning(false)
    if (made.current) onDone()
  }

  const startSheet = () => run(chosen.map((r) => ({
    id: `${tab}:${r.id}`, name: r.name.trim().slice(0, 200), section: r.under, docUrl: r.googleDoc ? r.docUrl : null,
    metaTitle: r.metaTitle, metaDescription: r.metaDescription, pageUrl: r.pageUrl, reviewed: r.reviewed, anyway: true, state: 'waiting' as const,
  })))
  const linkList = links.split(/\s+/).map((x) => x.trim()).filter((x) => /docs\.google\.com\/document\//.test(x))
  const sectionName = sections.find((s) => s.id === intoSection)?.name ?? null
  const startDocs = () => run([...new Set(linkList)].map((u, i) => ({ id: `g${i}`, name: '', section: sectionName, docUrl: u, state: 'waiting' as const })))
  const startWord = () => run(files.map((f, i) => ({ id: `w${i}`, name: f.name.replace(/\.docx$/i, ''), section: sectionName, file: f, state: 'waiting' as const })))

  const failed = jobs.filter((j) => j.state === 'failed')
  const finished = jobs.filter((j) => j.state === 'done').length
  const left = jobs.filter((j) => j.state === 'here')
  const settled = jobs.filter((j) => j.state === 'done' || j.state === 'failed' || j.state === 'here').length
  const close = () => { stop.current = true; onClose() }

  const sectionPicker = (
    <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">Put them in the section</span>
      <select value={intoSection} onChange={(e) => setIntoSection(e.target.value)} className={cn(fieldCls, 'max-w-xs')}>
        <option value="">No section</option>
        {sections.filter((s) => s.id).map((s) => <option key={s.id!} value={s.id!}>{s.name}</option>)}
      </select>
    </label>
  )

  let footer: React.ReactNode
  if (step === 'source') {
    footer = <>
      <Button variant="secondary" onClick={close}>Cancel</Button>
      {source === 'sheet' && <Button disabled={busy || url.trim().length < 20} onClick={() => void readSheet()}>{busy ? 'Reading the sheet…' : 'Read the sheet'}</Button>}
      {source === 'gdocs' && <Button disabled={!linkList.length} onClick={() => void startDocs()}>Bring in {linkList.length || ''} {linkList.length === 1 ? 'document' : 'documents'}</Button>}
      {source === 'word' && <Button disabled={!files.length} onClick={() => void startWord()}>Bring in {files.length || ''} {files.length === 1 ? 'file' : 'files'}</Button>}
    </>
  } else if (step === 'check') {
    footer = <>
      <Button variant="secondary" onClick={() => setStep('source')}>Back</Button>
      <Button disabled={!chosen.length} onClick={() => void startSheet()}>Bring in {chosen.length} {chosen.length === 1 ? 'page' : 'pages'}</Button>
    </>
  } else {
    footer = running
      ? <Button variant="secondary" onClick={() => { stop.current = true }}>Stop after the ones in hand</Button>
      : <>
        {failed.length > 0 && <Button variant="secondary" leadingIcon={<RotateCcw size={15} />} onClick={() => void run(failed)}>Try the {failed.length} again</Button>}
        {left.length > 0 && <Button variant="secondary" onClick={() => void run(left.map((j) => ({ ...j, anyway: true })))}>Bring in the {left.length} already here too</Button>}
        {sheet && <Button variant="secondary" onClick={() => setStep('check')}>Another tab of the sheet</Button>}
        <Button onClick={close}>Done</Button>
      </>
  }

  return (
    <Modal open onClose={running ? () => undefined : close} size="xl" title={step === 'source' ? 'Bring in pages and documents' : step === 'check' ? `Check what we read${sheet?.name ? `: ${sheet.name}` : ''}` : running ? 'Bringing them in…' : 'Brought in'} footer={footer}>
      {step === 'source' && (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2">
            {SOURCES.map((s) => (
              <button key={s.key} type="button" onClick={() => { setSource(s.key); setError('') }} aria-pressed={source === s.key}
                className={cn('flex items-start gap-3 rounded-card border p-3 text-left transition-colors', source === s.key ? 'border-primary bg-primary/5' : 'border-line hover:border-line-strong')}>
                <s.icon size={18} className={cn('mt-0.5 shrink-0', source === s.key ? 'text-primary-ink' : 'text-ink-muted')} />
                <span><span className="block text-body-md font-semibold text-ink">{s.title}</span><span className="mt-0.5 block text-body-sm text-ink-muted">{s.text}</span></span>
              </button>
            ))}
          </div>

          {source === 'sheet' && (
            <div className="space-y-2">
              <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">Link to the Google Sheet</span>
                <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && url.trim().length >= 20 && !busy) void readSheet() }} placeholder="https://docs.google.com/spreadsheets/d/…" className={fieldCls} />
              </label>
              <p className="text-body-sm text-ink-muted">The sheet and the documents it links to must be shared with “Anyone with the link” (Viewer) while you bring them in. You can switch that off again afterwards. You see everything we read before anything is made.</p>
            </div>
          )}
          {source === 'excel' && (
            <div className="space-y-2">
              <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">The Excel file (.xlsx)</span>
                <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void readSheet(f) }} className="block w-full text-body-sm text-ink file:mr-3 file:rounded-btn file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-body-sm file:font-medium file:text-ink" />
              </label>
              <p className="text-body-sm text-ink-muted">{busy ? 'Reading the file…' : 'In Google Sheets: File, Download, Microsoft Excel. Links to Google Docs inside it are followed, so those documents must be shared with “Anyone with the link”.'}</p>
            </div>
          )}
          {source === 'gdocs' && (
            <div className="space-y-3">
              <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">Links to the Google Docs, one on each line</span>
                <textarea autoFocus value={links} onChange={(e) => setLinks(e.target.value)} rows={5} placeholder="https://docs.google.com/document/d/…" className={cn(fieldCls, 'h-auto py-2 font-mono text-[12.5px]')} />
              </label>
              {sectionPicker}
              <p className="text-body-sm text-ink-muted">Each document must be shared with “Anyone with the link” (Viewer). The page takes the document’s own name.</p>
            </div>
          )}
          {source === 'word' && (
            <div className="space-y-3">
              <label className="block"><span className="mb-1 block text-body-sm font-medium text-ink">Word files (.docx)</span>
                <input type="file" multiple accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(e) => setFiles(Array.from(e.target.files ?? []).filter((f) => /\.docx$/i.test(f.name)).slice(0, 200))} className="block w-full text-body-sm text-ink file:mr-3 file:rounded-btn file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-body-sm file:font-medium file:text-ink" />
              </label>
              {files.length > 0 && <p className="text-body-sm text-ink-muted">{files.length} {files.length === 1 ? 'file' : 'files'} chosen. Each becomes a page with the file’s name.</p>}
              {sectionPicker}
            </div>
          )}
          {error && <p role="alert" className="flex items-start gap-2 rounded-btn bg-danger/10 px-3 py-2 text-body-sm text-danger-ink"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{error}</p>}
        </div>
      )}

      {step === 'check' && sheet && (
        <div className="space-y-3">
          {sheet.tabs.length > 1 && (
            <div>
              <p className="mb-1.5 text-body-sm text-ink-muted">The sheet has {sheet.tabs.length} tabs. Bring them in one at a time, each into the project it belongs to. This project gets:</p>
              <div className="flex flex-wrap gap-1.5">
                {sheet.tabs.map((t, i) => (
                  <button key={i} type="button" onClick={() => setTab(i)} aria-pressed={tab === i}
                    className={cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] font-medium', tab === i ? 'border-primary bg-primary/10 text-primary-ink' : 'border-line text-ink-muted hover:border-line-strong hover:text-ink')}>
                    {t.name}<span className="tabular-nums opacity-70">{t.pages}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-body-sm text-ink-muted">
            <span><b className="font-semibold tabular-nums text-ink">{chosen.length}</b> {chosen.length === 1 ? 'page' : 'pages'} to bring in, <b className="font-semibold tabular-nums text-ink">{chosen.filter((r) => r.googleDoc).length}</b> with a document, in <b className="font-semibold tabular-nums text-ink">{new Set(chosen.map((r) => r.under).filter(Boolean)).size}</b> sections</span>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={emptyToo} onChange={(e) => setEmptyToo(e.target.checked)} />Also make empty pages for rows with no document</label>
            {canApprove && shown.some((r) => r.reviewed) && <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />Mark the ones the sheet calls reviewed as Approved</label>}
            <span className="ml-auto inline-flex gap-3"><button type="button" className="font-medium text-primary-ink hover:underline" onClick={() => setAll(true)}>Tick all</button><button type="button" className="font-medium text-primary-ink hover:underline" onClick={() => setAll(false)}>Untick all</button></span>
          </div>
          <div className="max-h-[52vh] overflow-auto rounded-card border border-line">
            <table className="w-full min-w-[720px] table-fixed text-body-sm">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                <tr><th className="w-12 px-2 py-2 text-right">Row</th><th className="w-8 px-1 py-2" /><th className="w-[116px] px-2 py-2">This row is</th><th className="px-2 py-2">Name</th><th className="w-44 px-2 py-2">Section</th><th className="w-44 px-2 py-2">Document</th></tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const off = r.kind === 'SKIP' || (r.kind === 'PAGE' && (!r.on || r.here || (!r.googleDoc && !emptyToo)))
                  return (
                    <tr key={r.id} className={cn('border-t border-line', r.kind === 'SECTION' && 'bg-slate-50', off && 'text-ink-faint')}>
                      <td className="px-2 py-1.5 text-right tabular-nums text-ink-faint">{r.n}</td>
                      <td className="px-1 py-1.5 text-center">{r.kind === 'PAGE' && !r.here && <input type="checkbox" aria-label={`Bring in ${r.name}`} checked={r.on} onChange={(e) => setRow(r.id, { on: e.target.checked })} />}</td>
                      <td className="px-2 py-1.5">
                        <select aria-label="What this row is" value={r.kind} onChange={(e) => setRow(r.id, { kind: e.target.value as ImportKind, on: e.target.value === 'PAGE' })} className="h-7 w-full rounded-md border border-line bg-card px-1.5 text-[12.5px] text-ink">
                          <option value="PAGE">A page</option><option value="SECTION">A section</option><option value="SKIP">Leave out</option>
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        {r.kind === 'SKIP'
                          ? <span className="block truncate" title={r.name}>{r.name}</span>
                          : <input aria-label="Name" value={r.name} maxLength={r.kind === 'SECTION' ? 60 : 200} onChange={(e) => setRow(r.id, { name: e.target.value })} className={cn('h-7 w-full rounded-md border border-transparent bg-transparent px-1.5 text-[13px] hover:border-line focus:border-primary focus:outline-none', r.kind === 'SECTION' ? 'font-semibold text-ink' : off ? 'text-ink-faint' : 'text-ink')} />}
                        {r.kind === 'PAGE' && (r.metaTitle || r.reviewed) && <span className="block truncate px-1.5 text-[11.5px] text-ink-muted">{r.reviewed && <span className="mr-2 text-success-ink">Reviewed</span>}{r.metaTitle && `Meta title: ${r.metaTitle}`}</span>}
                      </td>
                      <td className="truncate px-2 py-1.5 text-ink-muted">{r.kind === 'PAGE' ? r.under ?? 'No section' : ''}</td>
                      <td className="truncate px-2 py-1.5">
                        {r.kind !== 'PAGE' ? <span className="text-ink-faint" title={r.note ?? undefined}>{r.kind === 'SKIP' ? r.note ?? '' : ''}</span>
                          : r.here ? <span className="text-ink-muted">Already in Metriq</span>
                            : !r.on && names.has(plainName(r.name)) ? <span className="text-ink-muted" title={`Already in ${names.get(plainName(r.name))}`}>Already in {names.get(plainName(r.name))}</span>
                            : r.googleDoc ? <a href={r.docUrl!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary-ink hover:underline"><FileText size={13} />Google Doc</a>
                              : <span className="text-ink-muted">{r.docUrl ? 'Not a Google Doc' : 'None'}: empty page</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="text-body-sm text-ink-muted">We guessed what each row is. Change “This row is” where we guessed wrong, and fix a name by typing over it. Pages this project already has under the same name and section are left out; one with the same name in another section is not ticked, tick it to bring it in too.</p>
          {oneDoc > 1 && <p className="flex items-start gap-2 rounded-btn bg-warning/10 px-3 py-2 text-body-sm text-ink"><AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning-ink" />{oneDoc} rows link to the same Google Doc, so each of those pages would get the whole document, with the text of all of them. Give each page a document of its own first, or untick them.</p>}
        </div>
      )}

      {step === 'run' && (
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 flex items-baseline justify-between text-body-sm">
              <span className="font-medium text-ink">{running ? `${settled} of ${jobs.length}` : `${finished} ${finished === 1 ? 'page' : 'pages'} brought in${failed.length ? `, ${failed.length} could not be` : ''}${left.length ? `, ${left.length} already here` : ''}`}</span>
              {running && <span className="text-ink-muted">You can keep this window open and work in another tab.</span>}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={jobs.length} aria-valuenow={settled}>
              <div className={cn('h-full rounded-full transition-[width] duration-300', failed.length && !running ? 'bg-warning' : 'bg-primary')} style={{ width: `${jobs.length ? (settled / jobs.length) * 100 : 0}%` }} />
            </div>
          </div>
          {notes.map((n) => <p key={n} className="flex items-start gap-2 rounded-btn bg-warning/10 px-3 py-2 text-body-sm text-ink"><AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning-ink" />{n}</p>)}
          <ul className="max-h-[52vh] divide-y divide-line overflow-auto rounded-card border border-line">
            {[...jobs].sort((a, b) => Number(b.state === 'failed') - Number(a.state === 'failed')).map((j) => (
              <li key={j.id} className="flex items-start gap-2.5 px-3 py-2 text-body-sm">
                <span className="mt-0.5 shrink-0">
                  {j.state === 'done' ? <CheckCircle2 size={15} className="text-success-ink" /> : j.state === 'failed' ? <AlertTriangle size={15} className="text-danger-ink" /> : j.state === 'working' ? <Loader2 size={15} className="animate-spin text-primary-ink" /> : <Check size={15} className="text-ink-faint opacity-40" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate', j.state === 'waiting' ? 'text-ink-muted' : 'text-ink')}>{j.name || j.docUrl || 'Document'}</span>
                  {j.state === 'failed' && <span className="block text-danger-ink">{j.error}</span>}
                  {j.state === 'here' && <span className="block text-ink-muted">Already here, in {j.where}: left out</span>}
                  {j.state === 'done' && !!j.dropped && <span className="block text-ink-muted">{j.dropped} {j.dropped === 1 ? 'picture' : 'pictures'} could not be kept (too big, or a kind we do not keep).</span>}
                </span>
                <span className="shrink-0 text-ink-muted">{j.section ?? ''}</span>
              </li>
            ))}
          </ul>
          {!running && failed.length > 0 && <p className="text-body-sm text-ink-muted">Most often a document could not be brought in because it is not shared with “Anyone with the link”. Share it, then try again.</p>}
        </div>
      )}
    </Modal>
  )
}
