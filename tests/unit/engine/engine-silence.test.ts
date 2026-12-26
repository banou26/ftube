import { expose } from 'osra'
import { afterEach, expect, it, vi } from 'vite-plus/test'

import { fknIsSilent } from '../../../src/engine/line'
import { EGRESS_KEY } from '../../../src/engine/protocol'
import { egressFetch } from '../../../src/frame/egress'

vi.mock('../../../src/frame/index', () => ({ createDirectFrameApi: () => ({}), closeEngineSessions: () => {} }))
vi.mock('../../../src/frame/innertube', () => ({ initInnertube: () => {}, resetInnertubeState: () => {} }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('knows from what it asks FKN\'s servers for whether they are silent', async () => {
  vi.stubGlobal('location', { origin: 'https://ftube.fkn.app', hostname: 'ftube.fkn.app' })
  const { promise: answer, resolve: answers } = Promise.withResolvers<object>()
  const libcurlFetch = vi.fn(() => answer)
  const { port1, port2 } = new MessageChannel()
  void expose({ libcurlFetch, cancelLibcurlFetch: () => {} }, { key: EGRESS_KEY, transport: { receive: port1, emit: port1 } })
  port1.start()
  const { startLocalEngine } = await import('../../../__yt_engine__/local')
  const { close } = await startLocalEngine({
    platform: { openEgressPort: () => port2, extFetch: async () => null } as unknown as Parameters<typeof startLocalEngine>[0]['platform'],
    agentHost: { openBridge: () => new MessageChannel().port2, signedIn: false, onInstalled: () => () => {}, isInstalled: () => false },
    direct: false,
  })

  vi.useFakeTimers({ toFake: ['Date'] })
  const piece = egressFetch('https://rr1.googlevideo.com/videoplayback', { method: 'POST', headers: {}, body: null, redirect: 'follow' })
  await vi.waitFor(() => expect(libcurlFetch).toHaveBeenCalled())
  vi.setSystemTime(Date.now() + 10_001)
  expect(fknIsSilent()).toBe(true)

  answers({ status: 200, statusText: '', headers: [], body: null })
  expect((await piece).status).toBe(200)
  expect(fknIsSilent()).toBe(false)
  close()
})
