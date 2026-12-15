import { useSyncExternalStore } from 'react'

/**
 * Notices from Metriq itself (the owner console sends them to a company or to everyone): shown in a bar at the
 * top of the app until the person closes it. The top bar loads them with the bell's list and puts them here.
 */
export interface Notice { id: string; title: string; body: string }

let current: Notice[] = []
const listeners = new Set<() => void>()

export function setNotices(next: Notice[]): void {
  if (JSON.stringify(next) === JSON.stringify(current)) return
  current = next
  listeners.forEach((f) => f())
}

export function useNotices(): Notice[] {
  return useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => current)
}

/** Closed by the person: gone from the bar at once (the server is told by whoever calls this). */
export function dropNotice(id: string): void {
  setNotices(current.filter((n) => n.id !== id))
}
