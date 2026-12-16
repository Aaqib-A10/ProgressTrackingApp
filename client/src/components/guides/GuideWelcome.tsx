import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, X } from 'lucide-react'
import type { CurrentUser } from '../../lib/types'

/**
 * The first days of a new person: a card on top of the dashboard that points at the guides. It shows for two weeks
 * after the account was made and goes for good with "Got it" (kept in this browser). People who were here before the
 * guides existed never see it.
 */
const DAYS = 14
const key = (id: string) => `pt-guide-welcome-${id}`
const seen = (id: string) => { try { return localStorage.getItem(key(id)) === '1' } catch { return false } }

export function GuideWelcome({ user }: { user: CurrentUser }) {
  const [gone, setGone] = useState(() => seen(user.id))
  const joined = user.joinedAt ? new Date(user.joinedAt).getTime() : NaN
  const fresh = Number.isFinite(joined) && Date.now() - joined < DAYS * 86400000
  if (gone || !fresh || user.supportSession) return null
  const runs = user.role === 'SUPER_ADMIN' || !!user.permissions?.includes('company.settings')
  const close = () => { try { localStorage.setItem(key(user.id), '1') } catch { /* private window */ } setGone(true) }
  const link = 'inline-flex h-8 items-center rounded-btn px-3 text-body-sm font-semibold'

  return (
    <div className="tone-indigo g-wash g-ring mx-auto mb-4 flex w-full max-w-[1800px] items-start gap-3.5 rounded-card border bg-card p-4 shadow-card">
      <span className="g-fill flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"><BookOpen size={20} strokeWidth={1.9} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold leading-6 tracking-[-0.01em] text-ink">Welcome to Metriq, {user.name.split(' ')[0]}</p>
        <p className="mt-0.5 max-w-3xl text-body-md text-ink-muted">
          {runs
            ? 'Every part of your menu has a short guide: what it is for, what to set up first, and how to do each thing. Start with the setup of your company, then read your first day.'
            : 'Every part of your menu has a short guide: what it is for and how to do each thing. Start with your first day. It takes about three minutes.'}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {runs && <Link to="/app/guide/company-setup" className={`${link} bg-primary text-primary-on hover:bg-primary-700`}>Set up your company</Link>}
          <Link to="/app/guide/first-day" className={runs ? `${link} border border-line bg-card text-ink shadow-xs hover:bg-slate-50` : `${link} bg-primary text-primary-on hover:bg-primary-700`}>Your first day in Metriq</Link>
          <Link to="/app/guide" className={`${link} text-primary-ink hover:underline`}>All guides</Link>
        </div>
      </div>
      <button type="button" onClick={close} aria-label="Got it" title="Got it" className="shrink-0 rounded-btn p-1.5 text-ink-muted hover:bg-slate-200/60 hover:text-ink"><X size={16} /></button>
    </div>
  )
}
