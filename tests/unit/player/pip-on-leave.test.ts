import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

const player = vi.hoisted(() => ({ inDocumentPip: false }))
vi.mock('../../../src/player/session', () => ({
  getPlayerSession: () => player,
  requestDocumentPip: () => { player.inDocumentPip = true },
  exitDocumentPip: () => { player.inDocumentPip = false },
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
  player.inDocumentPip = false
  vi.stubGlobal('document', page)
  vi.stubGlobal('window', { documentPictureInPicture: { requestWindow: () => {} } })
  vi.stubGlobal('navigator', { mediaSession: { setActionHandler } })
})
afterEach(() => { vi.unstubAllGlobals() })

it('opens the small window for a tab that was left and closes that one again, not one asked for with the tab in view', async () => {
  const { startPipOnLeave } = await import('../../../src/player/pip-on-leave')
  const stop = startPipOnLeave()
  see(true)
  ask?.()
  expect(player.inDocumentPip).toBe(true)
  see(false)
  expect(player.inDocumentPip).toBe(false)

  // the next one is opened by hand
  player.inDocumentPip = true
  see(true)
  expect(player.inDocumentPip).toBe(true)
  see(false)
  player.inDocumentPip = false

  ask?.()
  see(true)
  // asked again while the window is there already
  ask?.()
  see(false)
  expect(player.inDocumentPip).toBe(true)

  // turned off in another tab meanwhile
  player.inDocumentPip = false
  see(true)
  ask?.()
  stop?.()
  expect(ask).toBeNull()
  see(false)
  expect(player.inDocumentPip).toBe(true)
})

it('stays closed while the tab plays the sound alone', async () => {
  const { updateTabPlayback } = await import('../../../src/player/tab-playback')
  const { startPipOnLeave } = await import('../../../src/player/pip-on-leave')
  updateTabPlayback({ quality: 'sound' })
  startPipOnLeave()
  see(true)
  ask?.()
  expect(player.inDocumentPip).toBe(false)
})

it('is offered only where the browser asks a page for its small window', async () => {
  const { asksForPip } = await import('../../../src/player/pip-on-leave')
  expect(asksForPip()).toBe(true)

  vi.resetModules()
  // Firefox has the window, and refuses the action
  setActionHandler.mockImplementationOnce(() => { throw new TypeError('not a valid value') })
  const firefox = await import('../../../src/player/pip-on-leave')
  expect(firefox.asksForPip()).toBe(false)
  expect(firefox.startPipOnLeave()).toBeUndefined()
})
