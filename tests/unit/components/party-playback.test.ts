import { beforeEach, expect, it, vi } from 'vite-plus/test'

const page = vi.hoisted(() => ({ hidden: false }))
const party = vi.hoisted(() => ({
  invite: vi.fn(),
  follow: { player: vi.fn(), set: vi.fn() },
}))
const showToast = vi.hoisted(() => vi.fn())
vi.mock('../../../src/party', () => ({ party }))
vi.mock('../../../src/components/ui/toast', () => ({ showToast }))
vi.mock('../../../src/player/session', () => ({ playerHost: () => ({ ownerDocument: page }) }))

import { tellGuest } from '../../../src/components/party-playback'

let parties = 0
/** Somebody presses play or pause while the host's player is so, in a party of its own unless told otherwise. */
const press = (plays: boolean, host: { paused: boolean } | undefined, invite = `party ${++parties}`) => {
  party.invite.mockReturnValue(invite)
  party.follow.player.mockImplementation(videoId => videoId === 'one' ? host : undefined)
  tellGuest('one', plays)
  return showToast.mock.calls.length
}

beforeEach(() => {
  vi.clearAllMocks()
  page.hidden = false
})

it.each([
  ['pauses while the host plays', false, { paused: false }, 1],
  ['plays while the host is paused', true, { paused: true }, 1],
  // as when the browser would not start it by itself, or a preview has its sound
  ['plays with the host', true, { paused: false }, 0],
  ['pauses with the host', false, { paused: true }, 0],
  ['has nobody to follow', false, undefined, 0],
])('says that the host plays and pauses to a guest who %s: %s', (_name, plays, host, times) => {
  expect(press(plays, host)).toBe(times)
})

it('says it once in each party, and where somebody reads it', () => {
  page.hidden = true
  expect(press(false, { paused: false }, 'first')).toBe(0)
  page.hidden = false
  expect(press(false, { paused: false }, 'first')).toBe(1)
  expect(press(true, { paused: true }, 'first')).toBe(1)
  expect(press(false, { paused: false }, 'second')).toBe(2)
  expect(party.follow.set).not.toHaveBeenCalled()
})

it('stops following the party it was said in, and no other one', () => {
  press(false, { paused: false }, 'third')
  const [message, action] = showToast.mock.calls[0]!
  expect([message, action.label]).toEqual(['The host controls playback', 'Stop following'])
  party.invite.mockReturnValue('fourth')
  action.onAction()
  expect(party.follow.set).not.toHaveBeenCalled()
  party.invite.mockReturnValue('third')
  action.onAction()
  expect(party.follow.set).toHaveBeenCalledExactlyOnceWith(false)
})
