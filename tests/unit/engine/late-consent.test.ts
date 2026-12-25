import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

// startEngine end to end: the real agent host on FTube's own jar, the real agent, the real session read, and a
// cloud frame whose addScriptTag waits on fkn.app's card as @fkn/lib 0.9.98's gate does (no deadline while the card
// is up, a LocatorDeniedError on Not now).

const consent = vi.hoisted(() => ({
  answer: undefined as ((allowed: boolean) => void) | undefined,
  cards: 0,
}))
const SESSION = 'PREF=tz=Asia.Tokyo; SAPISID=made-up/1; __Secure-3PAPISID=made-up/2'

const attachFrame = vi.hoisted(() => vi.fn())

vi.mock('../../../src/engine/platform', () => ({
  startPlatform: async () => ({
    extFetch: async () => null,
    openEgressPort: () => new MessageChannel().port2,
    promptInstall: async () => false,
    browserSession: {},
    abortEgress: () => {},
  }),
  waitForBroker: async () => ({ attachFrame }),
  hasActiveVideoPlayback: () => false,
  abortPlatformEgress: () => {},
}))
vi.mock('../../../src/engine/agent-source', () => ({ agentSource: () => 'the agent bundle' }))
vi.mock('../../../src/frame/index', () => ({ createDirectFrameApi: () => ({}), closeEngineSessions: () => {} }))
vi.mock('../../../src/frame/innertube', () => ({ initInnertube: () => {}, resetInnertubeState: () => {} }))
vi.mock('../../../src/frame/watch-page', () => ({ resetWatchPageState: () => {} }))
vi.mock('../../../src/frame/ask-frame', () => ({ openAskFrame: async () => {} }))
vi.mock('../../../src/frame/botguard', () => ({ resetPoTokenSession: async () => {} }))

// MessagePort deliveries are macrotasks the fake timers do not move
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve))
}
const advance = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) {
    await vi.advanceTimersByTimeAsync(Math.min(250, left))
    await flush()
  }
}

// the 30 s read starts at the 'session' stage, and the engine's chunk before it loads in real time
const sessionStage = async () => {
  await import('../../../__yt_engine__/local')
  for (let i = 0; i < 100 && document.documentElement.dataset.stage !== 'session'; i++) await flush()
  expect(document.documentElement.dataset.stage).toBe('session')
}

const install = async () => {
  const { installAgent } = await import('../../../src/engine/botguard-agent')
  const { fakeAgentPage } = await import('./agent-fakes')
  attachFrame.mockImplementation(async ({ cookies }: { cookies: string }) => {
    const page = fakeAgentPage()
    if (cookies === 'synced') page.page.cookie = SESSION
    return {
      addScriptTag: async () => {
        if (cookies === 'synced') {
          consent.cards++
          const allowed = await new Promise<boolean>((resolve) => { consent.answer = resolve })
          if (!allowed) throw Object.assign(new Error('frame.addScriptTag: the user did not grant evaluation here'), { name: 'LocatorDeniedError' })
        }
        installAgent({ scope: page.scope, appOrigin: 'https://youtube.fkn.app', runScript: page.runScript, fetch: page.fetch, readCookie: page.readCookie })
      },
      postMessage: async (message: unknown, { transfer }: { transfer: Transferable[] }) => {
        page.deliver({ origin: 'https://youtube.fkn.app', data: message, ports: transfer as MessagePort[] })
      },
      on: () => {},
    }
  })
  const stored: Record<string, string> = { 'yt-client:signed-in': '1' }
  const reload = vi.fn()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => { stored[key] = value },
    removeItem: (key: string) => { delete stored[key] },
  })
  vi.stubGlobal('location', { origin: 'https://youtube.fkn.app', hostname: 'youtube.fkn.app', reload })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
  vi.stubGlobal('document', {
    createElement: () => ({ setAttribute: () => {}, style: {}, remove: () => {} }),
    body: { appendChild: () => {} },
    documentElement: { dataset: {} as Record<string, string> },
    visibilityState: 'visible',
    hasFocus: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  const { startEngine } = await import('../../../src/engine/client')
  return { stored, reload, startEngine }
}

describe("a sign-in whose FKN page waits on fkn.app's card", () => {
  beforeEach(() => {
    vi.resetModules()
    attachFrame.mockReset()
    consent.answer = undefined
    consent.cards = 0
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    const { resetEngine } = await import('../../../src/engine/client')
    const { stopAgentHost } = await import('../../../src/engine/agent-host')
    resetEngine()
    stopAgentHost()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('ends signed in when the card is answered after the 30 s read', async () => {
    const { stored, reload, startEngine } = await install()
    startEngine().catch(() => {})
    await sessionStage()
    await advance(31_000)
    expect(consent.cards).toBe(1)
    // the read ran out: the engine runs signed out and the flag stays
    expect(document.documentElement.dataset.ytSignedIn).toBe('false')
    expect(stored['yt-client:signed-in']).toBe('1')
    expect(reload).not.toHaveBeenCalled()

    consent.answer!(true)
    await advance(1_000)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does not reload after Not now', async () => {
    const { reload, startEngine } = await install()
    startEngine().catch(() => {})
    await sessionStage()
    await advance(31_000)
    consent.answer!(false)
    await advance(5_000)
    expect(reload).not.toHaveBeenCalled()
  })
})
