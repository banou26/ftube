import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { APP_ORIGIN, CHALLENGE, fakeAgentPage } from './agent-fakes'

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve))
}

const advance = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) {
    await vi.advanceTimersByTimeAsync(Math.min(250, left))
    await flush()
  }
}

describe('BotGuard calls waiting on fkn.app permission consent', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('pauses the 5 s create timeout while addScriptTag waits on fkn.app consent, then completes when allowed', async () => {
    const { createAgentHost } = await import('../../../src/engine/agent-host')
    const { installAgent } = await import('../../../src/engine/botguard-agent')
    const { connectAgent, engineAgent } = await import('../../../src/frame/agent')

    let answerConsent!: (allow: boolean) => void
    let consentCards = 0
    const page = fakeAgentPage()

    const host = createAgentHost({
      attach: async () => ({
        frame: {
          addScriptTag: async () => {
            consentCards += 1
            const allowed = await new Promise<boolean>((resolve) => { answerConsent = resolve })
            if (!allowed) throw Object.assign(new Error('LocatorDeniedError'), { name: 'LocatorDeniedError' })
            installAgent({ scope: page.scope, appOrigin: APP_ORIGIN, runScript: page.runScript, fetch: page.fetch, readCookie: page.readCookie })
          },
          postMessage: async (message, { transfer }) => {
            page.deliver({ origin: APP_ORIGIN, data: message, ports: transfer as MessagePort[] })
          },
          on: () => {},
          flushCookies: async () => {},
        },
        detach: () => {},
      }),
      source: async () => 'agent source',
      publish: () => {},
    })

    const bridge = host.openBridge()
    connectAgent(bridge, {
      isAwaitingConsent: host.isAwaitingConsent,
      onConsentWait: host.onConsentWait,
    })

    let settled = false
    const sessionPromise = engineAgent()!.create(CHALLENGE).finally(() => { settled = true })
    await flush()
    expect(consentCards).toBe(1)
    expect(host.isAwaitingConsent()).toBe(true)

    await advance(65_000)
    expect(settled).toBe(false)
    expect(host.isAwaitingConsent()).toBe(true)

    answerConsent(true)
    await advance(50)
    await expect(sessionPromise).resolves.toBe(1)
    expect(host.isAwaitingConsent()).toBe(false)
    host.stop()
  })

  it('rejects promptly with AGENT_UNAVAILABLE when consent is denied after more than 5 s', async () => {
    const { AGENT_UNAVAILABLE, createAgentHost } = await import('../../../src/engine/agent-host')
    const { connectAgent, engineAgent } = await import('../../../src/frame/agent')

    let answerConsent!: (allow: boolean) => void
    const host = createAgentHost({
      attach: async () => ({
        frame: {
          addScriptTag: async () => {
            const allowed = await new Promise<boolean>((resolve) => { answerConsent = resolve })
            if (!allowed) throw Object.assign(new Error('frame.addScriptTag: denied'), { name: 'LocatorDeniedError' })
          },
          postMessage: async () => {},
          on: () => {},
          flushCookies: async () => {},
        },
        detach: () => {},
      }),
      source: async () => 'agent source',
      publish: () => {},
    })

    connectAgent(host.openBridge(), {
      isAwaitingConsent: host.isAwaitingConsent,
      onConsentWait: host.onConsentWait,
    })

    const createPromise = engineAgent()!.create(CHALLENGE)
    const caught = createPromise.catch((error: unknown) => error)
    await flush()
    await advance(20_000)
    answerConsent(false)
    await flush()
    const error = await caught
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(AGENT_UNAVAILABLE)
    expect(host.isAwaitingConsent()).toBe(false)
    host.stop()
  })

  it('still enforces the 5 s timeout once consent is granted if the agent stalls afterwards', async () => {
    const { createAgentHost } = await import('../../../src/engine/agent-host')
    const { connectAgent, engineAgent } = await import('../../../src/frame/agent')

    let answerConsent!: (allow: boolean) => void
    const host = createAgentHost({
      attach: async () => ({
        frame: {
          addScriptTag: async () => {
            await new Promise<void>((resolve) => {
              answerConsent = () => resolve()
            })
            // Leave the page unresponsive after consent is granted.
          },
          postMessage: async () => {},
          on: () => {},
          flushCookies: async () => {},
        },
        detach: () => {},
      }),
      source: async () => 'agent source',
      publish: () => {},
    })

    connectAgent(host.openBridge(), {
      isAwaitingConsent: host.isAwaitingConsent,
      onConsentWait: host.onConsentWait,
    })

    let settled = false
    const createPromise = engineAgent()!.create(CHALLENGE).finally(() => { settled = true })
    const caught = createPromise.catch((error: unknown) => error)
    await flush()

    await advance(15_000)
    expect(settled).toBe(false)

    answerConsent(true)
    await advance(4_750)
    expect(settled).toBe(false)

    await advance(300)
    const error = await caught
    expect(settled).toBe(true)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('yt-client agent: create timed out after 5000 ms')
    host.stop()
  })

  it('pauses an already-armed timeout when attach finishes and addScriptTag enters consent wait', async () => {
    const { createAgentHost } = await import('../../../src/engine/agent-host')
    const { installAgent } = await import('../../../src/engine/botguard-agent')
    const { connectAgent, engineAgent } = await import('../../../src/frame/agent')

    let releaseAttach!: () => void
    let answerConsent!: (allow: boolean) => void
    const page = fakeAgentPage()

    const host = createAgentHost({
      attach: async () => {
        await new Promise<void>((resolve) => { releaseAttach = resolve })
        return {
          frame: {
            addScriptTag: async () => {
              const allowed = await new Promise<boolean>((resolve) => { answerConsent = resolve })
              if (!allowed) throw new Error('denied')
              installAgent({ scope: page.scope, appOrigin: APP_ORIGIN, runScript: page.runScript, fetch: page.fetch, readCookie: page.readCookie })
            },
            postMessage: async (message, { transfer }) => {
              page.deliver({ origin: APP_ORIGIN, data: message, ports: transfer as MessagePort[] })
            },
            on: () => {},
            flushCookies: async () => {},
          },
          detach: () => {},
        }
      },
      source: async () => 'agent source',
      publish: () => {},
    })

    connectAgent(host.openBridge(), {
      isAwaitingConsent: host.isAwaitingConsent,
      onConsentWait: host.onConsentWait,
    })

    let settled = false
    const createPromise = engineAgent()!.create(CHALLENGE).finally(() => { settled = true })
    await flush()
    expect(host.isAwaitingConsent()).toBe(false)

    // Burn 2 s during attach so the call timeout is armed and ticking down.
    await advance(2_000)
    expect(settled).toBe(false)

    // Attach completes and addScriptTag enters consent wait: the remaining budget must freeze across a 60 s card wait.
    releaseAttach()
    await flush()
    expect(host.isAwaitingConsent()).toBe(true)

    await advance(60_000)
    expect(settled).toBe(false)

    answerConsent(true)
    await advance(50)
    await expect(createPromise).resolves.toBe(1)
    host.stop()
  })

  it('does not queue a duplicate create call in waitForSession while awaiting consent', async () => {
    vi.stubGlobal('localStorage', {
      // signed in, where a session takes YouTube's first answer
      getItem: (key: string) => key === 'yt-client:signed-in' ? '1' : null,
      setItem: () => {},
      removeItem: () => {},
    })
    vi.stubGlobal('window', {})
    const egressMock = { egressFetch: vi.fn() }
    let createRequests = 0
    let awaitingConsent = true
    const consentListeners = new Set<(waiting: boolean) => void>()

    let resolveConsent!: () => void
    const blockingCreateChannel = new MessageChannel()
    blockingCreateChannel.port2.addEventListener('message', (event) => {
      const msg = event.data as { id?: number, method?: string }
      if (typeof msg.id !== 'number') return
      const id = msg.id
      if (msg.method === 'create') {
        createRequests += 1
        void new Promise<void>((resolve) => { resolveConsent = resolve }).then(() => {
          awaitingConsent = false
          for (const l of consentListeners) l(false)
          blockingCreateChannel.port2.postMessage({ id, result: 1 })
        })
      } else if (msg.method === 'snapshot') {
        blockingCreateChannel.port2.postMessage({ id, result: 'snap' })
      } else if (msg.method === 'minter') {
        blockingCreateChannel.port2.postMessage({ id, result: undefined })
      } else if (msg.method === 'mint') {
        blockingCreateChannel.port2.postMessage({ id, result: 'session-token' })
      }
    })
    blockingCreateChannel.port2.start()

    vi.doMock('../../../src/frame/egress', () => egressMock)
    vi.doMock('../../../src/frame/watch-page', () => ({
      takePageChallenge: async () => ({
        interpreterUrl: 'https://www.google.com/js/bg/test.js',
        program: 'prog',
        globalName: 'bg',
        config: {},
      }),
    }))
    egressMock.egressFetch.mockImplementation(async (url: string) => {
      if (url.includes('GenerateIT')) return new Response(JSON.stringify(['aXQ=', 3_600, null, 'fb']))
      return new Response('interpreter-js')
    })

    const { connectAgent } = await import('../../../src/frame/agent')
    const { hasLivePoTokenSession, mintPoToken } = await import('../../../src/frame/botguard')

    connectAgent(blockingCreateChannel.port1, {
      isAwaitingConsent: () => awaitingConsent,
      onConsentWait: (listener) => {
        consentListeners.add(listener)
        return () => consentListeners.delete(listener)
      },
    })

    const firstTokenPromise = mintPoToken('video-1')
    await flush()
    expect(createRequests).toBe(1)

    // 10 s SESSION_WAIT_MS expires: falls back to cold-start without starting a second duplicate create.
    await vi.advanceTimersByTimeAsync(10_000)
    await flush()
    const firstToken = await firstTokenPromise
    expect(firstToken).not.toBe('session-token')
    expect(createRequests).toBe(1)

    // Second call while still awaiting consent also falls back without spawning a duplicate session.
    const secondToken = await mintPoToken('video-2')
    expect(secondToken).not.toBe('session-token')
    expect(createRequests).toBe(1)

    // Once consent is granted, the original pending session finishes and mints real tokens.
    resolveConsent()
    for (let i = 0; i < 20 && !hasLivePoTokenSession(); i++) {
      await vi.advanceTimersByTimeAsync(10)
      await flush()
    }
    expect(hasLivePoTokenSession()).toBe(true)
    await expect(mintPoToken('video-3')).resolves.toBe('session-token')
    expect(createRequests).toBe(1)

    blockingCreateChannel.port1.close()
    blockingCreateChannel.port2.close()
  })
})
