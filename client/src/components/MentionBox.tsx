import { useRef, useState, type ReactNode } from 'react'
import { Paperclip, Send } from 'lucide-react'
import { Button } from './ui/Button'
import { cn } from '../lib/cn'

export type Member = { id: string; name: string }

export const initials = (n: string) => n.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()
export const fmtCommentTime = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** Render a comment body with "@Name" highlighted for mentioned members. */
export function highlightMentions(body: string, mentionIds: string[], members: Member[]): ReactNode {
  const names = mentionIds
    .map((id) => members.find((m) => m.id === id)?.name)
    .filter((n): n is string => !!n)
    .sort((a, b) => b.length - a.length)
  const hasAll = /(^|\s)@(all|everyone)\b/i.test(body)
  if (!names.length && !hasAll) return body
  const out: ReactNode[] = []
  let i = 0
  let buf = ''
  const flush = () => { if (buf) { out.push(buf); buf = '' } }
  while (i < body.length) {
    if (body[i] === '@') {
      const all = /^@(all|everyone)\b/i.exec(body.slice(i))
      if (all && (i === 0 || /\s/.test(body[i - 1]))) {
        flush()
        out.push(<span key={i} className="rounded bg-warning/20 px-1 font-medium text-warning-ink">{all[0]}</span>)
        i += all[0].length
        continue
      }
      const hit = names.find((n) => body.startsWith('@' + n, i))
      if (hit) {
        flush()
        out.push(<span key={i} className="rounded bg-primary/10 px-1 font-medium text-primary-ink">@{hit}</span>)
        i += hit.length + 1
        continue
      }
    }
    buf += body[i]
    i++
  }
  flush()
  return out
}

/**
 * A comment composer with @mention autocomplete. Calls onSubmit(body, mentionIds, reset);
 * the parent posts and invokes reset() on success. Cmd/Ctrl+Enter submits.
 */
const ALL_ID = '__all__'

/**
 * Files with a comment, when the screen takes them: a screenshot pasted into the box, files dropped on it or
 * picked with the paperclip go to onAdd; what is attached is drawn by the screen (below). A comment of only
 * files may be sent once they are attached (ready), and nothing is sent while one is still going up (busy).
 */
export interface MentionBoxFiles { onAdd: (files: File[]) => void; ready: boolean; busy: boolean; below?: ReactNode }

export function MentionBox({ members, onSubmit, allowAll = false, files }: { members: Member[]; onSubmit: (body: string, mentions: string[], reset: () => void) => void | Promise<void>; /** Offer "@all" (the server must expand it). */ allowAll?: boolean; files?: MentionBoxFiles }) {
  const [text, setText] = useState('')
  const [mentionIds, setMentionIds] = useState<string[]>([])
  const [suggest, setSuggest] = useState<Member[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const canSend = !!text.trim() || !!files?.ready

  function refreshSuggest(v: string, pos: number) {
    const m = v.slice(0, pos).match(/(?:^|\s)@([\w-]{0,30})$/)
    if (!m) { setSuggest(null); return }
    const token = m[1].toLowerCase()
    const people = members.filter((mm) => mm.name.toLowerCase().includes(token)).slice(0, 6)
    // "@all" mentions everyone on the project; offer it first when it matches what's typed.
    const all = allowAll && members.length > 1 && ('all'.startsWith(token) || 'everyone'.startsWith(token)) ? [{ id: ALL_ID, name: 'all' }] : []
    setSuggest([...all, ...people])
  }
  function pick(member: Member) {
    const el = ref.current
    if (!el) return
    const pos = el.selectionStart ?? text.length
    const before = text.slice(0, pos)
    const after = text.slice(pos)
    const m = before.match(/(?:^|\s)@([\w-]{0,30})$/)
    if (!m) return
    const at = before.length - m[1].length - 1
    const nb = before.slice(0, at) + '@' + member.name + ' '
    setText(nb + after)
    if (member.id !== ALL_ID) setMentionIds((ids) => (ids.includes(member.id) ? ids : [...ids, member.id]))
    setSuggest(null)
    setTimeout(() => { el.focus(); el.setSelectionRange(nb.length, nb.length) }, 0)
  }
  async function submit() {
    const body = text.trim()
    if (!canSend || busy || files?.busy) return
    // Only send mentions whose "@Name" still appears in the final text.
    const kept = mentionIds.filter((id) => { const mm = members.find((x) => x.id === id); return mm && body.includes('@' + mm.name) })
    setBusy(true)
    await onSubmit(body, kept, () => { setText(''); setMentionIds([]) })
    setBusy(false)
  }
  return (
    <div className="relative mt-3"
      onDragOver={files ? (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } } : undefined}
      onDragLeave={files ? () => setOver(false) : undefined}
      onDrop={files ? (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); setOver(false); files.onAdd(Array.from(e.dataTransfer.files)) } } : undefined}>
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => { setText(e.target.value); refreshSuggest(e.target.value, e.target.selectionStart ?? e.target.value.length) }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit() } }}
        onPaste={files ? (e) => {
          // Words copied from a document often come with a picture of themselves: then the words are what was meant.
          const fs = Array.from(e.clipboardData.files)
          if (fs.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); files.onAdd(fs) }
        } : undefined}
        rows={2}
        placeholder={files ? 'Write a comment… use @ to mention. Paste a screenshot or drop a file to attach it' : 'Write a comment… use @ to mention'}
        className={cn('w-full rounded-btn border bg-bg p-3 text-body-sm text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10', over ? 'border-primary bg-primary/5' : 'border-line')}
      />
      {files?.below}
      {suggest && suggest.length > 0 && (
        <ul className="absolute bottom-full z-10 mb-1 w-56 overflow-hidden rounded-btn border border-line bg-card shadow-overlay">
          {suggest.map((m) => (
            <li key={m.id}>
              {m.id === ALL_ID ? (
                <button type="button" onClick={() => pick(m)} className="flex w-full items-center gap-2 border-b border-line px-3 py-1.5 text-left text-body-sm hover:bg-slate-50">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[9px] font-semibold text-primary-on">ALL</span>
                  <span className="font-semibold text-ink">@all</span><span className="text-ink-muted">everyone on this project</span>
                </button>
              ) : (
                <button type="button" onClick={() => pick(m)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-body-sm hover:bg-slate-50">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-[9px] font-semibold text-primary-ink">{initials(m.name)}</span>{m.name}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex items-center justify-end gap-2">
        {files && (
          <>
            <input ref={picker} type="file" multiple hidden onChange={(e) => { files.onAdd(Array.from(e.target.files ?? [])); e.target.value = '' }} />
            <button type="button" onClick={() => picker.current?.click()} title="Attach a screenshot, a picture, a PDF or any file (25 MB each)"
              className="mr-auto inline-flex h-8 items-center gap-1.5 rounded-btn px-2 text-body-sm font-medium text-ink-muted hover:bg-slate-100 hover:text-ink">
              <Paperclip size={14} /> Attach
            </button>
          </>
        )}
        <Button size="sm" leadingIcon={<Send size={14} />} onClick={submit} disabled={busy || !canSend || !!files?.busy}>{busy ? 'Posting…' : 'Comment'}</Button>
      </div>
    </div>
  )
}
