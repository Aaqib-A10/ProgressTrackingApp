/**
 * A length of work, written the way people log it: "2w 4d 6h 45m" (weeks, days, hours, minutes).
 * A working week is 5 days and a working day 8 hours, so "1d" is 8 hours and "1w" is 40.
 * A number alone means hours ("2" and "1.5" are 2 hours and an hour and a half).
 *
 * The same file is in the server and in the website (client/src/lib/duration.ts): a test keeps them the same.
 */

export const HOUR_MIN = 60
export const DAY_MIN = 8 * HOUR_MIN
export const WEEK_MIN = 5 * DAY_MIN
/** The most one entry may hold: a working year. */
export const MAX_MINUTES = 52 * WEEK_MIN

const UNIT: Record<string, number> = { w: WEEK_MIN, d: DAY_MIN, h: HOUR_MIN, m: 1 }

/**
 * Minutes of what was typed. null: it is not in the format (or it is nothing, or more than a working year).
 * Each letter may be used once, in any order, with or without spaces: "1h 30m", "1h30m", "45m 2h".
 */
export function parseDuration(raw: string | null | undefined): number | null {
  const s = String(raw ?? '').trim().toLowerCase().replace(/,/g, '.')
  if (!s) return null
  let total = 0
  if (/^\d+(\.\d+)?$/.test(s)) total = Number(s) * HOUR_MIN
  else {
    const parts = s.match(/\d+(?:\.\d+)?\s*[wdhm]/g)
    if (!parts || parts.join('').replace(/\s+/g, '') !== s.replace(/\s+/g, '')) return null
    const seen = new Set<string>()
    for (const part of parts) {
      const unit = part[part.length - 1]
      if (seen.has(unit)) return null
      seen.add(unit)
      total += Number(part.slice(0, -1).trim()) * UNIT[unit]
    }
  }
  const minutes = Math.round(total)
  return Number.isFinite(minutes) && minutes > 0 && minutes <= MAX_MINUTES ? minutes : null
}

/** "2w 4d 6h 45m" for a number of minutes; "0m" for nothing. */
export function formatDuration(minutes: number | null | undefined): string {
  let left = Math.max(0, Math.round(Number(minutes) || 0))
  if (!left) return '0m'
  const out: string[] = []
  for (const [letter, size] of [['w', WEEK_MIN], ['d', DAY_MIN], ['h', HOUR_MIN], ['m', 1]] as const) {
    const n = Math.floor(left / size)
    if (n) { out.push(`${n}${letter}`); left -= n * size }
  }
  return out.join(' ')
}

/**
 * What is left of the work: what someone said is left, or else the estimate less the time logged (never below
 * nothing). null when there is neither an estimate nor a word about what is left.
 */
export function remainingOf(estimate: number | null | undefined, said: number | null | undefined, logged: number): number | null {
  if (said != null) return Math.max(0, said)
  if (estimate == null) return null
  return Math.max(0, estimate - logged)
}
