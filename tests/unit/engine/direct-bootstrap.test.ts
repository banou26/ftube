import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { FrameApi } from '../../../src/frame/protocol'

const startedArgs: Array<{ direct: boolean, close: () => void }> = []
const startLocalEngine = vi.fn(async ({ direct }: { direct: boolean }) => {
  const close = vi.fn()
  startedArgs.push({ direct, close })
  return { api: {} as FrameApi, signedIn: false, close }
})

vi.mock('../../../src/engine/platform', () => ({
  startPlatform: async () => ({
    extFetch: async () => null,
    openEgressPort: () => new MessageChannel().port2,
    openExtFetchPort: () => new MessageChannel().port2,
  }),
  abortPlatformEgress: () => {},
}))

vi.mock('../../../src/engine/agent-host', () => ({
  startAgentHost: () => ({ openBridge: () => new MessageChannel().port2, signedIn: false }),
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
  })

  afterEach(() => {
    vi.unstubAllGlobals()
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
})
