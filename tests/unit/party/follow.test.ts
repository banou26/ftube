import { createParty } from '@banou/watch-together'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { followFeature } from '../../../src/party/follow'
import { fakeRoom } from './fake-room'

const WATCH = '/watch?v=abc'

/** One tab in the party: it goes where it is told, and can look around on its own. */
const tab = (room: ReturnType<typeof fakeRoom>, id: string) => {
  const party = createParty({ rooms: room.rooms(id), storage: null, onOwnerLeave: 'end' })
  const follow = party.use(followFeature).api
  const went: string[] = []
  const heard: { at: number | undefined, exact: boolean }[] = []
  follow.onPage((path) => {
    went.push(path)
    follow.setPage(path)
  })
  follow.onPlayer(exact => heard.push({ at: follow.player('abc')?.time, exact }))
  return { party, follow, went, heard }
}

const pass = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms)

describe('following whoever leads', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
  afterEach(() => { vi.useRealTimers() })

  const pair = async (page = '/') => {
    const room = fakeRoom()
    const [host, guest] = [tab(room, 'host'), tab(room, 'guest')]
    host.follow.setPage(page)
    await host.party.create()
    await guest.party.join(room.invite)
    await pass()
    return { room, host, guest }
  }

  it('lands a new member where the host is, in its video too', async () => {
    const room = fakeRoom()
    const [host, guest] = [tab(room, 'host'), tab(room, 'guest')]
    await host.party.create()
    host.follow.setPage(WATCH)
    host.follow.setPlayer({ paused: false, time: 10, rate: 1, at: Date.now() })
    await pass(5_000)
    await guest.party.join(room.invite)
    await pass()
    expect(guest.went).toEqual([WATCH])
    expect(guest.follow.videoId()).toBe('abc')
    // it plays on while nobody says anything
    expect(guest.follow.player('abc')!.time).toBeCloseTo(16, 0)
    expect(guest.follow.player('other')).toBeUndefined()
  })

  it('leaves somebody alone who looked around, until the host goes on', async () => {
    const { room, host, guest } = await pair('/results?search_query=cats')
    guest.follow.setPage('/settings')
    host.follow.setPage('/results?search_query=cats')
    // an old host says it every ten seconds
    room.say('host', JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: { t: 'state', path: '/results?search_query=cats' } }))
    await pass(60_000)
    expect(guest.went).toEqual(['/results?search_query=cats'])
    host.follow.setPage(WATCH)
    await pass()
    expect(guest.went).toEqual(['/results?search_query=cats', WATCH])
  })

  it('goes nowhere while following is off, and to the host’s page and place when it is turned on', async () => {
    const { host, guest } = await pair()
    guest.follow.set(false)
    host.follow.setPage(WATCH)
    host.follow.setPlayer({ paused: true, time: 42, rate: 1, at: Date.now() })
    await pass()
    expect(guest.went).toEqual(['/'])
    expect(guest.heard).toEqual([])
    guest.follow.set(true)
    expect(guest.went).toEqual(['/', WATCH])
    expect(guest.heard).toEqual([{ at: 42, exact: true }])
    // Catch up is the same call
    guest.follow.setPage('/settings')
    guest.follow.set(true)
    expect(guest.went).toEqual(['/', WATCH, WATCH])
  })

  it('hears the leader only, and no page that is none', async () => {
    const { room, host, guest } = await pair()
    const say = (from: string, d: unknown) => room.say(from, JSON.stringify({ wt: 1, t: 'f', f: 'follow', d }))
    guest.follow.setPage('/settings')
    say('guest', { t: 'nav', path: '/shorts' })
    say('host', { t: 'nav', path: '//evil.example' })
    say('host', { t: 'nav', path: '/party' })
    say('host', { t: 'state', path: '/shorts', s: { paused: false, time: -1, rate: 1, at: 0 } })
    say('host', { t: 'playback', s: 'soon' })
    await pass()
    expect([host.went, guest.went]).toEqual([[], ['/']])
  })

  it('follows a new leader, and everybody goes back once the host takes the lead again', async () => {
    const { host, guest } = await pair()
    guest.follow.setPage('/shorts')
    await host.party.transferLeader('guest')
    await pass()
    expect(host.went).toEqual(['/shorts'])
    guest.follow.setPage(WATCH)
    guest.follow.setPlayer({ paused: true, time: 7, rate: 1, at: Date.now() })
    await pass()
    expect(host.went).toEqual(['/shorts', WATCH])
    expect(host.follow.player('abc')).toMatchObject({ paused: true, time: 7 })
    host.follow.setPage('/history')
    await host.party.reclaimLeader()
    await pass()
    expect(guest.went.at(-1)).toBe('/history')
  })

  it('answers everybody who asks at once with one message, and starts over after the party', async () => {
    const { room, host, guest } = await pair()
    const before = room.sent.length
    const third = tab(room, 'third')
    const fourth = tab(room, 'fourth')
    await Promise.all([third.party.join(room.invite), fourth.party.join(room.invite)])
    await pass()
    expect([third.went, fourth.went]).toEqual([['/'], ['/']])
    expect(room.sent.slice(before).filter(({ text }) => text.includes('"state"'))).toHaveLength(1)
    guest.follow.set(false)
    await host.party.leave()
    await pass()
    expect(guest.party.getState()).toMatchObject({ status: 'ended', reason: 'owner-left' })
    expect([guest.follow.following(), guest.follow.videoId()]).toEqual([true, undefined])
  })
})
