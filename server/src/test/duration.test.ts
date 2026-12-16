import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { parseDuration, formatDuration, remainingOf, DAY_MIN, WEEK_MIN, MAX_MINUTES } from '../lib/duration'

// Time tracking's format, "2w 4d 6h 45m": what people type is turned into minutes and shown back the same way.

describe('a length of work, as people write it', () => {
  it('reads weeks, days, hours and minutes; a working day is 8 hours and a working week 5 days', () => {
    expect(parseDuration('45m')).toBe(45)
    expect(parseDuration('2h')).toBe(120)
    expect(parseDuration('1d')).toBe(DAY_MIN)
    expect(DAY_MIN).toBe(480)
    expect(parseDuration('1w')).toBe(WEEK_MIN)
    expect(WEEK_MIN).toBe(2400)
    expect(parseDuration('2w 4d 6h 45m')).toBe(2 * 2400 + 4 * 480 + 6 * 60 + 45)
  })

  it('takes it with or without spaces, in any order, in capitals, and a number alone as hours', () => {
    expect(parseDuration('1h30m')).toBe(90)
    expect(parseDuration(' 30m  1h ')).toBe(90)
    expect(parseDuration('1H 30M')).toBe(90)
    expect(parseDuration('2')).toBe(120)
    expect(parseDuration('1.5')).toBe(90)
    expect(parseDuration('1,5h')).toBe(90)
    expect(parseDuration('0.5d')).toBe(240)
  })

  it('says no to what is not in the format, to nothing, and to more than a working year', () => {
    for (const bad of ['', '  ', 'two hours', '2x', '1h 1h', '2h30', 'h', '-1h', '1h, 30m and more', '0m', '0', '1 hour']) expect(parseDuration(bad)).toBeNull()
    expect(parseDuration(null)).toBeNull()
    expect(parseDuration(undefined)).toBeNull()
    expect(parseDuration('52w')).toBe(MAX_MINUTES)
    expect(parseDuration('53w')).toBeNull()
  })

  it('writes minutes back the same way, largest first, and "0m" for nothing', () => {
    expect(formatDuration(0)).toBe('0m')
    expect(formatDuration(null)).toBe('0m')
    expect(formatDuration(45)).toBe('45m')
    expect(formatDuration(120)).toBe('2h')
    expect(formatDuration(480)).toBe('1d')
    expect(formatDuration(2 * 2400 + 4 * 480 + 6 * 60 + 45)).toBe('2w 4d 6h 45m')
    expect(formatDuration(2400 + 30)).toBe('1w 30m')
    for (const s of ['2w 4d 6h 45m', '3h 5m', '1d 1m']) expect(formatDuration(parseDuration(s))).toBe(s)
  })

  it('what is left: what someone said, or else the estimate less the time logged, never below nothing', () => {
    expect(remainingOf(null, null, 90)).toBeNull()
    expect(remainingOf(120, null, 0)).toBe(120)
    expect(remainingOf(120, null, 90)).toBe(30)
    expect(remainingOf(120, null, 500)).toBe(0)
    expect(remainingOf(120, 240, 90)).toBe(240)
    expect(remainingOf(null, 60, 0)).toBe(60)
    expect(remainingOf(120, 0, 10)).toBe(0)
  })

  it('the website has the same file', () => {
    const read = (p: string) => fs.readFileSync(path.resolve(__dirname, p), 'utf8').replace(/\r\n/g, '\n')
    expect(read('../../../client/src/lib/duration.ts')).toBe(read('../lib/duration.ts'))
  })
})
