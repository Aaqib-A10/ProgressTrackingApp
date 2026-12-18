import { useEffect, useSyncExternalStore } from 'react'

/**
 * A page whose board fills the screen (it scrolls inside its columns) says so here, and the app shell then drops the
 * room it keeps under other pages for the corner buttons, so the board reaches the bottom of the screen (tablets up).
 */
let count = 0
const subs = new Set<() => void>()
const emit = () => { for (const f of subs) f() }

export function useFillPage(on: boolean): void {
  useEffect(() => {
    if (!on) return
    count++
    emit()
    return () => { count--; emit() }
  }, [on])
}

export function useIsFillPage(): boolean {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => count > 0)
}
