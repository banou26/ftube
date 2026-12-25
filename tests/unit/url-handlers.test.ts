import type { OriginalUrlResult, UrlHandlerResult } from '@fkn/lib/extension'

import { describe, expect, it, vi } from 'vite-plus/test'

import { DEFAULT_SETTINGS } from '../../src/settings'
import {
  describeOpenOriginalOutcome,
  describeYoutubeLinkActionOutcome,
  detectYoutubeLinkSupport,
  readYoutubeLinkHandlers,
  removeYoutubeLinkHandlers,
  requestYoutubeLinkHandlers,
  returnToOriginalYoutubeUrl,
  summarizeYoutubeLinkState,
  type UrlHandlerApi,
  YOUTUBE_LINK_DESTINATION,
  YOUTUBE_LINK_HOSTS,
  YOUTUBE_LINK_REASON,
} from '../../src/url-handlers'

const makeApi = (overrides: Partial<UrlHandlerApi> = {}): UrlHandlerApi => ({
  canRegisterUrlHandler: () => true,
  isExtensionExposed: () => true,
  readExtensionHandshake: () => ({ status: 'ok', abi: 9, operations: ['urlHandlers'] }),
  supportsOperation: (op: string) => op === 'urlHandlers',
  getUrlHandlers: vi.fn(async () => ({ status: 'ok', hosts: [] }) satisfies UrlHandlerResult),
  registerUrlHandler: vi.fn(async () => ({ status: 'granted', hosts: [] }) satisfies UrlHandlerResult),
  unregisterUrlHandler: vi.fn(async () => ({ status: 'ok', hosts: [] }) satisfies UrlHandlerResult),
  onUrlHandlersChange: vi.fn(() => () => {}),
  openOriginalUrlOnce: vi.fn(async () => ({ status: 'opening' }) satisfies OriginalUrlResult),
  ...overrides,
})

describe('YouTube URL handler constants and privacy boundary', () => {
  it('targets exact YouTube hosts and FTube\'s address with a valid reason', () => {
    expect(YOUTUBE_LINK_HOSTS).toEqual(['www.youtube.com', 'm.youtube.com'])
    expect(YOUTUBE_LINK_DESTINATION).toBe('https://ftube.fkn.app')
    expect(YOUTUBE_LINK_REASON.length).toBeGreaterThan(0)
    expect(YOUTUBE_LINK_REASON.length).toBeLessThanOrEqual(100)
    expect(/[\p{Cc}\p{Bidi_Control}]/u.test(YOUTUBE_LINK_REASON)).toBe(false)
  })

  it('keeps link handler grants out of DEFAULT_SETTINGS and cloud sync', () => {
    const keys = Object.keys(DEFAULT_SETTINGS)
    expect(keys.some(key => /urlhandler|linkhandler|openyoutube/i.test(key))).toBe(false)
  })
})

describe('detectYoutubeLinkSupport', () => {
  const httpsTop = { protocol: 'https:', hostname: 'ftube.fkn.app', isTop: true }

  it('reports supported when canRegisterUrlHandler returns true', () => {
    expect(detectYoutubeLinkSupport(httpsTop, makeApi())).toBe('supported')
  })

  it('reports not-top-level for iframes, non-HTTPS, and sandbox hostnames', () => {
    const api = makeApi({ canRegisterUrlHandler: () => false })
    expect(detectYoutubeLinkSupport({ protocol: 'https:', hostname: 'ftube.fkn.app', isTop: false }, api)).toBe('not-top-level')
    expect(detectYoutubeLinkSupport({ protocol: 'http:', hostname: 'localhost', isTop: true }, api)).toBe('not-top-level')
    expect(detectYoutubeLinkSupport({ protocol: 'https:', hostname: 'abc123.sdbx.app', isTop: true }, api)).toBe('not-top-level')
    expect(detectYoutubeLinkSupport({ protocol: 'https:', hostname: 'sdbx.app', isTop: true }, api)).toBe('not-top-level')
  })

  it('reports missing-extension when top-level HTTPS has no exposed extension', () => {
    const api = makeApi({
      canRegisterUrlHandler: () => false,
      isExtensionExposed: () => false,
    })
    expect(detectYoutubeLinkSupport(httpsTop, api)).toBe('missing-extension')
  })

  it('reports outdated-extension for ABI < 9 or outdated handshake status', () => {
    expect(detectYoutubeLinkSupport(httpsTop, makeApi({
      canRegisterUrlHandler: () => false,
      readExtensionHandshake: () => ({ status: 'ok', abi: 8, operations: [] }),
    }))).toBe('outdated-extension')
    expect(detectYoutubeLinkSupport(httpsTop, makeApi({
      canRegisterUrlHandler: () => false,
      readExtensionHandshake: () => ({ status: 'outdated', abi: 7, required: 8, operations: [] }),
    }))).toBe('outdated-extension')
  })

  it('reports unsupported when ABI 9 extension omits urlHandlers (e.g. private window)', () => {
    const api = makeApi({
      canRegisterUrlHandler: () => false,
      readExtensionHandshake: () => ({ status: 'ok', abi: 9, operations: [] }),
      supportsOperation: () => false,
    })
    expect(detectYoutubeLinkSupport(httpsTop, api)).toBe('unsupported')
  })
})

describe('summarizeYoutubeLinkState', () => {
  it('summarizes off, all enabled, partial, denied, and revoked states accurately', () => {
    const off = summarizeYoutubeLinkState({
      status: 'ok',
      hosts: [
        { host: 'www.youtube.com', state: 'off' },
        { host: 'm.youtube.com', state: 'off' },
      ],
    })
    expect(off.enabledCount).toBe(0)
    expect(off.allEnabled).toBe(false)
    expect(off.someEnabled).toBe(false)
    expect(off.missingHosts).toEqual(['www.youtube.com', 'm.youtube.com'])

    const partial = summarizeYoutubeLinkState({
      status: 'partial',
      hosts: [
        { host: 'www.youtube.com', state: 'enabled', destination: YOUTUBE_LINK_DESTINATION },
        { host: 'm.youtube.com', state: 'revoked' },
      ],
    })
    expect(partial.enabledCount).toBe(1)
    expect(partial.enabledHosts).toEqual(['www.youtube.com'])
    expect(partial.missingHosts).toEqual(['m.youtube.com'])
    expect(partial.allEnabled).toBe(false)
    expect(partial.someEnabled).toBe(true)
    expect(partial.rows.map(r => r.state)).toEqual(['enabled', 'revoked'])

    const all = summarizeYoutubeLinkState({
      status: 'ok',
      hosts: YOUTUBE_LINK_HOSTS.map(host => ({ host, state: 'enabled', destination: YOUTUBE_LINK_DESTINATION })),
    })
    expect(all.allEnabled).toBe(true)
    expect(all.someEnabled).toBe(true)
    expect(all.missingHosts).toEqual([])
  })

  it('tells a choice that still opens the old address from one that is on', () => {
    const summary = summarizeYoutubeLinkState({
      status: 'ok',
      hosts: [
        { host: 'www.youtube.com', state: 'enabled', destination: 'https://youtube.fkn.app' },
        { host: 'm.youtube.com', state: 'enabled', destination: YOUTUBE_LINK_DESTINATION },
      ],
    })
    expect(summary.rows.map(row => row.state)).toEqual(['old', 'enabled'])
    expect(summary).toMatchObject({ oldHosts: ['www.youtube.com'], enabledHosts: ['m.youtube.com'], allEnabled: false })
  })

  it('never guesses enabled from failed or unsupported reads', () => {
    const unavailable = summarizeYoutubeLinkState({ status: 'unavailable', hosts: [] })
    expect(unavailable.anyUnavailable).toBe(true)
    expect(unavailable.enabledCount).toBe(0)
    expect(unavailable.rows.every(row => row.state === 'unavailable')).toBe(true)

    const unsupported = summarizeYoutubeLinkState({ status: 'unsupported', hosts: [] })
    expect(unsupported.anyUnavailable).toBe(false)
    expect(unsupported.enabledCount).toBe(0)
    expect(unsupported.rows.every(row => row.state === 'off')).toBe(true)
  })
})

describe('action helpers and outcome messages', () => {
  it('invokes SDK helpers synchronously with exact payload', async () => {
    const api = makeApi()
    await readYoutubeLinkHandlers(api)
    expect(api.getUrlHandlers).toHaveBeenCalledWith({ hosts: YOUTUBE_LINK_HOSTS })

    await requestYoutubeLinkHandlers(['www.youtube.com'], api)
    expect(api.registerUrlHandler).toHaveBeenCalledWith({
      hosts: ['www.youtube.com'],
      destination: 'https://ftube.fkn.app',
      reason: 'Open YouTube links in FTube',
    })

    await removeYoutubeLinkHandlers(YOUTUBE_LINK_HOSTS, api)
    expect(api.unregisterUrlHandler).toHaveBeenCalledWith({ hosts: YOUTUBE_LINK_HOSTS })

    await returnToOriginalYoutubeUrl(api)
    expect(api.openOriginalUrlOnce).toHaveBeenCalledTimes(1)
  })

  it('maps every UrlHandlerResult status to user-facing feedback', () => {
    const statuses: UrlHandlerResult['status'][] = [
      'ok',
      'granted',
      'partial',
      'denied',
      'dismissed',
      'changed',
      'unsupported',
      'invalid',
      'gesture-required',
      'unverified',
      'unavailable',
    ]
    for (const status of statuses) {
      const enable = describeYoutubeLinkActionOutcome('enable', { status, hosts: [] }, 'supported')
      const disable = describeYoutubeLinkActionOutcome('disable', { status, hosts: [] }, 'supported')
      expect(typeof enable.message).toBe('string')
      expect(typeof disable.message).toBe('string')
      expect(enable.message).not.toMatch(/[\u2013\u2014]/)
      expect(disable.message).not.toMatch(/[\u2013\u2014]/)
    }

    expect(describeYoutubeLinkActionOutcome('enable', { status: 'unsupported', hosts: [] }, 'missing-extension').action).toBe('install')
    expect(describeYoutubeLinkActionOutcome('enable', { status: 'unsupported', hosts: [] }, 'outdated-extension').message).toMatch(/0\.1\.67|update/i)
    expect(describeYoutubeLinkActionOutcome('enable', { status: 'unsupported', hosts: [] }, 'not-top-level').action).toBe('open-web')
  })

  it('maps every OriginalUrlResult status to user-facing feedback', () => {
    const statuses: OriginalUrlResult['status'][] = [
      'opening',
      'no-original',
      'gesture-required',
      'unavailable',
      'unsupported',
    ]
    for (const status of statuses) {
      const msg = describeOpenOriginalOutcome({ status }, status === 'unsupported' ? 'missing-extension' : 'supported')
      expect(msg).not.toMatch(/[\u2013\u2014]/)
      if (status === 'opening') expect(msg).toBe('')
      else expect(msg.length).toBeGreaterThan(0)
    }
  })
})
