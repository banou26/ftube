import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { Platform } from '../../../src/engine/platform'
import type { FrameApi } from '../../../src/frame/protocol'

import { AGENT_UNAVAILABLE } from '../../../src/engine/agent-host'
import { buildId, reloadOnceForBuild } from '../../../src/engine/engine-build'
import { SIGNED_IN_KEY } from '../../../src/engine/signed-in'
import { BUILD, querySelector } from '../fixtures/build-tag'

const frameModule = vi.hoisted(() => ({ created: 0, closed: 0 }))
vi.mock('../../../src/frame/index', () => ({
  createDirectFrameApi: () => {
    frameModule.created += 1
    return {} as FrameApi
  },
  closeEngineSessions: () => {
    frameModule.closed += 1
  },
}))

vi.mock('../../../src/frame/innertube', () => ({
  initInnertube: () => {},
  resetInnertubeState: () => {},
}))

vi.mock('../../../src/frame/botguard', () => ({
  resetPoTokenSession: async () => {},
}))

describe('the build id', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is the one the page names in its yt-build tag', () => {
    vi.stubGlobal('document', { querySelector })
    expect(buildId()).toBe(BUILD)
  })

  it('reloads once per pair of builds instead of looping', () => {
    const reload = vi.fn()
    const storage = new Map<string, string>()
    vi.stubGlobal('document', { querySelector })
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
    })
    expect(reloadOnceForBuild('next-build', reload)).toBe(true)
    expect(reloadOnceForBuild('next-build', reload)).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('starting the in-process local engine', () => {
  const open: MessagePort[] = []

  const fakePlatform = (): Platform => ({
    extFetch: async () => null,
    openEgressPort: () => {
      const ch = new MessageChannel()
      open.push(ch.port1, ch.port2)
      return ch.port2
    },
    openExtFetchPort: () => {
      const ch = new MessageChannel()
      open.push(ch.port1, ch.port2)
      return ch.port2
    },
    promptInstall: async () => false,
    browserSession: {} as Platform['browserSession'],
    abortEgress: () => {},
  })

  const fakeAgentHost = (signedIn: boolean) => {
    const ch = new MessageChannel()
    open.push(ch.port1, ch.port2)
    return {
      host: { openBridge: () => ch.port2, stop: () => {}, signedIn },
      answerCookie: (answer: (id: number) => { result?: string, error?: string } | undefined) => {
        ch.port1.addEventListener('message', (event) => {
          const request = event.data as { id?: number, method?: string }
          if (request.method !== 'cookie' || typeof request.id !== 'number') return
          const reply = answer(request.id)
          if (reply) ch.port1.postMessage({ id: request.id, ...reply })
        })
        ch.port1.start()
      },
    }
  }

  const installHost = (stored: Record<string, string> = {}) => {
    vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored[key] ?? null,
      removeItem: (key: string) => { delete stored[key] },
    })
    return stored
  }

  beforeEach(() => {
    vi.resetModules()
    frameModule.created = 0
    frameModule.closed = 0
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    for (const port of open.splice(0)) port.close()
  })

  it('signed out, starts directly and returns the FrameApi handle', async () => {
    installHost()
    const { host } = fakeAgentHost(false)
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    expect(handle.signedIn).toBe(false)
    expect(frameModule.created).toBe(1)
    handle.close()
    expect(frameModule.closed).toBe(1)
  })

  it('signed in, boots on the FKN page cookies when they hold a session', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const { host, answerCookie } = fakeAgentHost(true)
    answerCookie(() => ({ result: 'PREF=f6=40000000; SAPISID=abc/def' }))
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    expect(handle.signedIn).toBe(true)
    const { realm } = await import('../../../src/frame/realm')
    expect(realm.cookie).toBe('PREF=f6=40000000; SAPISID=abc/def')
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    handle.close()
  })

  it('signed in, a jar with no session clears yt-client:signed-in', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const { host, answerCookie } = fakeAgentHost(true)
    answerCookie(() => ({ result: 'PREF=f6=40000000' }))
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    expect(handle.signedIn).toBe(false)
    expect(stored[SIGNED_IN_KEY]).toBeUndefined()
    handle.close()
  })

  it('signed in, a page that is unavailable boots signed out and keeps yt-client:signed-in', async () => {
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const { host, answerCookie } = fakeAgentHost(true)
    answerCookie(() => ({ error: AGENT_UNAVAILABLE }))
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const handle = await startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    expect(handle.signedIn).toBe(false)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    handle.close()
  })

  it('signed in, a page that never answers boots signed out once its wait runs out, keeping yt-client:signed-in', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const stored = installHost({ [SIGNED_IN_KEY]: '1' })
    const { host, answerCookie } = fakeAgentHost(true)
    const asked: number[] = []
    answerCookie((id) => {
      asked.push(id)
      return undefined
    })
    const { startLocalEngine } = await import('../../../__yt_engine__/local')
    const pending = startLocalEngine({ platform: fakePlatform(), agentHost: host, direct: true })
    for (let tries = 0; tries < 500 && asked.length === 0; tries++) await new Promise((resolve) => setImmediate(resolve))
    expect(asked).toHaveLength(1)
    let resolved = false
    void pending.then(() => { resolved = true })
    await vi.advanceTimersByTimeAsync(29_999)
    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const handle = await pending
    expect(handle.signedIn).toBe(false)
    expect(stored[SIGNED_IN_KEY]).toBe('1')
    handle.close()
  })
})
