import type { Response } from 'express'
import { once } from 'node:events'
import fs from 'fs/promises'
import path from 'path'
import { prisma } from './prisma'
import { walledTables } from '../scripts/companyWallsSql'

/**
 * A company's own data: hand all of it out as one file, and remove all of it for good. Used by the owner console
 * and by the company's own admins (Company settings → Your data), so both give exactly the same file.
 */

/** Tables whose rows can each be megabytes: read a few at a time. */
const HEAVY_ROWS = new Set(['PmSheet', 'PmSheetVersion'])
/** Never handed out: passwords, sign-in secrets and keys. Everything else the company made is theirs to take. */
const SECRET_FIELDS = new Set(['passwordHash', 'tokenHash', 'totpSecret', 'twoStepRecovery', 'token', 'guestToken', 'secret', 'secretBox', 'tokenBox', 'refreshBox'])

/**
 * Stream every record of the company as one JSON file: { exportedAt, company, tables: { <Table>: [rows] } }.
 * Tables are read a thousand rows at a time, so a big company does not fill the server's memory.
 */
export async function streamCompanyExport(res: Response, c: { id: string; slug: string } & Record<string, unknown>): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="metriq-${c.slug}-${new Date().toISOString().slice(0, 10)}.json"`)
  // The file is written as fast as whoever fetches it takes it, not as fast as the database gives it:
  // otherwise a company with many big sheets would sit whole in the server's memory.
  const put = async (text: string): Promise<void> => {
    if (!res.write(text) && !res.destroyed) await Promise.race([once(res, 'drain'), once(res, 'close')]).catch(() => undefined)
  }
  await put(`{"exportedAt":${JSON.stringify(new Date().toISOString())},"company":${JSON.stringify(c)},"tables":{`)
  let first = true
  for (const t of walledTables()) {
    // Whoever asked has gone: nothing more is read.
    if (res.destroyed) return
    const delegate = (prisma as unknown as Record<string, { findMany: (a: unknown) => Promise<Record<string, unknown>[]> }>)[t.table[0].toLowerCase() + t.table.slice(1)]
    await put(`${first ? '' : ','}${JSON.stringify(t.table)}:[`)
    first = false
    let skip = 0
    let written = 0
    let last: string | null = null
    // A row of these can be megabytes (a whole workbook), so they are read a few at a time.
    // In the order of their ids, each read starting after the last id written: a sheet or a version someone
    // adds or takes away while the file is being written then never makes another one be left out or written twice.
    const heavy = HEAVY_ROWS.has(t.table)
    const page = heavy ? 5 : 1000
    for (;;) {
      const rows: Record<string, unknown>[] = heavy
        ? await delegate.findMany({ where: { companyId: c.id, ...(last ? { id: { gt: last } } : {}) }, take: page, orderBy: { id: 'asc' } })
        : await delegate.findMany({ where: { companyId: c.id }, take: page, skip })
      for (const r of rows) {
        const safe = Object.fromEntries(Object.entries(r).filter(([k]) => !SECRET_FIELDS.has(k)))
        await put(`${written++ ? ',' : ''}${JSON.stringify(safe)}`)
      }
      if (rows.length < page || res.destroyed) break
      skip += rows.length
      if (heavy) last = String(rows[rows.length - 1].id)
    }
    await put(']')
  }
  res.end('}}')
}

/** Remove a company and everything it has, for good: its records (they hang off the company) and its files. */
export async function removeCompany(companyId: string): Promise<void> {
  await prisma.company.delete({ where: { id: companyId } })
  for (const area of ['', 'chat', 'projects', 'project-files', 'docs']) await fs.rm(path.resolve('uploads', area, companyId), { recursive: true, force: true }).catch(() => undefined)
}
