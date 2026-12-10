import type { Request } from 'express'
import rateLimit from 'express-rate-limit'
import { getClientIp } from '../lib/ip'

// Throttle only in production so local dev / automated tests aren't limited.
const enabled = process.env.NODE_ENV === 'production'

// Key on the REAL client IP. TRUST_PROXY is not set on prod, so req.ip is the
// proxy/socket address; getClientIp reads Cloudflare's CF-Connecting-IP (which
// CF overwrites and the client can't spoof) — consistent with the rest of the app.
const base = {
  standardHeaders: true as const,
  legacyHeaders: false,
  keyGenerator: (req: Request) => getClientIp(req),
  // Custom CF-aware key + no trust-proxy config → disable the library's startup
  // validations (they assume req.ip) so they don't warn/throw at boot.
  validate: false as const,
  skip: () => !enabled,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
}

/** Login — blunts online password brute-force. */
export const loginLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 10 })

/**
 * Account-mutating public endpoints (signup, forgot-password, reset-password):
 * tighter cap over a longer window to slow reset-token guessing and signup spam.
 */
export const sensitiveAuthLimiter = rateLimit({ ...base, windowMs: 60 * 60 * 1000, limit: 8 })

/** People outside Metriq asking to join a call by link: blunts link guessing and lobby spam. */
export const guestLimiter = rateLimit({ ...base, windowMs: 10 * 60 * 1000, limit: 30 })

/** Project file links for people outside the company: opening a folder and its files (generous), and passwords (tight). */
export const fileLinkLimiter = rateLimit({ ...base, windowMs: 10 * 60 * 1000, limit: 300 })
export const fileLinkUnlockLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 10 })

/**
 * Sign-in for MCP apps (register, token, revoke: routes/mcpAuth.ts): an app refreshes its token about once an hour,
 * so this is far above normal use and far below guessing.
 */
export const oauthLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 60, message: { error: 'temporarily_unavailable', error_description: 'Too many requests. Wait a few minutes.' } })

/** Claude's Metriq connector: generous (one task can take many calls), but not unlimited. */
export const mcpLimiter = rateLimit({ ...base, windowMs: 60 * 1000, limit: 240, message: { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Too many requests. Wait a minute.' } } })

/** The predictive dialer's link: one message per call, many agents at once. */
export const dialerHookLimiter = rateLimit({ ...base, windowMs: 60 * 1000, limit: 1200, message: { ok: false, error: 'Too many messages. Wait a minute.' } })

/** Website forms sending leads (public): a person sends one, a bot sends hundreds. */
export const leadInLimiter = rateLimit({ ...base, windowMs: 10 * 60 * 1000, limit: 60, message: { ok: false, error: 'Too many messages. Try again in a few minutes.' } })
