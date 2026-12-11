/**
 * The one door Metriq uses to talk to a social network. Every call goes through `call`, so the tests can put
 * their own answers in its place (setNetFetch) and nothing of a key ever reaches a log or an error message:
 * an error carries what the network answered, never the address that was called.
 */

export type NetBody = NonNullable<RequestInit['body']>

export type NetFetch = (url: string, init?: RequestInit & { duplex?: 'half' }) => Promise<Response>

let impl: NetFetch | null = null

/** Tests: answer in place of the network. `null` puts the real one back. */
export function setNetFetch(f: NetFetch | null): void { impl = f }

export class NetError extends Error {
  /** The network no longer accepts the key: the person has to sign in again. */
  reconnect: boolean
  /** Worth another try later without anyone doing anything (the network was busy or slow). */
  again: boolean
  /** Nobody knows whether the network carried the request out (no answer came, or its own side broke half way). */
  unsure: boolean
  status: number
  code: string | null
  constructor(message: string, o: { status?: number; code?: string | number | null; reconnect?: boolean; again?: boolean; unsure?: boolean } = {}) {
    super(message)
    this.name = 'NetError'
    this.status = o.status ?? 0
    this.code = o.code === undefined || o.code === null ? null : String(o.code)
    this.reconnect = !!o.reconnect
    this.again = !!o.again
    this.unsure = !!o.unsure
  }
}

export interface NetAnswer {
  status: number
  ok: boolean
  headers: Headers
  // What the network sent back: parsed when it is JSON, otherwise {}.
  json: any // eslint-disable-line @typescript-eslint/no-explicit-any
  text: string
}

export interface CallInit {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  headers?: Record<string, string>
  /** Added to the address. */
  query?: Record<string, string | number | boolean | null | undefined>
  /** Sent as a form (application/x-www-form-urlencoded). */
  form?: Record<string, string | number | boolean | null | undefined>
  /** Sent as JSON. */
  json?: unknown
  /** Sent as it is (file bytes, a multipart form, a stream). */
  body?: NetBody
  duplex?: 'half'
  timeoutMs?: number
}

const clean = (o: Record<string, string | number | boolean | null | undefined>): [string, string][] =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])

export function withQuery(url: string, query?: CallInit['query']): string {
  if (!query) return url
  const q = new URLSearchParams(clean(query)).toString()
  return q ? `${url}${url.includes('?') ? '&' : '?'}${q}` : url
}

/** A call that only reads: whatever happened to it, nothing was posted. */
export const reads = (init: CallInit = {}): boolean => (init.method ?? (init.form !== undefined || init.json !== undefined || init.body !== undefined ? 'POST' : 'GET')) === 'GET'

/** One request. Never throws for an answer of the network (look at `ok`); throws NetError when it cannot be reached. */
export async function call(url: string, init: CallInit = {}): Promise<NetAnswer> {
  const f: NetFetch | null = impl ?? (process.env.NODE_ENV === 'test' ? null : (fetch as unknown as NetFetch))
  if (!f) throw new NetError('No network in tests: give the answers with setNetFetch')
  const headers: Record<string, string> = { ...(init.headers ?? {}) }
  let body: NetBody | undefined = init.body
  if (init.form) { body = new URLSearchParams(clean(init.form)); headers['Content-Type'] = 'application/x-www-form-urlencoded' }
  else if (init.json !== undefined) { body = JSON.stringify(init.json); headers['Content-Type'] = 'application/json' }
  let res: Response
  try {
    res = await f(withQuery(url, init.query), {
      method: init.method ?? (body === undefined ? 'GET' : 'POST'), headers, body,
      ...(init.duplex ? { duplex: init.duplex } : {}),
      signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
    })
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    // Never connected (no such host, nobody listening): the request did not leave. Anything else may have arrived.
    const cause = String((e as { cause?: { code?: unknown } } | null)?.cause?.code ?? '')
    const neverLeft = !timedOut && ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(cause)
    throw new NetError(timedOut ? 'The network did not answer in time' : 'The network could not be reached', { again: true, unsure: !neverLeft && !reads(init) })
  }
  const text = await res.text().catch(() => '')
  let json: unknown = {}
  if (text) { try { json = JSON.parse(text) } catch { json = {} } }
  return { status: res.status, ok: res.ok, headers: res.headers, json: json ?? {}, text }
}

/** Short and safe to show: the network's own words, cut to a line. */
export const said = (s: unknown, max = 400): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 0 : ms))
