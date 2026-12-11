import type { ProfilePlatform } from '@prisma/client'
import { meta } from './meta'
import { linkedin } from './linkedin'
import { youtube } from './youtube'
import type { Net, NetKey } from './types'

export * from './types'
export { NetError, setNetFetch } from './http'

/** The networks Metriq can sign in to. Every other kind of account stays typed by hand. */
export const NETS: Record<NetKey, Net> = { META: meta, LINKEDIN: linkedin, YOUTUBE: youtube }

export const netOf = (key: string): Net | null => (NETS as Record<string, Net>)[key] ?? null

/** The network a kind of account is connected through, if any. */
export const netFor = (platform: ProfilePlatform | string): Net | null => Object.values(NETS).find((n) => (n.platforms as string[]).includes(platform)) ?? null
