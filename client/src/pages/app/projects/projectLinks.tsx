import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, FileText, Loader2, Search, Table2 } from 'lucide-react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { fieldCls } from '../../../components/projects/pmUi'
import { flagOn } from '../../../lib/flags'
import { errMsg } from '../../../lib/projectsApi'
import { docsApi } from '../../../lib/pmDocsApi'
import { sheetsApi } from '../../../lib/sheetsApi'
import { copyText } from '../../../lib/workLogApi'
import { cn } from '../../../lib/cn'

/**
 * Links between the things a project holds: a page written in Metriq (Content) and a sheet (Sheets).
 * A link is the address of the page or sheet in Metriq, so it works wherever it is pasted, and whoever
 * follows it sees it only if the project lets them. Here: the addresses, "Copy link", the window that
 * picks a page or sheet to link to, and the name a pasted address stands for.
 */

export type LinkKind = 'page' | 'sheet'
export interface LinkTarget { kind: LinkKind; id: string; name: string; url: string; note: string }

const k = encodeURIComponent
export const pageUrl = (projectKey: string, id: string): string => `${window.location.origin}/app/projects/${k(projectKey)}/docs/${k(id)}`
export const sheetUrl = (projectKey: string, id: string): string => `${window.location.origin}/app/projects/${k(projectKey)}/sheets/${k(id)}`

// Metriq's addresses: the one this page is open on, and the ones it has had (it moved from pulsetrack.online to
// metriqofficial.com in Dec 2026). A link made on one of them is the same page on the other: the old address sends
// the browser on to the new one, so a link copied before the move still opens and is still shown by its name.
const OUR_ORIGINS = new Set([window.location.origin, 'https://metriqofficial.com', 'https://www.metriqofficial.com', 'https://pulsetrack.online', 'https://www.pulsetrack.online'])

/** The page or sheet of Metriq an address leads to, when it is one (and nothing else is in the text). */
export function ownLink(text: string): { key: string; kind: LinkKind; id: string } | null {
  const t = text.trim()
  if (!t || t.length > 400 || /\s/.test(t)) return null
  try {
    const u = new URL(t)
    if (!OUR_ORIGINS.has(u.origin)) return null
    const m = /^\/app\/projects\/([^/]+)\/(docs|sheets)\/([^/]+)\/?$/.exec(u.pathname)
    if (!m) return null
    return { key: decodeURIComponent(m[1]), kind: m[2] === 'docs' ? 'page' : 'sheet', id: decodeURIComponent(m[3]) }
  } catch { return null }
}

// The pages and sheets of a project, as this person may see them. Asked once and kept for a minute.
// `missing` says which of the two could not be read just now, when one could.
export type LinkList = LinkTarget[] & { missing?: 'pages' | 'sheets' }
const lists = new Map<string, { at: number; got: Promise<LinkList> }>()
export function linkTargets(projectKey: string, fresh = false): Promise<LinkList> {
  const had = lists.get(projectKey)
  if (had && !fresh && Date.now() - had.at < 60_000) return had.got
  const got = (async () => {
    const [pages, sheets] = await Promise.allSettled([
      flagOn('project-docs') ? docsApi.content(projectKey) : Promise.resolve(null),
      flagOn('project-sheets') ? sheetsApi.list(projectKey) : Promise.resolve(null),
    ])
    if (pages.status === 'rejected' && sheets.status === 'rejected') throw pages.reason
    const out: LinkList = []
    if (pages.status === 'rejected') out.missing = 'pages'
    else if (sheets.status === 'rejected') out.missing = 'sheets'
    if (pages.status === 'fulfilled' && pages.value) {
      for (const s of pages.value.sections) for (const p of s.pages) out.push({ kind: 'page', id: p.id, name: p.name, url: pageUrl(projectKey, p.id), note: s.id ? s.name : '' })
    }
    if (sheets.status === 'fulfilled' && sheets.value) {
      for (const s of sheets.value.sheets) out.push({ kind: 'sheet', id: s.id, name: s.name, url: sheetUrl(projectKey, s.id), note: `${s.tabs} tab${s.tabs === 1 ? '' : 's'}` })
    }
    return out
  })()
  lists.set(projectKey, { at: Date.now(), got })
  // Half a list, or none, is not kept: the next look asks again.
  const forget = () => { if (lists.get(projectKey)?.got === got) lists.delete(projectKey) }
  got.then((o) => { if (o.missing) forget() }, forget)
  return got
}

/** The name of the page or sheet an address of Metriq leads to; null when it is not one, or this person may not see it. */
export async function nameOfLink(url: string): Promise<string | null> {
  const own = ownLink(url)
  if (!own) return null
  try { return (await linkTargets(own.key)).find((t) => t.kind === own.kind && t.id === own.id)?.name ?? null } catch { return null }
}

/** Put an address on the clipboard and say so. */
export async function copyLink(url: string, what: string, say: (t: { type: 'success' | 'info'; message: string }) => void): Promise<void> {
  try { await copyText(url); say({ type: 'success', message: `Link to ${what} copied. Paste it into a sheet, a page, a task or a chat.` }) } catch { say({ type: 'info', message: url }) }
}

const KIND: Record<LinkKind, { many: string; icon: ReactNode }> = {
  page: { many: 'Pages', icon: <FileText size={15} className="shrink-0 text-primary-ink" /> },
  sheet: { many: 'Sheets', icon: <Table2 size={15} className="shrink-0 text-green-ink" /> },
}

/**
 * Pick a page or a sheet of the project to link to. With `many`, several can be ticked (a sheet puts them
 * one under the other); without it, a click picks.
 */
export function LinkPicker({ projectKey, not, many, about, onPick, onClose }: {
  projectKey: string
  /** The page or sheet this is opened from: it is not offered. */
  not?: { kind: LinkKind; id: string }
  many?: boolean
  /** A line under the list about what the ticked ones will do (a sheet says which cells they go into). */
  about?: (count: number) => ReactNode
  onPick: (picked: LinkTarget[]) => void
  onClose: () => void
}) {
  const [all, setAll] = useState<LinkList | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [ticked, setTicked] = useState<string[]>([])
  // The window puts the cursor on its Close button; here it belongs in the search box, so typing finds at once.
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { search.current?.focus() }, [])
  useEffect(() => {
    let off = false
    linkTargets(projectKey, true).then((t) => { if (!off) setAll(t) }).catch((e) => { if (!off) setError(errMsg(e, 'The pages and sheets of this project could not be read')) })
    return () => { off = true }
  }, [projectKey])

  const idOf = (t: LinkTarget) => `${t.kind}:${t.id}`
  const notKind = not?.kind
  const notId = not?.id
  const offered = useMemo(() => (all ?? []).filter((t) => !(t.kind === notKind && t.id === notId)), [all, notKind, notId])
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return words.length ? offered.filter((t) => { const hay = `${t.name} ${t.note}`.toLowerCase(); return words.every((w) => hay.includes(w)) }) : offered
  }, [offered, q])
  // Ticked ones go out in the order of the list, whatever the order of the ticks.
  const picked = useMemo(() => offered.filter((t) => ticked.includes(idOf(t))), [offered, ticked])
  const allShown = shown.length > 0 && shown.every((t) => ticked.includes(idOf(t)))
  const click = (t: LinkTarget) => {
    if (!many) { onPick([t]); return }
    setTicked((had) => (had.includes(idOf(t)) ? had.filter((x) => x !== idOf(t)) : [...had, idOf(t)]))
  }
  // Enter in the search box: the one thing found is taken. With ticks made already it is ticked too, and
  // the next Enter adds them all.
  const enter = () => {
    const one = shown.length === 1 ? shown[0] : null
    if (!many) { if (one) onPick([one]); return }
    if (one && !ticked.includes(idOf(one))) { if (picked.length) setTicked((had) => [...had, idOf(one)]); else onPick([one]); return }
    if (picked.length) onPick(picked)
  }
  const tickShown = () => setTicked((had) => (allShown ? had.filter((x) => !shown.some((t) => idOf(t) === x)) : [...new Set([...had, ...shown.map(idOf)])]))

  return (
    <Modal
      open onClose={onClose} size="md" title="Link to a page or sheet of this project"
      footer={many ? <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!picked.length} onClick={() => onPick(picked)}>{picked.length > 1 ? `Add ${picked.length} links` : 'Add the link'}</Button></> : <Button variant="secondary" onClick={onClose}>Cancel</Button>}
    >
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
        <input
          ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a page or sheet by its name" aria-label="Find a page or sheet"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enter() } }}
          className={cn(fieldCls, 'pl-8')}
        />
      </div>
      <div className="mt-3 max-h-[46vh] min-h-[120px] overflow-y-auto rounded-lg border border-line">
        {error ? <p className="px-3 py-6 text-center text-body-md text-danger-ink">{error}</p>
          : !all ? <p className="flex items-center justify-center gap-2 px-3 py-6 text-body-md text-ink-muted"><Loader2 size={15} className="animate-spin" />Reading the project</p>
          : !offered.length ? <p className="px-3 py-6 text-center text-body-md text-ink-muted">This project has no other page or sheet yet. Make one on its Content or Sheets tab, then link to it here.</p>
          : !shown.length ? <p className="px-3 py-6 text-center text-body-md text-ink-muted">Nothing in this project is named like that.</p>
          : (['page', 'sheet'] as LinkKind[]).map((kind) => {
            const rows = shown.filter((t) => t.kind === kind)
            if (!rows.length) return null
            return (
              <div key={kind}>
                <p className="sticky top-0 z-[1] border-b border-line bg-slate-50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{KIND[kind].many} <span className="font-medium tabular-nums text-ink-faint">{rows.length}</span></p>
                <ul>
                  {rows.map((t) => {
                    const on = ticked.includes(idOf(t))
                    return (
                      <li key={idOf(t)}>
                        <button type="button" role={many ? 'checkbox' : undefined} aria-checked={many ? on : undefined} onClick={() => click(t)} className={cn('flex w-full items-center gap-2.5 border-b border-line/60 px-3 py-2 text-left hover:bg-slate-50', on && 'bg-primary/5 hover:bg-primary/10')}>
                          {many && <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', on ? 'border-primary bg-primary text-primary-on' : 'border-ink-faint bg-card')}>{on && <Check size={12} strokeWidth={3} />}</span>}
                          {KIND[kind].icon}
                          <span className="min-w-0 flex-1 truncate text-body-md text-ink" title={t.name}>{t.name}</span>
                          {t.note && <span className="max-w-[40%] shrink-0 truncate text-body-sm text-ink-muted">{t.note}</span>}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
      </div>
      {many && !!shown.length && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-ink-muted">
          <button type="button" onClick={tickShown} className="font-medium text-primary-ink hover:underline">{allShown ? 'Untick these' : `Tick all ${shown.length} shown`}</button>
          <span className="tabular-nums">{picked.length} ticked</span>
        </div>
      )}
      {all?.missing && <p className="mt-2 text-body-sm text-warning-ink">The {all.missing} of this project could not be read just now, so only its {all.missing === 'pages' ? 'sheets' : 'pages'} are listed. Close this window and open it again to try once more.</p>}
      {about && <div className="mt-2 text-body-sm text-ink-muted">{about(picked.length)}</div>}
    </Modal>
  )
}
