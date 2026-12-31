import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

const player = vi.hoisted(() => ({ active: false, hasPicture: true, supported: true }))
vi.mock('../../../src/player/pip', () => ({
  canRequestNativePip: () => player.supported,
}))
vi.mock('../../../src/player/session', () => ({
  isNativePipActive: () => player.active,
  hasActivePipPicture: () => player.hasPicture,
  requestNativePip: () => { player.active = true },
  exitNativePip: () => { player.active = false },
}))

const page = Object.assign(new EventTarget(), { hidden: false })
let ask: (() => void) | null = null
const setActionHandler = vi.fn((_action: string, handler: typeof ask) => { ask = handler })
const see = (hidden: boolean) => {
  page.hidden = hidden
  page.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.resetModules()
  player.active = false
  player.hasPicture = true
  player.supported = true
  vi.stubGlobal('document', page)
  vi.stubGlobal('navigator', { mediaSession: { setActionHandler } })
})
afterEach(() => { vi.unstubAllGlobals() })

it('opens native picture in picture for a tab that was left and closes that one again, not one asked for with the tab in view', async () => {
  const { startPipOnLeave } = await import('../../../src/player/pip-on-leave')
  const stop = startPipOnLeave()
  see(true)
  ask?.()
  expect(player.active).toBe(true)
  see(false)
  expect(player.active).toBe(false)

  // the next one is opened by hand
  player.active = true
  see(true)
  expect(player.active).toBe(true)
  see(false)
  player.active = false

  ask?.()
  see(true)
  // asked again while picture in picture is already open
  ask?.()
  see(false)
  expect(player.active).toBe(true)

  // turned off in another tab meanwhile
  player.active = false
  see(true)
  ask?.()
  stop?.()
  expect(ask).toBeNull()
  see(false)
  expect(player.active).toBe(true)
})

it('stays closed while the sound plays alone', async () => {
  const { startPipOnLeave } = await import('../../../src/player/pip-on-leave')
  player.hasPicture = false
  startPipOnLeave()
  see(true)
  ask?.()
  expect(player.active).toBe(false)
})

it('is offered only where the browser supports native PiP and accepts enterpictureinpicture', async () => {
  const { asksForPip } = await import('../../../src/player/pip-on-leave')
  expect(asksForPip()).toBe(true)

  vi.resetModules()
  player.supported = false
  const unsupported = await import('../../../src/player/pip-on-leave')
  expect(unsupported.asksForPip()).toBe(false)
  expect(unsupported.startPipOnLeave()).toBeUndefined()

  vi.resetModules()
  player.supported = true
  // Firefox refuses the enterpictureinpicture media session action
  setActionHandler.mockImplementationOnce(() => { throw new TypeError('not a valid value') })
  const firefox = await import('../../../src/player/pip-on-leave')
  expect(firefox.asksForPip()).toBe(false)
  expect(firefox.startPipOnLeave()).toBeUndefined()
})
