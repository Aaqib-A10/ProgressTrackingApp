import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { BookOpen, HelpCircle, Inbox, Library, LifeBuoy } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { TextField } from '../ui/Input'
import { useToast } from '../ui/Toast'
import { ApiError } from '../../lib/api'
import { getSupportStatus, sendSupport } from '../../lib/supportApi'
import { useGuideHere } from '../../guides/lookup'

const iconCls = 'inline-flex rounded-btn p-2 text-ink-muted hover:bg-slate-100 hover:text-ink'
const row = 'flex w-full items-start gap-2.5 rounded-btn px-3 py-2 text-left text-body-md text-ink hover:bg-slate-100 focus:outline-none focus-visible:bg-slate-100'

/**
 * The Help icon in the top bar. It opens a small menu: the guide of the screen that is open, the list of all guides,
 * and, when the owner has switched Help on for this company, a short form that reaches Metriq support (with the page
 * and browser attached) and the person's requests so far.
 */
export function HelpButton() {
  const { addToast } = useToast()
  const { pathname, search } = useLocation()
  const [enabled, setEnabled] = useState(false)
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState(false)
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  // The guides are read the first time the menu opens, not with every page.
  const [asked, setAsked] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const here = useGuideHere(asked)
  useEffect(() => { getSupportStatus().then((r) => setEnabled(r.enabled)).catch(() => setEnabled(false)) }, [])
  useEffect(() => { setMenu(false) }, [pathname])
  useEffect(() => {
    if (!menu) return
    const onClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setMenu(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); btn.current?.focus() } }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onClick); document.removeEventListener('keydown', onKey) }
  }, [menu])

  async function send() {
    if (subject.trim().length < 3 || body.trim().length < 5) { addToast({ type: 'error', message: 'Add a short title and tell us what happened.' }); return }
    setBusy(true)
    try {
      const r = await sendSupport({ subject: subject.trim(), body: body.trim(), pageUrl: pathname + search, userAgent: navigator.userAgent })
      addToast({ type: 'success', message: `Sent (#${r.ticket.number}). You will get the answer in your bell.` })
      setSubject(''); setBody(''); setOpen(false)
    } catch (e) {
      let msg = 'Could not send. Try again.'
      if (e instanceof ApiError) { try { msg = (JSON.parse(e.message) as { error?: string }).error ?? msg } catch { /* plain text */ } }
      addToast({ type: 'error', message: msg })
    } finally { setBusy(false) }
  }

  return (
    <div className="relative hidden sm:block" ref={ref}>
      <button type="button" className={iconCls} aria-label="Help" ref={btn} aria-expanded={menu} onClick={() => { setAsked(true); setMenu((o) => !o) }}><HelpCircle size={18} /></button>
      {menu && (
        <div className="absolute right-0 top-full z-50 mt-2 w-72 animate-scale-in rounded-card border border-line bg-card p-1 shadow-overlay">
          {here && (
            <Link to={`/app/guide/${here.id}`} onClick={() => setMenu(false)} className={row}>
              <BookOpen size={16} className="mt-0.5 shrink-0 text-primary-ink" />
              <span className="min-w-0"><span className="block font-medium">Guide to this screen</span><span className="block text-body-sm text-ink-muted">{here.title}</span></span>
            </Link>
          )}
          <Link to="/app/guide" onClick={() => setMenu(false)} className={row}>
            <Library size={16} className="mt-0.5 shrink-0 text-ink-muted" />
            <span className="min-w-0"><span className="block font-medium">All guides</span><span className="block text-body-sm text-ink-muted">How each part of Metriq works</span></span>
          </Link>
          {enabled && (
            <>
              <div className="my-1 border-t border-line" />
              <button type="button" onClick={() => { setMenu(false); setOpen(true) }} className={row}>
                <LifeBuoy size={16} className="mt-0.5 shrink-0 text-ink-muted" />
                <span className="min-w-0"><span className="block font-medium">Tell Metriq support</span><span className="block text-body-sm text-ink-muted">Something is wrong or unclear</span></span>
              </button>
              <Link to="/app/help" onClick={() => setMenu(false)} className={row}>
                <Inbox size={16} className="mt-0.5 shrink-0 text-ink-muted" />
                <span className="min-w-0"><span className="block font-medium">My requests</span><span className="block text-body-sm text-ink-muted">What you sent and the answers</span></span>
              </Link>
            </>
          )}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Help: tell Metriq support"
        footer={<><Link to="/app/help" onClick={() => setOpen(false)} className="mr-auto text-body-sm font-semibold text-primary-ink">My requests</Link>
          <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={send} disabled={busy}>{busy ? 'Sending…' : 'Send'}</Button></>}>
        <div className="space-y-4">
          <TextField label="What is it about?" placeholder="e.g. The daily log will not save" value={subject} onChange={(e) => setSubject(e.target.value)} autoFocus />
          <div>
            <label className="mb-1 block text-body-sm font-semibold text-ink" htmlFor="help-body">What happened?</label>
            <textarea id="help-body" rows={5} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What you did, what you expected, what you saw instead."
              className="w-full rounded-btn border border-line bg-card px-3 py-2 text-body-md text-ink focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10" />
          </div>
          <p className="text-body-sm text-ink-muted">The page you are on and your browser are sent with it, so support can see what you saw.</p>
        </div>
      </Modal>
    </div>
  )
}
