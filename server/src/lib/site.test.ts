import { describe, it, expect, afterEach } from 'vitest'
import { formerSites, knownSites, mainSite, siteOf } from './site'

// lib/site.ts: the addresses Metriq had before a move (APP_URL_FORMER).
const req = (host?: string) => ({ headers: host === undefined ? {} : { host } })
afterEach(() => { delete process.env.APP_URL_FORMER })

describe('The addresses Metriq had before', () => {
  it('there are none when the setting is empty', () => {
    expect(formerSites()).toEqual([])
    expect(knownSites()).toEqual([mainSite()])
    process.env.APP_URL_FORMER = ' , ,'
    expect(formerSites()).toEqual([])
  })

  it('reads several, without the slash at the end, once each, and never the main address', () => {
    process.env.APP_URL_FORMER = `https://pulsetrack.online/, https://www.pulsetrack.online ,https://pulsetrack.online, ${mainSite()}`
    expect(formerSites()).toEqual(['https://pulsetrack.online', 'https://www.pulsetrack.online'])
    expect(knownSites()[0]).toBe(mainSite())
  })

  it('leaves out what is not a plain http(s) address', () => {
    process.env.APP_URL_FORMER = 'pulsetrack.online, ftp://pulsetrack.online, https://pulsetrack.online/app, javascript:alert(1), https://ok.example'
    expect(formerSites()).toEqual(['https://ok.example'])
  })

  it('a request belongs to the address its Host names, and to the main address for any other name', () => {
    process.env.APP_URL_FORMER = 'https://pulsetrack.online'
    expect(siteOf(req('pulsetrack.online'))).toBe('https://pulsetrack.online')
    expect(siteOf(req('PulseTrack.Online'))).toBe('https://pulsetrack.online')
    expect(siteOf(req('evil.example'))).toBe(mainSite())
    expect(siteOf(req('pulsetrack.online.evil.example'))).toBe(mainSite())
    expect(siteOf(req('127.0.0.1:4000'))).toBe(mainSite())
    expect(siteOf(req())).toBe(mainSite())
  })
})
