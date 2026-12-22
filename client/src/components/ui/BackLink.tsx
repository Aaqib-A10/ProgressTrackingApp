import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'

/** A page of ours came before this one in this tab (the router numbers them; the first one is 0). */
export const cameFromInside = (): boolean => Number((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0

/**
 * The arrow at the top of a document or a sheet: one step back, to the very list, folder or category it was
 * opened from. Opened from a link in a message or in a new tab there is nothing before it: then it goes to `to`.
 */
export function BackLink({ to, label = 'Back', className, children }: { to: string; label?: string; className?: string; children: ReactNode }) {
  const navigate = useNavigate()
  return (
    <Link
      to={to} title={label} aria-label={label} className={className}
      onClick={(e) => {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !cameFromInside()) return
        e.preventDefault()
        navigate(-1)
      }}
    >
      {children}
    </Link>
  )
}
