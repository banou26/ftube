import { describe, expect, it } from 'vite-plus/test'

import {
  FTUBE_HOSTNAMES,
  FTUBE_ORIGINS,
  FTUBE_PRIMARY_ORIGIN,
  FTUBE_SHARE_ORIGIN,
  isFtubeHostname,
  isSandboxHostname,
  shareOrigin,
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

  it('always returns https://youtube.fkn.app for normal shareOrigin calls', () => {
    expect(shareOrigin('https://ftube.fkn.app')).toBe('https://youtube.fkn.app')
    expect(shareOrigin('https://youtube.fkn.app')).toBe('https://youtube.fkn.app')
    expect(shareOrigin('https://0xabc.sdbx.app')).toBe('https://youtube.fkn.app')
    expect(shareOrigin('http://ftube.sdbx.localhost:4561')).toBe('https://youtube.fkn.app')
    expect(shareOrigin('http://localhost:4561')).toBe('https://youtube.fkn.app')
    expect(shareOrigin('https://preview-123.youtube-3c4.pages.dev')).toBe('https://youtube.fkn.app')
    expect(shareOrigin('null')).toBe('https://youtube.fkn.app')
    expect(shareOrigin('not-a-url')).toBe('https://youtube.fkn.app')
  })

  it('preserves loopback origins only when preserveLocal is true', () => {
    expect(shareOrigin('http://localhost:4561', { preserveLocal: true })).toBe('http://localhost:4561')
    expect(shareOrigin('http://127.0.0.1:4173', { preserveLocal: true })).toBe('http://127.0.0.1:4173')
    expect(shareOrigin('http://[::1]:4173', { preserveLocal: true })).toBe('http://[::1]:4173')

    expect(shareOrigin('https://ftube.fkn.app', { preserveLocal: true })).toBe('https://youtube.fkn.app')
    expect(shareOrigin('https://youtube.fkn.app', { preserveLocal: true })).toBe('https://youtube.fkn.app')
    expect(shareOrigin('https://0xabc.sdbx.app', { preserveLocal: true })).toBe('https://youtube.fkn.app')
    expect(shareOrigin('http://ftube.sdbx.localhost:4561', { preserveLocal: true })).toBe('https://youtube.fkn.app')
    expect(shareOrigin('https://preview-123.youtube-3c4.pages.dev', { preserveLocal: true })).toBe('https://youtube.fkn.app')
    expect(shareOrigin('null', { preserveLocal: true })).toBe('https://youtube.fkn.app')
    expect(shareOrigin('javascript:alert(1)', { preserveLocal: true })).toBe('https://youtube.fkn.app')
    expect(shareOrigin('not a url', { preserveLocal: true })).toBe('https://youtube.fkn.app')
  })
})
