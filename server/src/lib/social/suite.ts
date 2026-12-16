import { DateTime } from 'luxon'

/**
 * Two small things the Social workspace's composer and its posting schedule stand on.
 *
 *  - Variables: a project keeps short pieces of text under a name (a web address, a phone number, a sign-off).
 *    A caption names one as {{name}}; what goes out to the networks, and what the checks count, is the text
 *    with the value in its place. Changing the value changes every post that has not gone out yet.
 *  - The posting schedule: the times of the week a project posts at. "Add to queue" gives a post the next of
 *    those times that no other post has.
 */

// ------------------------------------------------------------------ variables

export const VAR_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/
const VAR_USE = /\{\{\s*([A-Za-z][A-Za-z0-9_-]{0,39})\s*\}\}/g

/** The text with every {{name}} the project knows replaced by its value. A name it does not know stays as typed. */
export function expand(text: string | null | undefined, vars: Record<string, string> | null | undefined): string {
  const s = text ?? ''
  if (!vars || !s.includes('{{')) return s
  return s.replace(VAR_USE, (all, name: string) => (Object.prototype.hasOwnProperty.call(vars, name.toLowerCase()) ? vars[name.toLowerCase()] : all))
}

/** Every {{name}} a text uses, in small letters (the way a project's variables are looked up). */
export function namesIn(text: string | null | undefined): string[] {
  const out = new Set<string>()
  for (const m of (text ?? '').matchAll(VAR_USE)) out.add(m[1].toLowerCase())
  return [...out]
}

/** The names a text uses that the project does not know. */
export function unknownVars(text: string | null | undefined, vars: Record<string, string> | null | undefined): string[] {
  const out = new Set<string>()
  for (const m of (text ?? '').matchAll(VAR_USE)) if (!vars || !Object.prototype.hasOwnProperty.call(vars, m[1].toLowerCase())) out.add(m[1])
  return [...out]
}

// ------------------------------------------------------------------ the posting schedule

/** weekday: 1 Monday ... 7 Sunday. minute: minutes after midnight in the company's time zone. */
export interface Slot { weekday: number; minute: number }

/** The posting times after `from`, in order, for the next `days` days. */
export function slotTimes(slots: Slot[], zone: string, from: Date, days = 28): Date[] {
  const out: Date[] = []
  const first = DateTime.fromJSDate(from).setZone(zone).startOf('day')
  for (let d = 0; d < days; d++) {
    const day = first.plus({ days: d })
    const today = slots.filter((s) => s.weekday === day.weekday).map((s) => s.minute).sort((a, b) => a - b)
    for (const minute of [...new Set(today)]) {
      // By the clock of the day, so 09:00 stays 09:00 across a change of the clocks.
      const at = day.set({ hour: Math.floor(minute / 60), minute: minute % 60, second: 0, millisecond: 0 })
      if (at.isValid && at.toMillis() > from.getTime()) out.push(at.toJSDate())
    }
  }
  return out
}

const sameMinute = (a: Date, b: Date): boolean => Math.floor(a.getTime() / 60000) === Math.floor(b.getTime() / 60000)

/** The next posting time no post has yet; null when the project has no posting times (or none free in two months). */
export function nextFree(slots: Slot[], zone: string, from: Date, taken: Date[]): Date | null {
  return slotTimes(slots, zone, from, 62).find((at) => !taken.some((t) => sameMinute(t, at))) ?? null
}

/** How long before a posting time a post can still be given it. */
export const QUEUE_LEAD_MS = 5 * 60000
