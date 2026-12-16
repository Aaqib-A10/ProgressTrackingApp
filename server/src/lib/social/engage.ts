import { prisma } from '../prisma'
import { NetError, netFor } from './net'
import { keyFor } from './connect'

/**
 * Engagement: the comments people leave under a project's posts, read from the networks into one inbox, so the
 * team answers them from Metriq. A comment waits (OPEN) until someone answers it or marks it as dealt with
 * (DONE). An answer written on the network itself counts: the comment it answers is done the next time the
 * account is read.
 *
 * Read for the networks whose module has `comments` (Facebook Pages and Instagram today). Each account is read
 * with the posts, every 6 hours, and at once when someone presses "Read now" in the inbox.
 */

export const COMMENTS_BACK_DAYS = 30
/** "Read now" does not ask a network again within this long. */
export const REREAD_AFTER_MS = 2 * 60000

export interface CommentsRead { ok: boolean; found: number; error: string | null }

/** Can Metriq read the comments of this kind of account? */
export const readsComments = (platform: string): boolean => !!netFor(platform)?.comments

/** Read the comments of one account now. Never throws: what went wrong is given back in the network's words. */
export async function syncComments(profileId: string): Promise<CommentsRead> {
  const p = await prisma.brandProfile.findUnique({ where: { id: profileId }, include: { connection: true } })
  if (!p || !p.externalId || !p.connectionId || !p.connection) return { ok: false, found: 0, error: 'This account is not connected' }
  const net = netFor(p.platform)
  if (!net?.comments) return { ok: false, found: 0, error: 'Metriq does not read the comments of this kind of account' }
  try {
    const key = await keyFor(p)
    const list = await net.comments({ ...key, handle: p.handle }, new Date(Date.now() - COMMENTS_BACK_DAYS * 86400000))
    const now = new Date()
    for (const c of list) {
      const about = {
        postExternalId: c.postExternalId, postUrl: c.postUrl ? c.postUrl.slice(0, 2000) : null, postText: c.postText ? c.postText.slice(0, 500) : null,
        parentExternalId: c.parentExternalId, authorName: c.authorName.slice(0, 200), authorExternalId: c.authorExternalId, mine: c.mine,
        text: c.text.slice(0, 8000), postedAt: c.postedAt, likes: c.likes, fetchedAt: now,
      }
      await prisma.socialNetComment.upsert({
        where: { profileId_externalId: { profileId: p.id, externalId: c.externalId } },
        update: about,
        // What the account wrote itself waits for nobody.
        create: { brandId: p.brandId, profileId: p.id, externalId: c.externalId, ...about, state: c.mine ? 'DONE' : 'OPEN' },
      })
    }
    // Answered on the network: done, unless a person has already said what it is.
    const answered = [...new Set(list.filter((c) => c.mine && c.parentExternalId).map((c) => c.parentExternalId!))]
    if (answered.length) await prisma.socialNetComment.updateMany({ where: { profileId: p.id, externalId: { in: answered }, state: 'OPEN', doneAt: null }, data: { state: 'DONE', doneAt: now } })
    await prisma.brandProfile.update({ where: { id: p.id }, data: { commentsAt: now } })
    return { ok: true, found: list.length, error: null }
  } catch (e) {
    if (!(e instanceof NetError)) console.error('[social-engage]', profileId, e)
    return { ok: false, found: 0, error: (e instanceof NetError ? e.message : 'Metriq could not finish reading the comments (a fault on its own side). It is tried again by itself.').slice(0, 500) }
  }
}

/** Answer a comment on its network, as the account. Throws NetError with the network's own words when it refuses. */
export async function replyOn(profileId: string, comment: { externalId: string; postExternalId: string }, text: string): Promise<string> {
  const p = await prisma.brandProfile.findUnique({ where: { id: profileId }, include: { connection: true } })
  if (!p || !p.externalId || !p.connectionId || !p.connection) throw new NetError('This account is no longer connected: connect it again in the project settings', { reconnect: true })
  const net = netFor(p.platform)
  if (!net?.reply) throw new NetError('Metriq cannot answer on this kind of account: answer on the network itself')
  const key = await keyFor(p)
  return (await net.reply({ ...key, handle: p.handle }, comment, text)).externalId
}
