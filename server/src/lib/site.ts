import type { Request } from 'express'
import { appUrl } from './mail'

/**
 * Metriq's own address, and the addresses it had before.
 *
 * APP_URL is the address Metriq calls itself: every link in an email, a notification or a page is built from it.
 * APP_URL_FORMER (optional, several separated by commas) lists the addresses it answered on before a move
 * (pulsetrack.online, until the move to metriqofficial.com). nginx still passes the API of a former address to
 * this app, so what was set up with it keeps working: an app (Claude, ChatGPT...) connected to
 * https://<former>/api/mcp, a lead form posted from another website, a dialer hook, a link in an old email.
 *
 * Only sign-in for apps needs to know which address a request came in on: an app checks that the address in
 * Metriq's answer is the one it connected to (lib/mcpAuth.ts). Everything else uses the main address.
 */

const clean = (u: string) => u.trim().replace(/\/+$/, '')

/** The address Metriq calls itself, without a slash at the end. */
export const mainSite = (): string => clean(appUrl())

/** The addresses Metriq had before, without the main one. Anything that is not an http(s) address is left out. */
export function formerSites(): string[] {
  const main = mainSite()
  const out: string[] = []
  for (const raw of (process.env.APP_URL_FORMER ?? '').split(',')) {
    const u = clean(raw)
    if (!u) continue
    let ok = false
    try { const p = new URL(u); ok = (p.protocol === 'https:' || p.protocol === 'http:') && p.origin === u } catch { ok = false }
    if (ok && u !== main && !out.includes(u)) out.push(u)
  }
  return out
}

/** Every address that is Metriq: the main one first. */
export const knownSites = (): string[] => [mainSite(), ...formerSites()]

const hostOf = (site: string): string => { try { return new URL(site).host.toLowerCase() } catch { return '' } }

/**
 * The one of Metriq's addresses a request came in on (nginx passes the Host it was asked for). A request on any
 * other name, or with no Host, counts as the main address: the Host header only ever picks from Metriq's own list.
 */
export function siteOf(req: Pick<Request, 'headers'>): string {
  const host = String(req.headers.host ?? '').trim().toLowerCase()
  if (!host) return mainSite()
  return knownSites().find((s) => hostOf(s) === host) ?? mainSite()
}
