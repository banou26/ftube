import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { FrameApi } from '../../../src/frame/protocol'

import { SIGNED_IN_KEY } from '../../../src/engine/signed-in'

const startedArgs: Array<{ direct: boolean, close: () => void }> = []
const startLocalEngine = vi.fn(async ({ direct }: { direct: boolean }) => {
  const close = vi.fn()
  startedArgs.push({ direct, close })
  return { api: {} as FrameApi, signedIn: false, close }
})

const fkn = vi.hoisted(() => ({ open: vi.fn(async () => ({})), start: vi.fn(async () => ({})) }))
vi.mock('../../../src/engine/platform', () => ({
  openPlatform: fkn.open,
  startPlatform: fkn.start,
  abortPlatformEgress: () => {},
}))

const startAgentHost = vi.fn(() => ({ openBridge: () => new MessageChannel().port2, signedIn: false }))

vi.mock('../../../src/engine/agent-host', () => ({
  startAgentHost,
}))

vi.mock('../../../__yt_engine__/local', () => ({
  startLocalEngine,
}))

const installDom = (flags: Record<string, string>) => {
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  vi.stubGlobal('window', {
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.stubGlobal('localStorage', { getItem: (key: string) => flags[key] ?? null })
}

describe('the engine bootstrap and the direct lane', () => {
  beforeEach(() => {
    vi.resetModules()
    startedArgs.length = 0
    startLocalEngine.mockClear()
    startAgentHost.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('leaves the page of YouTube\'s check until it is asked for, where the start was slow', async () => {
    installDom({})
    const { noteStart } = await import('../../../src/engine/slow-start')
    const { startEngine } = await import('../../../src/engine/client')
    noteStart(3_400)
    await startEngine()
    await startEngine({ warmAgent: true })
    expect(startAgentHost.mock.calls).toEqual([[{ lazy: true }], [{ lazy: true }]])
    noteStart(600)
    await startEngine({ warmAgent: true })
    expect(startAgentHost).toHaveBeenLastCalledWith({ lazy: false })
  })

  it("starts without waiting for FKN's page, unless the person is signed in to YouTube", async () => {
    const { promise: page, resolve: load } = Promise.withResolvers<object>()
    fkn.start.mockReturnValue(page)
    installDom({})
    const { startEngine } = await import('../../../src/engine/client')
    await startEngine()
    expect(startedArgs).toHaveLength(1)

    vi.resetModules()
    installDom({ [SIGNED_IN_KEY]: '1' })
    const { startEngine: startSignedIn } = await import('../../../src/engine/client')
    const started = startSignedIn()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(startedArgs).toHaveLength(1)
    load({})
    await started
    expect(startedArgs).toHaveLength(2)
  })

  it('tells the local engine to send nothing direct when the step is turned off', async () => {
    installDom({ 'yt-client:step:direct': '0' })
    const { startEngine, resetEngine } = await import('../../../src/engine/client')
    await startEngine()
    expect(startedArgs).toHaveLength(1)
    expect(startedArgs[0]!.direct).toBe(false)
    resetEngine()
    expect(startedArgs[0]!.close).toHaveBeenCalledTimes(1)
  })

  it('lets the local engine send direct by default', async () => {
    installDom({})
    const { startEngine, resetEngine } = await import('../../../src/engine/client')
    await startEngine()
    expect(startedArgs).toHaveLength(1)
    expect(startedArgs[0]!.direct).toBe(true)
    resetEngine()
    expect(startedArgs[0]!.close).toHaveBeenCalledTimes(1)
  })

  it('keeps deferred agent lazy across bare startEngine() calls until warmAgent is requested', async () => {
    installDom({})
    const { startEngine, resetEngine } = await import('../../../src/engine/client')
    await startEngine({ deferAgent: true })
    expect(startAgentHost).toHaveBeenCalledTimes(1)
    expect(startAgentHost).toHaveBeenLastCalledWith({ lazy: true })

    await startEngine()
    expect(startAgentHost).toHaveBeenCalledTimes(1)

    await startEngine({ warmAgent: true })
    expect(startAgentHost).toHaveBeenCalledTimes(2)
    expect(startAgentHost).toHaveBeenLastCalledWith({ lazy: false })
    resetEngine()
  })
})
