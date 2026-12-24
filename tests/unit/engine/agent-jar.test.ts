import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { AGENT_PAGE_URL } from '../../../src/engine/agent-protocol'
import { AUTH_SOURCE_KEY, SIGNED_IN_KEY } from '../../../src/engine/signed-in'

const flushCookies = vi.fn(async (_options: unknown) => {})
const attachFrame = vi.fn(async (_options: Record<string, unknown>) => ({
  addScriptTag: async () => {},
  postMessage: async () => {},
  on: () => {},
  // a mock handles its own refusals, so one that FTube leaves unhandled only shows through a function of our own
  flushCookies: async (options: unknown) => flushCookies(options),
}))

vi.mock('@fkn/lib', () => ({ attachFrame }))
vi.mock('../../../src/engine/platform', () => ({
  startPlatform: async () => ({}),
  waitForBroker: async () => ({ attachFrame }),
}))
vi.mock('../../../src/engine/agent-source', () => ({ agentSource: () => 'the agent bundle' }))

const install = (stored: Record<string, string>) => {
  const removed: unknown[] = []
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored[key] ?? null })
  vi.stubGlobal('location', { origin: 'https://youtube.fkn.app' })
  vi.stubGlobal('document', {
    createElement: () => {
      const element = { setAttribute: () => {}, style: {}, remove: () => { removed.push(element) } }
      return element
    },
    body: { appendChild: () => {} },
    documentElement: { dataset: {} },
  })
  return { removed }
}

const attached = () => vi.waitFor(() => expect(attachFrame).toHaveBeenCalled())

describe("the FKN page's jar", () => {
  beforeEach(() => {
    vi.resetModules()
    attachFrame.mockClear()
    flushCookies.mockClear()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(async () => {
    const { stopAgentHost } = await import('../../../src/engine/agent-host')
    stopAgentHost()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('is ephemeral without yt-client:signed-in, so a signed-out visitor never attaches on a jar that is kept', async () => {
    install({})
    const { startAgentHost } = await import('../../../src/engine/agent-host')
    expect(startAgentHost().signedIn).toBe(false)
    await attached()
    expect(attachFrame.mock.calls.map(([options]) => options.cookies)).toEqual(['ephemeral'])
    expect(attachFrame.mock.calls[0]![0]).toMatchObject({ blank: { url: AGENT_PAGE_URL } })
  })

  it("is FTube's own with yt-client:signed-in, where the session is, and a word that it works goes to FKN from there", async () => {
    install({ [SIGNED_IN_KEY]: '1' })
    const { keepSignIn, startAgentHost } = await import('../../../src/engine/agent-host')
    expect(keepSignIn()).toBe(false)
    expect(startAgentHost().signedIn).toBe(true)
    await attached()
    expect(attachFrame.mock.calls.map(([options]) => options.cookies)).toEqual(['synced'])
    await vi.waitFor(() => {
      expect(keepSignIn()).toBe(true)
      expect(flushCookies).toHaveBeenCalledWith({ signedIn: true })
    })
    // FKN not answering is no failure of FTube's
    flushCookies.mockRejectedValueOnce(new Error('frame.flushCookies: the render proxy did not answer within 10000ms'))
    expect(keepSignIn()).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 10))
  })

  it('stays ephemeral and lazy under browser-session sign-in', async () => {
    install({ [SIGNED_IN_KEY]: '1', [AUTH_SOURCE_KEY]: 'browser' })
    const { keepSignIn, startAgentHost, warmAgentHost } = await import('../../../src/engine/agent-host')
    expect(startAgentHost({ lazy: true }).signedIn).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(attachFrame).not.toHaveBeenCalled()
    warmAgentHost()
    await attached()
    expect(attachFrame.mock.calls.map(([options]) => options.cookies)).toEqual(['ephemeral'])
    await new Promise((resolve) => setTimeout(resolve, 10))
    // that session is the browser's own, and FKN keeps none of it
    expect(keepSignIn()).toBe(false)
    expect(flushCookies).not.toHaveBeenCalled()
  })

  it('a stopped host detaches its page, and the next start attaches a new one', async () => {
    const { removed } = install({ [SIGNED_IN_KEY]: '1' })
    const { startAgentHost, stopAgentHost } = await import('../../../src/engine/agent-host')
    const first = startAgentHost()
    await attached()
    await new Promise((resolve) => setTimeout(resolve, 10))
    stopAgentHost()
    expect(removed).toHaveLength(1)
    expect(startAgentHost()).not.toBe(first)
    await vi.waitFor(() => expect(attachFrame).toHaveBeenCalledTimes(2))
  })

  it('passes onClose to attachFrame, reattaches in a fresh iframe on broker reload, and ignores onClose after stop', async () => {
    const { removed } = install({ [SIGNED_IN_KEY]: '1' })
    const { startAgentHost, stopAgentHost } = await import('../../../src/engine/agent-host')
    startAgentHost()
    await attached()
    await new Promise((resolve) => setTimeout(resolve, 10))

    const firstOptions = attachFrame.mock.calls[0]![0]
    expect(typeof firstOptions.onClose).toBe('function')
    ;(firstOptions.onClose as () => void)()

    await vi.waitFor(() => expect(attachFrame).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(removed).toHaveLength(1)

    const secondOptions = attachFrame.mock.calls[1]![0]
    expect(secondOptions.iframe).not.toBe(firstOptions.iframe)
    expect(typeof secondOptions.onClose).toBe('function')

    stopAgentHost()
    ;(secondOptions.onClose as () => void)()
    ;(firstOptions.onClose as () => void)()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(attachFrame).toHaveBeenCalledTimes(2)
  })
})
