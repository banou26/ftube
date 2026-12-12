import { describe, expect, it } from 'vite-plus/test'

import {
  FTUBE_HOSTNAMES,
  FTUBE_ORIGINS,
  FTUBE_PRIMARY_ORIGIN,
  FTUBE_SHARE_ORIGIN,
  isFtubeHostname,
  isSandboxHostname,
} from '../../src/origins'

describe('origins helpers', () => {
  it('defines ftube.fkn.app as primary origin and youtube.fkn.app as share origin', () => {
    expect(FTUBE_PRIMARY_ORIGIN).toBe('https://ftube.fkn.app')
    expect(FTUBE_SHARE_ORIGIN).toBe('https://youtube.fkn.app')
    expect(FTUBE_ORIGINS).toEqual(['https://ftube.fkn.app', 'https://youtube.fkn.app'])
    expect([...FTUBE_HOSTNAMES]).toEqual(['ftube.fkn.app', 'youtube.fkn.app'])
  })

  it('matches first-party FTube and sandbox hostnames case-insensitively', () => {
    expect(isFtubeHostname('ftube.fkn.app')).toBe(true)
    expect(isFtubeHostname('  YOUTUBE.FKN.APP ')).toBe(true)
    expect(isFtubeHostname('fkn.app')).toBe(false)
    expect(isFtubeHostname('app.sdbx.app')).toBe(false)

    expect(isSandboxHostname('sdbx.app')).toBe(true)
    expect(isSandboxHostname('0xabc.SDBX.APP')).toBe(true)
    expect(isSandboxHostname('ftube.sdbx.localhost')).toBe(true)
    expect(isSandboxHostname('ftube.fkn.app')).toBe(false)
    expect(isSandboxHostname('localhost')).toBe(false)
  })
})
