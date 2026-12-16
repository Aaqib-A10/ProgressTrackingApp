import { useEffect, useMemo, type ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { LAST_30, useOpensOnLast30, useRange } from '../../../components/layout/AppShell'
import { lastDays } from '../../../components/layout/RangeSelector'
import { periodDates } from '../projects/docs/PeriodSummary'
import type { Format, Pillar, ProjectRef, Stage, Step } from '../../../lib/socialApi'
import { cn } from '../../../lib/cn'

/**
 * The Social workspace: the small things every one of its screens draws the same way — the stage of
 * a post, a network, a pillar, a project's mark, numbers and dates, and the period picked at the top
 * of the page. Colours are the theme's hues only.
 */

// ---------- Stages ----------

export const STAGE_META: Record<Stage, { label: string; chip: string; dot: string; hint: string }> = {
  DRAFT: { label: 'Draft', chip: 'bg-slate-500/10 text-ink-muted', dot: 'bg-slate-400', hint: 'Being written' },
  DESIGN: { label: 'In design', chip: 'bg-purple-subtle text-purple-ink', dot: 'bg-purple-vivid', hint: 'With the designer' },
  REVIEW: { label: 'In review', chip: 'bg-blue-subtle text-blue-ink', dot: 'bg-blue-vivid', hint: 'Waiting for approval' },
  CHANGES: { label: 'Changes needed', chip: 'bg-red-subtle text-red-ink', dot: 'bg-red-vivid', hint: 'Sent back' },
  APPROVED: { label: 'Approved', chip: 'bg-green-subtle text-green-ink', dot: 'bg-green-vivid', hint: 'Ready to go out' },
  SCHEDULED: { label: 'Scheduled', chip: 'bg-yellow-subtle text-yellow-ink', dot: 'bg-yellow-vivid', hint: 'Has its day and time' },
  PUBLISHED: { label: 'Published', chip: 'bg-teal-subtle text-teal-ink', dot: 'bg-teal-vivid', hint: 'Live' },
}

export function StageChip({ stage, className }: { stage: Stage; className?: string }) {
  const s = STAGE_META[stage] ?? STAGE_META.DRAFT
  return <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-px text-[11.5px] font-medium', s.chip, className)}><span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} />{s.label}</span>
}

/** What each step is called on its button. */
export const STEP_LABEL: Record<Step, string> = {
  BRIEF: 'Hand to designer',
  READY: 'Design is ready',
  SUBMIT: 'Send for approval',
  APPROVE: 'Approve',
  CHANGES: 'Ask for changes',
  SCHEDULE: 'Schedule',
  PUBLISH: 'Mark published',
  REOPEN: 'Back to draft',
}

export const FORMAT_LABEL: Record<Format, string> = { IMAGE: 'Image', CAROUSEL: 'Carousel', VIDEO: 'Video', REEL: 'Reel / Short', STORY: 'Story', TEXT: 'Text', LINK: 'Link' }

// ---------- Networks ----------

const NETWORK_META: Record<string, { label: string; code: string; cls: string }> = {
  INSTAGRAM: { label: 'Instagram', code: 'IG', cls: 'bg-pink-subtle text-pink-ink' },
  FACEBOOK: { label: 'Facebook', code: 'FB', cls: 'bg-blue-subtle text-blue-ink' },
  LINKEDIN: { label: 'LinkedIn', code: 'IN', cls: 'bg-teal-subtle text-teal-ink' },
  X: { label: 'X', code: 'X', cls: 'bg-slate-500/15 text-ink' },
  TIKTOK: { label: 'TikTok', code: 'TT', cls: 'bg-purple-subtle text-purple-ink' },
  YOUTUBE: { label: 'YouTube', code: 'YT', cls: 'bg-red-subtle text-red-ink' },
  REDDIT: { label: 'Reddit', code: 'RD', cls: 'bg-orange-subtle text-orange-ink' },
  GOOGLE_BUSINESS: { label: 'Google Business', code: 'GB', cls: 'bg-green-subtle text-green-ink' },
  OTHER: { label: 'Other', code: '••', cls: 'bg-slate-500/10 text-ink-muted' },
}
export const networkLabel = (platform: string) => (NETWORK_META[platform] ?? NETWORK_META.OTHER).label
/** "Instagram · @rti" (the handle when the account has one). */
export const accountName = (a: { platform: string; handle: string | null }) => (a.handle ? `${networkLabel(a.platform)} · ${a.handle}` : networkLabel(a.platform))

export function NetworkMark({ platform, size = 20, live, liveLabel = 'live', className }: { platform: string; size?: number; live?: boolean; /** What the dot means here: the post is live, or the account is connected. */ liveLabel?: string; className?: string }) {
  const n = NETWORK_META[platform] ?? NETWORK_META.OTHER
  return (
    <span title={live ? `${n.label} · ${liveLabel}` : n.label} style={{ width: size, height: size, fontSize: Math.max(8.5, size * 0.42) }}
      className={cn('relative inline-flex shrink-0 items-center justify-center rounded-md font-semibold leading-none tracking-[-0.02em]', n.cls, className)}>
      {n.code}
      {live && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-teal-vivid ring-2 ring-card" />}
    </span>
  )
}

export function NetworkRow({ accounts, max = 5, size = 18 }: { accounts: { id: string; platform: string; handle: string | null; live?: boolean }[]; max?: number; size?: number }) {
  if (!accounts.length) return <span className="text-[11.5px] text-ink-faint">No account picked</span>
  return (
    <span className="inline-flex items-center gap-1">
      {accounts.slice(0, max).map((a) => <NetworkMark key={a.id} platform={a.platform} size={size} live={a.live} />)}
      {accounts.length > max && <span className="text-[11px] tabular-nums text-ink-muted">+{accounts.length - max}</span>}
    </span>
  )
}

// ---------- Pillars and projects ----------

export const HUE_CHIP: Record<string, { chip: string; dot: string }> = {
  blue: { chip: 'bg-blue-subtle text-blue-ink', dot: 'bg-blue-vivid' },
  purple: { chip: 'bg-purple-subtle text-purple-ink', dot: 'bg-purple-vivid' },
  pink: { chip: 'bg-pink-subtle text-pink-ink', dot: 'bg-pink-vivid' },
  red: { chip: 'bg-red-subtle text-red-ink', dot: 'bg-red-vivid' },
  orange: { chip: 'bg-orange-subtle text-orange-ink', dot: 'bg-orange-vivid' },
  yellow: { chip: 'bg-yellow-subtle text-yellow-ink', dot: 'bg-yellow-vivid' },
  green: { chip: 'bg-green-subtle text-green-ink', dot: 'bg-green-vivid' },
  teal: { chip: 'bg-teal-subtle text-teal-ink', dot: 'bg-teal-vivid' },
}
export function PillarChip({ pillar, className }: { pillar: Pillar | null | undefined; className?: string }) {
  if (!pillar) return null
  return <span className={cn('inline-flex max-w-full shrink-0 items-center truncate rounded-full px-2 py-px text-[11px] font-medium', (HUE_CHIP[pillar.color] ?? HUE_CHIP.blue).chip, className)}>{pillar.name}</span>
}

const TONES = ['indigo', 'sky', 'emerald', 'amber', 'rose', 'violet']
/** The tone class of a project: the colour it was given, else one taken in turn. */
export const toneOf = (color: string | null | undefined, index = 0) => `tone-${color && TONES.includes(color) ? color : TONES[index % TONES.length]}`

export function ProjectMark({ project, size = 36, index = 0, className }: { project: Pick<ProjectRef, 'name' | 'color'>; size?: number; index?: number; className?: string }) {
  const letters = project.name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?'
  return (
    <span style={{ width: size, height: size, fontSize: size * 0.38 }} className={cn(toneOf(project.color, index), 'g-fill inline-flex shrink-0 items-center justify-center rounded-lg font-semibold tracking-[-0.02em]', className)}>
      {letters}
    </span>
  )
}

// ---------- Numbers and dates ----------

/**
 * A field with no height, width, padding or text size of its own. The shared `fieldCls` fixes all four (h-9 w-full px-3),
 * and a second width or height written beside it does not win: a small select came out full width (on screen, 11 Dec 2026).
 */
export const fieldBare = 'rounded-btn border border-line bg-card text-ink shadow-xs focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15 disabled:bg-slate-50 disabled:text-ink-muted'

export const num = (v: number | null | undefined) => (v == null ? '–' : v.toLocaleString())
/** "+56", "−12", "0"; "–" when it is not known. */
export const signed = (v: number | null | undefined) => (v == null ? '–' : v > 0 ? `+${v.toLocaleString()}` : v < 0 ? `−${Math.abs(v).toLocaleString()}` : '0')
export const pct = (v: number | null | undefined, digits = 1) => (v == null ? '–' : `${(v * 100).toFixed(Math.abs(v * 100) >= 100 ? 0 : digits)}%`)
export const signedPct = (v: number | null | undefined) => (v == null ? '' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`)
export const hours = (v: number | null | undefined) => (v == null ? '–' : v < 1 ? `${Math.max(1, Math.round(v * 60))} min` : v < 48 ? `${v.toFixed(v < 10 ? 1 : 0)} h` : `${(v / 24).toFixed(1)} d`)

/** "9 Dec" from YYYY-MM-DD. */
export const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
export const dayLong = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
/** "9 Dec, 14:30" from an instant. */
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const dateOnly = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** The period picked at the top of the page (Today, Week, Month, 3 Months, Custom), as two days and its name. */
export function usePeriod(): { from: string; to: string; label: string } {
  const { range, custom } = useRange()
  return useMemo(() => periodDates(range, custom), [range, custom])
}

/**
 * The period of a screen of follower numbers: the one picked at the top of the page, and the last 30 days until the
 * person picks one (one day of followers says little). The dates are right from the first paint, so nothing is asked twice.
 */
export function usePeriodFrom30(): { from: string; to: string; label: string } {
  const on30 = useOpensOnLast30()
  const picked = usePeriod()
  const today = new Date().toDateString()
  return useMemo(() => {
    if (!on30) return picked
    const d = lastDays(30)
    return { from: d.start, to: d.end, label: LAST_30 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on30, picked, today])
}

/** Up or down against the period before: an arrow and the difference. Nothing when it cannot be compared. */
export function Delta({ now, before, className }: { now: number | null | undefined; before: number | null | undefined; className?: string }) {
  if (now == null || before == null) return null
  const d = now - before
  const Icon = d > 0 ? ArrowUpRight : d < 0 ? ArrowDownRight : Minus
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-[11.5px] font-medium tabular-nums', d > 0 ? 'text-success-ink' : d < 0 ? 'text-danger-ink' : 'text-ink-faint', className)} title={`${signed(before)} in the period before`}>
      <Icon size={12} />{d === 0 ? 'same' : signed(d)}
    </span>
  )
}

// ---------- Layout ----------

export function Tabs<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: ReactNode; count?: number }[]; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="pt-tabs inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-slate-100 p-0.5 ring-1 ring-inset ring-line/60">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button key={o.value} type="button" role="tab" aria-selected={on} onClick={() => onChange(o.value)}
            className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-[background-color,color,box-shadow] duration-150',
              on ? 'bg-card text-ink shadow-[0_1px_2px_rgb(var(--shadow)/0.08),0_0_0_1px_rgb(var(--line-strong)/0.5)]' : 'text-ink-muted hover:text-ink')}>
            {o.icon}{o.label}
            {o.count != null && o.count > 0 && <span className={cn('rounded-full px-1.5 text-[10.5px] tabular-nums', on ? 'bg-primary/10 text-primary-ink' : 'bg-ink/[0.07] text-ink-muted')}>{o.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

export function Chip({ children, tone = 'neutral', title }: { children: ReactNode; tone?: 'neutral' | 'primary' | 'danger' | 'warning' | 'success'; title?: string }) {
  const cls = { neutral: 'bg-card/70 text-ink-muted ring-1 ring-line', primary: 'bg-primary/10 text-primary-ink', danger: 'bg-danger/10 text-danger-ink', warning: 'bg-warning/[0.12] text-warning-ink', success: 'bg-success/10 text-success-ink' }[tone]
  return <span title={title} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-px text-[12px] font-medium tabular-nums', cls)}>{children}</span>
}

export const linkBtn = 'inline-flex h-7 items-center gap-1.5 rounded-btn border border-line bg-card px-2.5 text-[12.5px] font-medium text-ink shadow-xs hover:border-line-strong hover:bg-slate-50'

/** What a line of a post's history, or of the work list, says. */
export function eventText(e: { type: string; subject: { name: string } | null; note?: string | null }): string {
  const to = e.subject ? ` ${e.subject.name}` : ''
  switch (e.type) {
    case 'CREATED': return 'started the post'
    case 'BRIEFED': return e.subject ? `handed it to${to} to design` : 'handed it to a designer'
    case 'DELIVERED': return 'finished the design'
    case 'SUBMITTED': return e.subject ? `sent it to${to} for approval` : 'sent it for approval'
    case 'APPROVED': return 'approved it'
    case 'CHANGES': return 'asked for changes'
    case 'SCHEDULED': return 'scheduled it'
    case 'PUBLISHED': return 'marked it published'
    case 'EDITED': return 'changed it after it was approved'
    case 'MOVED': return 'took it back to draft'
    default: return e.type.toLowerCase()
  }
}

/**
 * A file let go beside a drop zone is not opened by the browser in place of Metriq (which would throw away
 * whatever was being written). The zones themselves take their files before this is asked.
 */
export function useNoStrayDrop() {
  useEffect(() => {
    const stop = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop) }
  }, [])
}
