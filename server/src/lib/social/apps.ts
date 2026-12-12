import type { SocialNetApp } from '@prisma/client'
import { prisma } from '../prisma'
import { HttpError } from '../pm/access'
import { decryptSecret, encryptSecret } from '../leads/inbox'
import { NETS, NetError, type Net, type NetApp } from './net'
import type { SocialMe } from './access'

/**
 * The keys of a network's developer app, per company.
 *
 * Facebook with Instagram, LinkedIn and YouTube each let Metriq sign people in only through a developer app
 * made at that network: an id and a secret. They used to sit in the server's .env alone, so nothing could be
 * connected until whoever runs the server had put them there. Now whoever runs a social project types them in
 * the project's Settings (Accounts, "Set up"), and they are kept per company: each company brings its own app.
 *
 * The secret is sealed like the sign-in keys, is used only to talk to the network, and is never read back out
 * to a screen, a log or Metra. The id is not a secret (it is in every sign-in address) and is shown.
 * A company with no keys of its own for a network uses the ones in the server's .env, if they are there.
 */

/** The app keys a company signs in with at a network: its own, else the server's. null: not set up. */
export async function appFor(companyId: string, net: Net): Promise<NetApp | null> {
  const row = await prisma.socialNetApp.findFirst({ where: { companyId, network: net.key } })
  if (row) return { id: row.appId, secret: await decryptSecret(row.secretBox), configId: row.configId }
  return net.serverApp()
}

/** The networks a company can sign in to right now (by key). */
export async function readyNets(companyId: string): Promise<Set<string>> {
  const rows = await prisma.socialNetApp.findMany({ where: { companyId }, select: { network: true } })
  const own = new Set(rows.map((r) => r.network))
  return new Set(Object.values(NETS).filter((n) => own.has(n.key) || !!n.serverApp()).map((n) => n.key))
}

export type OwnApp = SocialNetApp & { setBy: { id: string; name: string } }

/** A company's own keys, by network (never opened here: the secret stays sealed). */
export async function appsOf(companyId: string): Promise<Map<string, OwnApp>> {
  const rows = await prisma.socialNetApp.findMany({ where: { companyId }, include: { setBy: { select: { id: true, name: true } } } })
  return new Map(rows.map((r) => [r.network, r]))
}

/** Keys that are in place are changed by whoever entered them, and by the people who run every project. */
export const mayChangeApp = (me: SocialMe, app: { setById: string }): boolean => me.lead || app.setById === me.id

export interface AppInput { appId: string; secret?: string | null; configId?: string | null }

/**
 * The sign-ins a company has at a network, and what to do about them, in words. Whoever is told to take them
 * out may not see all of them ("Sign-ins you can use" lists one's own; a lead sees every one).
 */
async function signIns(me: SocialMe, net: Net): Promise<{ n: number; made: string; out: string }> {
  const rows = await prisma.socialConnection.findMany({ where: { companyId: me.companyId, network: net.key }, select: { connectedById: true } })
  const n = rows.length
  const others = me.lead ? 0 : rows.filter((r) => r.connectedById !== me.id).length
  const out = others === 0 ? `take ${n === 1 ? 'it' : 'them'} out first (Accounts, "Sign-ins you can use", Remove)`
    : others === n ? `${n === 1 ? 'it is a colleague\'s' : 'they are colleagues\''}: a Marketing lead takes ${n === 1 ? 'it' : 'them'} out first, or does this for you`
    : `take yours out first (Accounts, "Sign-ins you can use", Remove); ${others} ${others === 1 ? 'is a colleague\'s' : 'are colleagues\''}, which a Marketing lead takes out`
  return { n, made: `${n} ${n === 1 ? 'sign-in was' : 'sign-ins were'}`, out }
}

/**
 * Enter or change a company's keys for a network. `checked`: the network was asked and knows the pair (only
 * Meta has such a question; a network that could not be reached is not a refusal, the keys are kept).
 */
export async function saveApp(me: SocialMe, net: Net, input: AppInput): Promise<{ id: string; appId: string; checked: boolean; fresh: boolean }> {
  const appId = input.appId.trim()
  const secret = (input.secret ?? '').trim()
  const configId = net.key === 'META' ? (input.configId ?? '').trim() || null : null
  if (!net.idShape.test(appId)) throw new HttpError(422, net.idWords)
  if (secret && (secret.length < 8 || /\s/.test(secret))) throw new HttpError(422, `That does not look like the ${net.keyNames.secret.toLowerCase()}: copy it whole, without spaces`)
  if (secret && secret === appId) throw new HttpError(422, `That is the ${net.keyNames.id} twice: the ${net.keyNames.secret.toLowerCase()} is another value in the app's settings`)
  if (configId && !/^\d{5,30}$/.test(configId)) throw new HttpError(422, 'A configuration ID is a number: copy it from Facebook Login for Business, Configurations')

  const have = await prisma.socialNetApp.findFirst({ where: { companyId: me.companyId, network: net.key }, include: { setBy: { select: { name: true } } } })
  if (have && !mayChangeApp(me, have)) throw new HttpError(403, `These keys were entered by ${have.setBy.name}: they or a Marketing lead change them`)
  if (!secret && (!have || have.appId !== appId)) throw new HttpError(422, `Enter the ${net.keyNames.secret.toLowerCase()} too`)

  // The app the server signs in with already: entering it again with a secret of one's own would only put a
  // second, unchecked copy of its secret in the way of the one that works.
  if (!have && net.serverApp()?.id === appId) throw new HttpError(409, `${net.label} is set up with this app already: nothing needs entering`)
  // A sign-in belongs to the app it was made with: with another app it cannot be renewed and stops working.
  const inUse = have ? have.appId : net.serverApp()?.id ?? null
  if (inUse && inUse !== appId) {
    const s = await signIns(me, net)
    if (s.n) throw new HttpError(409, `${s.made} made with the ${net.label} app in use now and would stop working with another app: ${s.out}, then enter the new keys`)
  }

  let checked = false
  if (net.check && secret) {
    try { await net.check({ id: appId, secret, configId }); checked = true } catch (e) {
      if (!(e instanceof NetError)) throw e
      // The network answered and said no. No answer at all (it could not be reached) is not a refusal.
      if (e.status >= 400 && e.status < 500) throw new HttpError(422, `${net.label} did not take these keys: ${e.message}`)
    }
  }

  try {
    // Whoever entered the keys first stays the one who may change them, also after a lead changed them.
    const row = have
      ? await prisma.socialNetApp.update({ where: { id: have.id }, data: { appId, configId, ...(secret ? { secretBox: await encryptSecret(secret) } : {}) } })
      : await prisma.socialNetApp.create({ data: { network: net.key, appId, configId, setById: me.id, secretBox: await encryptSecret(secret) } })
    return { id: row.id, appId: row.appId, checked, fresh: !have }
  } catch (e) {
    // Two people entering keys for the same network in the same second: the database lets one through.
    if ((e as { code?: string } | null)?.code === 'P2002') throw new HttpError(409, `Someone else entered the ${net.label} keys just now: look again`)
    throw e
  }
}

/** Take a company's own keys out. What is left is the server's keys, if there are any. */
export async function removeApp(me: SocialMe, net: Net): Promise<{ id: string; left: boolean }> {
  const have = await prisma.socialNetApp.findFirst({ where: { companyId: me.companyId, network: net.key }, include: { setBy: { select: { name: true } } } })
  if (!have) throw new HttpError(404, `This company has no ${net.label} keys of its own`)
  if (!mayChangeApp(me, have)) throw new HttpError(403, `These keys were entered by ${have.setBy.name}: they or a Marketing lead take them out`)
  const after = net.serverApp()?.id ?? null
  if (after !== have.appId) {
    const s = await signIns(me, net)
    if (s.n) throw new HttpError(409, `${s.made} made with these keys and would stop working without them: ${s.out}`)
  }
  await prisma.socialNetApp.delete({ where: { id: have.id } })
  return { id: have.id, left: !!after }
}
