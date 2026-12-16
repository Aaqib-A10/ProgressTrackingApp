import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Braces, ExternalLink, Hash, Smile } from 'lucide-react'
import { EmojiPicker } from '../../../components/ui/EmojiPicker'
import { socialApi, type Snippet } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'

/**
 * The small tools over a caption: an emoji, a variable of the project ({{name}}: written once, the same text in
 * every post that uses it) and a hashtag group (a set of hashtags kept under a name, put in with one press).
 * The groups and variables are kept per project, on the Templates screen.
 */

const btn = (on?: boolean) => cn('inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium', on ? 'bg-primary/10 text-primary-ink' : 'text-ink-muted hover:bg-slate-100 hover:text-ink')

function Menu({ label, icon, items, empty, manage, onPick, render }: { label: string; icon: ReactNode; items: Snippet[] | null; empty: string; manage: string; onPick: (s: Snippet) => void; render: (s: Snippet) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    // Escape closes the menu only: stopped here, it does not reach the post window and ask to close it.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  return (
    <span ref={box} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={btn(open)}>{icon}{label}</button>
      {open && (
        <span role="menu" className="absolute left-0 z-30 mt-1 block max-h-64 w-64 overflow-y-auto rounded-card border border-line bg-card p-1 text-left shadow-lg">
          {!items ? <span className="block px-2 py-2 text-body-sm text-ink-muted">Loading…</span>
            : !items.length ? <span className="block px-2 py-2 text-body-sm text-ink-muted">{empty}</span>
            : items.map((s) => (
              <button key={s.id} type="button" role="menuitem" onClick={() => { onPick(s); setOpen(false) }} className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-slate-100">{render(s)}</button>
            ))}
          {/* In a new tab: the post being written, saved or not, stays open here. */}
          <Link to={manage} target="_blank" rel="noopener" onClick={() => setOpen(false)} className="mt-0.5 flex items-center gap-1 border-t border-line px-2 py-1.5 text-[11.5px] font-medium text-primary-ink hover:underline">Add or change them <ExternalLink size={11} aria-label="opens in a new tab" /></Link>
        </span>
      )}
    </span>
  )
}

export function CaptionTools({ slug, onText, onTags }: { slug: string; /** Goes in where the cursor is in the caption. */ onText: (text: string) => void; /** Goes to the hashtags. */ onTags: (tags: string) => void }) {
  const [snips, setSnips] = useState<{ hashtags: Snippet[]; variables: Snippet[] } | null>(null)
  const [emoji, setEmoji] = useState(false)
  const emojiBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let on = true
    setSnips(null)
    socialApi.snippets(slug).then((r) => { if (on) setSnips({ hashtags: r.hashtags, variables: r.variables }) }).catch(() => { if (on) setSnips({ hashtags: [], variables: [] }) })
    return () => { on = false }
  }, [slug])
  const manage = (tab: string) => `/app/social/templates?project=${encodeURIComponent(slug)}&tab=${tab}`
  return (
    <span className="flex flex-wrap items-center gap-0.5">
      <button ref={emojiBtn} type="button" aria-label="Add an emoji" title="Add an emoji" onClick={() => setEmoji((v) => !v)} className={btn(emoji)}><Smile size={13} />Emoji</button>
      <Menu label="Variables" icon={<Braces size={13} />} items={snips?.variables ?? null} manage={manage('variables')} empty="No variables yet. A variable is a text kept under a name, like {{site}} for your web address."
        onPick={(s) => onText(`{{${s.name}}}`)} render={(s) => <><span className="block text-[12.5px] font-medium text-ink">{`{{${s.name}}}`}</span><span className="block truncate text-[11.5px] text-ink-muted">{s.body}</span></>} />
      <Menu label="Hashtag groups" icon={<Hash size={13} />} items={snips?.hashtags ?? null} manage={manage('hashtags')} empty="No hashtag groups yet. A group is a set of hashtags you use again and again."
        onPick={(s) => onTags(s.body)} render={(s) => <><span className="block text-[12.5px] font-medium text-ink">{s.name}</span><span className="block truncate text-[11.5px] text-ink-muted">{s.body}</span></>} />
      {emoji && <EmojiPicker anchor={emojiBtn.current} keepOpen onPick={onText} onClose={() => setEmoji(false)} />}
    </span>
  )
}

/** Hashtags added to what is there, each once. */
export function addTags(have: string, more: string): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of `${have} ${more}`.split(/\s+/)) {
    const k = t.toLowerCase()
    if (!t || seen.has(k)) continue
    seen.add(k)
    out.push(t)
  }
  return out.join(' ')
}
