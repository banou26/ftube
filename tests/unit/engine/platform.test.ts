import { describe, expect, it, vi } from 'vite-plus/test'

import {
  carriesIdentity,
  hasActiveVideoPlayback,
  isOpaqueRedirect,
  mayHonourManualRedirect,
  mayRetryOnBackgroundStop,
  setShellUpdateTakenHandler,
} from '../../../src/engine/platform'

// the extension's native fetch cannot carry an identity: the `new Request(...)` constructor drops forbidden header names, and the lib smuggles only `origin` and `referer` back out
describe('carriesIdentity', () => {
  it('keeps SABR media on the extension path', () => {
    expect(carriesIdentity({
      origin: 'https://www.youtube.com',
      referer: 'https://www.youtube.com/',
      'content-type': 'application/x-protobuf',
    })).toBe(false)
  })

  it('tunnels a request carrying a session cookie', () => {
    expect(carriesIdentity({ cookie: 'SAPISID=x; __Secure-3PAPISID=y' })).toBe(true)
  })

  it('tunnels a SAPISIDHASH request even though the header survives the constructor', () => {
    expect(carriesIdentity({
      'content-type': 'application/json',
      'x-goog-visitor-id': 'visitor',
      authorization: 'SAPISIDHASH 1234_abcdef',
    })).toBe(true)
  })

  it('keeps the signed-out attestation call on the extension path', () => {
    expect(carriesIdentity({
      'content-type': 'application/json',
      'x-goog-visitor-id': 'visitor',
      'x-youtube-client-name': '1',
    })).toBe(false)
  })

  it('matches header names case insensitively', () => {
    expect(carriesIdentity({ Cookie: 'SAPISID=x' })).toBe(true)
    expect(carriesIdentity({ Authorization: 'SAPISIDHASH 1_a' })).toBe(true)
  })

  it('treats a request with no headers as anonymous', () => {
    expect(carriesIdentity(undefined)).toBe(false)
    expect(carriesIdentity({})).toBe(false)
  })
})

// an opaque redirect's status 0 makes `new Response(body, { status: 0 })` throw, taking the service worker's request handler down as a 500
describe('extension redirect handling', () => {
  it('declines an opaque redirect so the tunnel can serve it', () => {
    expect(isOpaqueRedirect({ status: 0, type: 'opaqueredirect' })).toBe(true)
    expect(isOpaqueRedirect({ status: 0 })).toBe(true)
  })

  it('keeps every real answer on the extension', () => {
    expect(isOpaqueRedirect({ status: 200, type: 'basic' })).toBe(false)
    expect(isOpaqueRedirect({ status: 302, type: 'basic' })).toBe(false)
    expect(isOpaqueRedirect({ status: 404 })).toBe(false)
  })
})

// the fallback above is a RE-ISSUE, so only a request that can be replayed may ask for the redirect mode that could produce an answer needing one
describe('which requests may read their own redirects', () => {
  it('lets a read honour manual, since replaying it is free', () => {
    expect(mayHonourManualRedirect('GET')).toBe(true)
    expect(mayHonourManualRedirect('HEAD')).toBe(true)
    expect(mayHonourManualRedirect(undefined)).toBe(true)
    expect(mayHonourManualRedirect('get')).toBe(true)
  })

  it('makes a write follow instead, so no answer can need replaying', () => {
    expect(mayHonourManualRedirect('POST')).toBe(false)
    expect(mayHonourManualRedirect('PUT')).toBe(false)
    expect(mayHonourManualRedirect('DELETE')).toBe(false)
    expect(mayHonourManualRedirect('PATCH')).toBe(false)
  })
})

describe('retrying extension fetch after an idle service-worker stop', () => {
  it('retries GET and HEAD requests and SABR videoplayback POSTs, never non-SABR POSTs', () => {
    expect(mayRetryOnBackgroundStop('https://www.youtube.com/watch?v=1', 'GET')).toBe(true)
    expect(mayRetryOnBackgroundStop('https://www.youtube.com/watch?v=1', 'HEAD')).toBe(true)
    expect(mayRetryOnBackgroundStop('https://rr1---sn-test.googlevideo.com/videoplayback?rn=1', 'POST')).toBe(true)
    expect(mayRetryOnBackgroundStop('http://rr1---sn-test.googlevideo.com/videoplayback?rn=1', 'POST')).toBe(false)
    expect(mayRetryOnBackgroundStop('https://www.youtube.com/youtubei/v1/like/like', 'POST')).toBe(false)
    expect(mayRetryOnBackgroundStop('not a url', 'POST')).toBe(false)
  })
})

describe('waitForBroker', () => {
  it('resolves @fkn/lib once the broker iframe loads without waiting on extension exposure or relayWorker', async () => {
    vi.resetModules()
    const loadHandlers = new Set<() => void>()
    const appended: unknown[] = []
    const iframe = {
      src: '',
      addEventListener: (type: string, cb: () => void) => {
        if (type === 'load') loadHandlers.add(cb)
      },
    }
    const relayWorker = vi.fn(async () => {})
    const setMissingExtensionHandler = vi.fn()
    const attachFrame = vi.fn()

    vi.stubGlobal('window', { parent: undefined, addEventListener: () => {} })
    vi.stubGlobal('document', {
      querySelector: () => null,
      createElement: () => iframe,
      body: { appendChild: (el: unknown) => appended.push(el) },
    })
    vi.doMock('@fkn/lib', () => ({
      attachFrame,
      isExtensionExposed: () => false,
      relayWorker,
      setMissingExtensionHandler,
    }))

    try {
      const { waitForBroker } = await import('../../../src/engine/platform')
      let resolved = false
      const pending = waitForBroker().then((lib) => {
        resolved = true
        return lib
      })
      await Promise.resolve()
      expect(appended).toEqual([iframe])
      expect(resolved).toBe(false)

      for (const cb of loadHandlers) cb()
      const lib = await pending
      expect(resolved).toBe(true)
      expect(lib.attachFrame).toBe(attachFrame)
      expect(setMissingExtensionHandler).toHaveBeenCalledWith(null)
      expect(relayWorker).not.toHaveBeenCalled()
    } finally {
      vi.doUnmock('@fkn/lib')
      vi.unstubAllGlobals()
    }
  })

  // Mutation: take any frame whose address starts with fkn.app/api for the broker frame, and a page fkn.app embeds as
  // /api?page=<name> leaves this realm with no broker frame of its own.
  it('mounts its broker frame beside a page fkn.app embeds as /api?page=<name>, and none beside a broker frame', async () => {
    for (const [present, mounts] of [
      ['https://fkn.app/api?page=account', true],
      ['https://fkn.app/api', false],
      ['https://fkn.app/api?coi=1', false],
    ] as const) {
      vi.resetModules()
      const appended: unknown[] = []
      const iframe = {
        src: '',
        addEventListener: (type: string, cb: () => void) => {
          if (type === 'load') queueMicrotask(cb)
        },
      }
      vi.stubGlobal('window', { parent: undefined, addEventListener: () => {} })
      vi.stubGlobal('document', {
        // the exact (`=`) and prefix (`^=`) src selectors, over the one frame already in the page
        querySelector: (selectors: string) => selectors.split(',').some((selector) => {
          const match = /^iframe\[src(\^?)="([^"]*)"\]$/.exec(selector.trim())
          return Boolean(match && (match[1] ? present.startsWith(match[2]!) : present === match[2]))
        }) ? { src: present } : null,
        createElement: () => iframe,
        body: { appendChild: (el: unknown) => appended.push(el) },
      })
      vi.doMock('@fkn/lib', () => ({
        attachFrame: vi.fn(),
        isExtensionExposed: () => false,
        relayWorker: vi.fn(),
        setMissingExtensionHandler: vi.fn(),
      }))
      try {
        const { waitForBroker } = await import('../../../src/engine/platform')
        await waitForBroker()
        expect(appended.length, present).toBe(mounts ? 1 : 0)
      } finally {
        vi.doUnmock('@fkn/lib')
        vi.unstubAllGlobals()
      }
    }
  })
})

describe('shell update handling during active playback', () => {
  it('detects active video playback from playing video elements', () => {
    expect(hasActiveVideoPlayback([])).toBe(false)
    expect(hasActiveVideoPlayback([{ paused: true, ended: false }])).toBe(false)
    expect(hasActiveVideoPlayback([{ paused: false, ended: true }])).toBe(false)
    expect(hasActiveVideoPlayback([{ paused: false, ended: false }])).toBe(true)
  })

  it('wires setShellUpdateTakenHandler to @fkn/lib shell.onUpdateTaken when the lib loads', async () => {
    vi.resetModules()
    const updateHandlers: Array<() => void> = []
    const unsub = vi.fn()
    const onUpdateTaken = vi.fn((cb: () => void) => {
      updateHandlers.push(cb)
      return unsub
    })
    const iframe = { src: '', addEventListener: (_: string, cb: () => void) => { queueMicrotask(cb) } }
    vi.stubGlobal('window', { parent: undefined, addEventListener: () => {} })
    vi.stubGlobal('document', {
      querySelector: () => null,
      createElement: () => iframe,
      body: { appendChild: () => {} },
    })
    vi.doMock('@fkn/lib', () => ({
      attachFrame: vi.fn(),
      isExtensionExposed: () => true,
      relayWorker: vi.fn(),
      setMissingExtensionHandler: vi.fn(),
      shell: { onUpdateTaken },
    }))
    try {
      const mod = await import('../../../src/engine/platform')
      const handler = vi.fn()
      mod.setShellUpdateTakenHandler(handler)
      await mod.waitForBroker()
      expect(onUpdateTaken).toHaveBeenCalledTimes(1)
      updateHandlers[0]!()
      expect(handler).toHaveBeenCalledTimes(1)

      mod.setShellUpdateTakenHandler(undefined)
      expect(unsub).toHaveBeenCalledTimes(1)
    } finally {
      vi.doUnmock('@fkn/lib')
      vi.unstubAllGlobals()
    }
  })
})
