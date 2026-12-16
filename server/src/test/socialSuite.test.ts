import { describe, it, expect } from 'vitest'
import { expand, unknownVars, slotTimes, nextFree, VAR_NAME } from '../lib/social/suite'
import { checkTarget, textFor, readOptions, type RulePost, type RuleTarget } from '../lib/social/rules'
import { socialEventsOf, SOCIAL_EVENT_KEYS, EVENT_KEYS } from '../lib/webhooks'

// What a social project keeps beside its posts, where it needs no database: the variables of a caption, the
// posting times of the week, and which saves a project's webhook is told about.

describe('variables in a caption', () => {
  const vars = { site: 'https://rti.example', phone: '0300 1234567' }

  it('a name the project knows goes out as its value; one it does not know stays as typed', () => {
    expect(expand('Call {{phone}} or see {{ site }}.', vars)).toBe('Call 0300 1234567 or see https://rti.example.')
    expect(expand('See {{SITE}} and {{Site}}', vars)).toBe('See https://rti.example and https://rti.example')
    expect(expand('See {{shop}}', vars)).toBe('See {{shop}}')
    expect(expand('No names here', vars)).toBe('No names here')
    expect(expand(null, vars)).toBe('')
    expect(expand('{{site}}', null)).toBe('{{site}}')
    // A value is put in as it is: a name inside a value is not looked up again, and "$&" is only text.
    expect(expand('{{a}}', { a: '{{b}} costs $& more', b: 'x' })).toBe('{{b}} costs $& more')
    // Names of the object itself are not variables.
    expect(expand('{{constructor}} {{toString}}', vars)).toBe('{{constructor}} {{toString}}')
  })

  it('says which names are not variables of the project, each once', () => {
    expect(unknownVars('{{site}} {{shop}} {{shop}} {{Offer}}', vars)).toEqual(['shop', 'Offer'])
    expect(unknownVars('{{site}}', vars)).toEqual([])
    expect(unknownVars('{{site}}', null)).toEqual(['site'])
    expect(unknownVars(null, vars)).toEqual([])
  })

  it('a name is one word that starts with a letter', () => {
    for (const ok of ['site', 'Phone2', 'sign-off', 'a_b']) expect(VAR_NAME.test(ok)).toBe(true)
    for (const bad of ['', '2site', 'my site', 'a.b', '{{a}}', 'x'.repeat(41)]) expect(VAR_NAME.test(bad)).toBe(false)
  })

  it('the checks count what goes out, and say when a name is not a variable without stopping the post', () => {
    const post: RulePost = { title: 'T', format: 'TEXT', caption: 'See {{site}} and {{shop}}', hashtags: '#{{tag}}', link: null, files: [], cover: null, vars: { site: 'https://rti.example', tag: 'recycling' } }
    const target: RuleTarget = { accountId: 'a', platform: 'FACEBOOK', caption: null, options: readOptions({}), connected: true, auto: true }
    expect(textFor(post, target)).toBe('See https://rti.example and {{shop}}\n\n#recycling')
    const said = checkTarget(post, target).filter((p) => p.field === 'caption')
    expect(said).toHaveLength(1)
    expect(said[0].message).toMatch(/names \{\{shop\}\}, which is not a variable of this project/)
    expect(said[0].stops).toBe(false)
    // The words written for one account are filled in the same way.
    expect(textFor(post, { caption: 'Only {{site}}' })).toBe('Only https://rti.example\n\n#recycling')
    expect(checkTarget({ ...post, caption: 'See {{site}}' }, target).filter((p) => p.field === 'caption')).toEqual([])
  })
})

describe('the posting times of a project', () => {
  const zone = 'Asia/Karachi' // five hours ahead of UTC, no change of the clocks
  // Monday 7 December 2026, 08:00 in Karachi.
  const monday8 = new Date('2026-12-07T03:00:00Z')
  const slots = [{ weekday: 1, minute: 9 * 60 }, { weekday: 1, minute: 17 * 60 + 30 }, { weekday: 3, minute: 12 * 60 }]

  it('gives the times after now, in order, by the clock of the company', () => {
    const times = slotTimes(slots, zone, monday8, 8).map((d) => d.toISOString())
    expect(times).toEqual(['2026-12-07T04:00:00.000Z', '2026-12-07T12:30:00.000Z', '2026-12-09T07:00:00.000Z', '2026-12-14T04:00:00.000Z', '2026-12-14T12:30:00.000Z'])
    // A time that has passed today is not offered again today.
    expect(slotTimes(slots, zone, new Date('2026-12-07T04:00:00Z'), 1).map((d) => d.toISOString())).toEqual(['2026-12-07T12:30:00.000Z'])
    expect(slotTimes([], zone, monday8)).toEqual([])
    // The same time given twice is one time.
    expect(slotTimes([slots[0], slots[0]], zone, monday8, 1)).toHaveLength(1)
  })

  it('09:00 stays 09:00 when the clocks change', () => {
    // London goes from summer to winter time on Sunday 25 October 2026.
    const times = slotTimes([{ weekday: 6, minute: 540 }, { weekday: 1, minute: 540 }], 'Europe/London', new Date('2026-10-23T12:00:00Z'), 5).map((d) => d.toISOString())
    expect(times).toEqual(['2026-10-24T08:00:00.000Z', '2026-10-26T09:00:00.000Z'])
  })

  it('"Add to queue" takes the next time no other post has', () => {
    expect(nextFree(slots, zone, monday8, [])?.toISOString()).toBe('2026-12-07T04:00:00.000Z')
    expect(nextFree(slots, zone, monday8, [new Date('2026-12-07T04:00:30Z')])?.toISOString()).toBe('2026-12-07T12:30:00.000Z')
    expect(nextFree(slots, zone, monday8, [new Date('2026-12-07T04:00:00Z'), new Date('2026-12-07T12:30:00Z')])?.toISOString()).toBe('2026-12-09T07:00:00.000Z')
    // A post at a time of its own takes no posting time.
    expect(nextFree(slots, zone, monday8, [new Date('2026-12-07T05:15:00Z')])?.toISOString()).toBe('2026-12-07T04:00:00.000Z')
    expect(nextFree([], zone, monday8, [])).toBeNull()
  })
})

describe('what a project\'s webhook is told', () => {
  const at = new Date('2026-12-07T04:00:00Z')

  it('a line of a post\'s history is the event of that step', () => {
    const line = (type: string, more: object = {}) => socialEventsOf({ model: 'SocialPostEvent', operation: 'create', args: { data: {} }, result: { id: 'e1', brandId: 'b1', postId: 'p1', postTitle: 'Winter offer', type, actorId: 'u1', subjectId: 'u2', note: 'Please look', at, ...more } })
    expect(line('SUBMITTED')).toEqual([{ brandId: 'b1', event: 'post.sent_for_approval', data: expect.objectContaining({ postId: 'p1', title: 'Winter offer', byId: 'u1', toId: 'u2', note: 'Please look', at: at.toISOString() }) }])
    expect(line('CREATED')[0].event).toBe('post.created')
    expect(line('APPROVED')[0].event).toBe('post.approved')
    expect(line('CHANGES')[0].event).toBe('post.changes_requested')
    expect(line('SCHEDULED')[0].event).toBe('post.scheduled')
    expect(line('SENT')[0].event).toBe('post.published')
    expect(line('PUBLISHED')[0].event).toBe('post.published_all')
    expect(line('SEND_FAILED')[0].event).toBe('post.publishing_failed')
    // Steps nobody asked to hear about.
    for (const quiet of ['EDITED', 'BRIEFED', 'DELIVERED', 'MOVED']) expect(line(quiet)).toEqual([])
  })

  it('a post put in the archive, and an account connected or disconnected', () => {
    const post = { id: 'p1', brandId: 'b1', title: 'Winter offer', archivedAt: at }
    expect(socialEventsOf({ model: 'SocialPost', operation: 'update', args: { data: { archivedAt: at } }, result: post })).toEqual([{ brandId: 'b1', event: 'post.deleted', data: { postId: 'p1', title: 'Winter offer', at: at.toISOString() } }])
    expect(socialEventsOf({ model: 'SocialPost', operation: 'update', args: { data: { archivedAt: null } }, result: { ...post, archivedAt: null } })).toEqual([])
    expect(socialEventsOf({ model: 'SocialPost', operation: 'update', args: { data: { title: 'New' } }, result: post })).toEqual([])
    const account = { id: 'a1', brandId: 'b1', platform: 'FACEBOOK', handle: 'RTI', externalName: 'RTI Recycling', url: 'https://facebook.com/rti' }
    expect(socialEventsOf({ model: 'BrandProfile', operation: 'update', args: { data: { externalId: 'page-1', linkedAt: at } }, result: account })).toEqual([{ brandId: 'b1', event: 'account.added', data: { accountId: 'a1', platform: 'FACEBOOK', handle: 'RTI', name: 'RTI Recycling', url: 'https://facebook.com/rti' } }])
    expect(socialEventsOf({ model: 'BrandProfile', operation: 'update', args: { data: { externalId: null, connectionId: null } }, result: account })[0]).toMatchObject({ event: 'account.deleted', data: { accountId: 'a1', name: null } })
    // Reading an account's numbers is not news.
    expect(socialEventsOf({ model: 'BrandProfile', operation: 'update', args: { data: { syncedAt: at } }, result: account })).toEqual([])
    // Neither is anything that is not of a project.
    expect(socialEventsOf({ model: 'SocialPost', operation: 'update', args: { data: { archivedAt: at } }, result: { id: 'p1' } })).toEqual([])
    expect(socialEventsOf({ model: 'Lead', operation: 'create', args: { data: {} }, result: { id: 'l1', brandId: 'b1' } })).toEqual([])
  })

  it('the events of a project and the events of the company are two lists', () => {
    expect(SOCIAL_EVENT_KEYS).toEqual(['post.created', 'post.sent_for_approval', 'post.approved', 'post.changes_requested', 'post.scheduled', 'post.published', 'post.published_all', 'post.publishing_failed', 'post.deleted', 'account.added', 'account.deleted'])
    expect(SOCIAL_EVENT_KEYS.filter((k) => EVENT_KEYS.includes(k))).toEqual([])
  })
})
