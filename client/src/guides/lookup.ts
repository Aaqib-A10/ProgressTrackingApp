import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * The guides without their weight: the text of every guide is a file of its own (guides/index.ts), fetched the first
 * time something asks. The Help button and the empty states ask through here.
 */
type Guides = typeof import('./index')
let asked: Promise<Guides> | null = null

export function loadGuides(): Promise<Guides> {
  if (!asked) asked = import('./index').catch((e) => { asked = null; throw e })
  return asked
}

/** The guide of the screen that is open: its id and title. Nothing until the guides are read, and nothing when `on` is false. */
export function useGuideHere(on = true): { id: string; title: string } | null {
  const { pathname } = useLocation()
  const [guides, setGuides] = useState<Guides | null>(null)
  const want = on && pathname.startsWith('/app/')
  useEffect(() => {
    if (!want || guides) return
    let alive = true
    loadGuides().then((m) => { if (alive) setGuides(m) }).catch(() => { /* no guide link this time */ })
    return () => { alive = false }
  }, [want, guides])
  if (!want || !guides) return null
  const g = guides.guideForPath(pathname)
  return g ? { id: g.id, title: g.title } : null
}
