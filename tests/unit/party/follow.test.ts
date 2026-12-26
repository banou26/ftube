import { createParty } from '@banou/watch-together'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { followFeature } from '../../../src/party/follow'
import { fakeLine, fakeRoom } from './fake-room'

const WATCH = '/watch?v=abc'
const FIRST = '/watch?v=first'
const SHORT = '/shorts/one'

/** One tab in the party: it goes where it is told, and can look around on its own. */
const tab = (room: ReturnType<typeof fakeRoom>, id: string, rooms = room.rooms(id)) => {
  const party = createParty({ rooms, storage: null })
  const follow = party.use(followFeature).api
  const went: string[] = []
  const heard: { at: number | undefined, exact: boolean }[] = []
  follow.onPage((path) => {
    went.push(path)
    // the app's page is without the place in its video, see normalizePartyPath
    follow.setPage(path.replace(/&t=\d+$/, ''))
  })
  follow.onPlayer(exact => heard.push({ at: follow.player('abc')?.time, exact }))
  return { party, follow, went, heard }
}

const pass = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms)

describe('following whoever leads', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const pair = async (page = FIRST) => {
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
    host.follow.setPlayer('abc', { paused: false, time: 10, rate: 1, at: Date.now() })
    await pass(5_000)
    await guest.party.join(room.invite)
    await pass()
    expect(guest.went).toEqual([WATCH])
    // it plays on while nobody says anything
    expect(guest.follow.player('abc')!.time).toBeCloseTo(16, 0)
    expect(guest.follow.player('other')).toBeUndefined()
  })

  it('takes nobody to a page from before a party that starts on the party page', async () => {
    const room = fakeRoom()
    const [host, guest] = [tab(room, 'host'), tab(room, 'guest')]
    const comes = async () => {
      guest.went.length = 0
      await guest.party.join(room.invite)
      await pass(30_000)
      return guest.went
    }
    host.follow.setPage(WATCH)
    host.follow.setPage(undefined)
    await host.party.create()
    expect(await comes()).toEqual([])
    host.follow.setPage('/watch?v=next')
    host.follow.setPage(undefined)
    await pass()
    expect(guest.went).toEqual(['/watch?v=next'])
    await guest.party.leave()
    // in the party, the last place counts while the host looks at the party page
    expect(await comes()).toEqual(['/watch?v=next'])
    // and the host starts the next one there
    await host.party.leave()
    await host.party.create()
    expect(await comes()).toEqual([])
  })

  it('knows whether the host is somewhere to go', async () => {
    const room = fakeRoom()
    const [host, guest] = [tab(room, 'host'), tab(room, 'guest')]
    await host.party.create()
    await guest.party.join(room.invite)
    await pass(30_000)
    expect(guest.follow.page()).toBeUndefined()
    host.follow.setPage(WATCH)
    await pass()
    expect(guest.follow.page()).toBe(WATCH)
    // the party page is nowhere, and the others stay
    host.follow.setPage(undefined)
    await pass()
    expect(guest.follow.page()).toBe(WATCH)
    await host.party.leave()
    await pass()
    expect(guest.follow.page()).toBeUndefined()
  })

  it('leaves the others with their video while the host looks for the next one, and whoever comes then lands there too (APP-2418)', async () => {
    const { room, host, guest } = await pair(WATCH)
    host.follow.setPlayer('abc', { paused: false, time: 10, rate: 1, at: Date.now() })
    for (const page of ['/', '/results?search_query=a+present', '/channel/UC1', '/playlist?list=PL1', '/feed/history', '/settings', '/shorts']) {
      host.follow.setPage(page)
      await pass(10_000)
    }
    expect(guest.went).toEqual([WATCH])
    expect(guest.follow.player('abc')!.time).toBeCloseTo(80, 0)
    const late = tab(room, 'late')
    await late.party.join(room.invite)
    await pass()
    expect(late.went).toEqual([WATCH])
    expect(late.follow.player('abc')!.time).toBeCloseTo(81, 0)
    // nobody can read what the host looks for
    expect(room.sent.filter(({ text }) => /present|history|settings/.test(text))).toEqual([])

    // nor does a host from before go anywhere with them, which tells every page, and again every ten seconds
    for (const t of ['nav', 'state', 'state', 'state']) {
      room.say('host', JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: { t, path: '/settings' } }))
      await pass(1_000)
    }
    expect([guest.went, late.went]).toEqual([[WATCH], [WATCH]])
    host.follow.setPage(SHORT)
    await pass()
    expect([guest.went, late.went]).toEqual([[WATCH, SHORT], [WATCH, SHORT]])
  })

  it('leaves somebody alone who looked around, until the host goes on', async () => {
    const { room, host, guest } = await pair()
    guest.follow.setPage('/settings')
    host.follow.setPage(FIRST)
    // an old host says it every ten seconds
    room.say('host', JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: { t: 'state', path: FIRST } }))
    await pass(60_000)
    expect(guest.went).toEqual([FIRST])
    host.follow.setPage(WATCH)
    await pass()
    expect(guest.went).toEqual([FIRST, WATCH])
  })

  it('goes nowhere while following is off, and to the host’s page and place when it is turned on', async () => {
    const { host, guest } = await pair()
    guest.follow.set(false)
    host.follow.setPage(WATCH)
    host.follow.setPlayer('abc', { paused: true, time: 42, rate: 1, at: Date.now() })
    await pass()
    expect(guest.went).toEqual([FIRST])
    expect(guest.heard.filter(({ at }) => at !== undefined)).toEqual([])
    guest.follow.set(true)
    expect(guest.went).toEqual([FIRST, WATCH])
    expect(guest.heard.at(-1)).toEqual({ at: 42, exact: true })
    // Catch up is the same call
    guest.follow.setPage('/settings')
    guest.follow.set(true)
    expect(guest.went).toEqual([FIRST, WATCH, WATCH])
  })

  it('lets a guest go once the host tells its player no more, as from /party', async () => {
    const { room, host, guest } = await pair(WATCH)
    host.follow.setPlayer('abc', { paused: false, time: 10, rate: 1, at: Date.now() })
    await pass()
    expect(guest.follow.player('abc')).toBeDefined()
    host.follow.setPlayer('abc')
    await pass()
    expect(guest.follow.player('abc')).toBeUndefined()
    // nor does its next repeat take the guest back
    await pass(11_000)
    expect(guest.follow.player('abc')).toBeUndefined()
    // an old host says so with its next repeat
    host.follow.setPlayer('abc', { paused: false, time: 10, rate: 1, at: Date.now() })
    await pass()
    expect(guest.follow.player('abc')).toBeDefined()
    room.say('host', JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: { t: 'state', path: WATCH } }))
    await pass()
    expect(guest.follow.player('abc')).toBeUndefined()
  })

  it('lets the guests go once the host opens /party anew, which has no page to tell', async () => {
    const { room, host, guest } = await pair(WATCH)
    host.follow.setPlayer('abc', { paused: false, time: 60, rate: 1, at: Date.now() })
    await pass()
    expect(guest.follow.player('abc')).toBeDefined()
    room.say('host', JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: null }))
    await pass()
    expect(guest.follow.player('abc')).toBeUndefined()
    const fresh = tab(room, 'host')
    const before = room.sent.length
    await fresh.party.join(room.invite)
    await pass()
    expect(room.sent.slice(before).filter(({ text }) => text.includes('"follow"')).map(({ text }) => JSON.parse(text).d)).toContain(null)
  })

  it('names the video that the host is on, to the host too, as it goes on', async () => {
    const { host, guest } = await pair(SHORT)
    const named = () => [host, guest].map(({ follow }) => follow.videoId())
    expect(named()).toEqual([undefined, undefined])
    const heard: (string | undefined)[] = []
    host.follow.subscribe(() => heard.push(host.follow.videoId()))
    for (const page of [WATCH, '/watch?v=next', SHORT]) host.follow.setPage(page)
    expect(heard).toEqual(['abc', 'next', undefined])
    host.follow.setPage(WATCH)
    // on the party page, which is no place to go
    host.follow.setPage(undefined)
    await pass()
    guest.follow.setPage('/watch?v=own')
    expect(named()).toEqual(['abc', 'abc'])
  })

  it('knows which video is the host’s to start, for one that goes on where it was left (APP-2137)', async () => {
    const { host, guest } = await pair(WATCH)
    expect([guest.follow.leads('abc'), guest.follow.leads('other'), host.follow.leads('abc')]).toEqual([true, false, false])
    guest.follow.set(false)
    expect([guest.follow.leads('abc'), guest.follow.isOn('abc'), guest.follow.isOn('other')]).toEqual([false, true, false])
  })

  it('forgets where the host’s player was as this tab was away, until the host tells it again', async () => {
    const { room, host, guest } = await pair(WATCH)
    host.follow.setPlayer('abc', { paused: false, time: 10, rate: 1, at: Date.now() })
    await pass()
    expect(guest.follow.player('abc')).toBeDefined()
    room.rejoin('guest')
    await pass(0)
    expect([guest.follow.leads('abc'), guest.follow.player('abc')]).toEqual([true, undefined])
    await pass()
    expect(guest.follow.player('abc')!.time).toBeCloseTo(12, 0)
    expect(guest.went).toEqual([WATCH])
  })

  it('goes on without a host that is not heard any more, as after this computer slept', async () => {
    const { host, guest } = await pair(WATCH)
    host.follow.setPlayer('abc', { paused: false, time: 10, rate: 1, at: Date.now() })
    await pass()
    vi.setSystemTime(Date.now() + 60_000)
    expect(guest.follow.player('abc')!.time).toBeCloseTo(71, 0)
    vi.setSystemTime(Date.now() + 60_000)
    expect(guest.follow.player('abc')).toBeUndefined()
    // and back with its next word
    await pass(10_000)
    expect(guest.follow.player('abc')!.time).toBeCloseTo(141, 0)
  })

  /**
   * A host and a guest at 0:10 of a video. Then the host's computer sleeps for `ms`, and the guest is at `later` by the time it
   * wakes up. With `locked`, somebody whose phone stands still at that time is there too.
   */
  const slept = async ({ ms = 60_000, later = 70, paused = false, loads = [] as number[], locked = 0 }) => {
    const room = fakeRoom()
    const line = fakeLine(room, 'host')
    const [host, phone, guest] = [tab(room, 'host', line.rooms), tab(room, 'phone'), tab(room, 'guest')]
    const at = (time: number, paused = false) => ({ paused, time, rate: 1, at: Date.now() })
    const places: number[] = []
    host.follow.onPlace(({ time, paused }) => {
      places.push(Math.round(time))
      const ms = loads.shift()
      if (!ms) return host.follow.setPlayer('abc', at(time, paused))
      // told as paused after a second
      setTimeout(() => host.follow.setPlayer('abc', at(time, true)), 1_000)
      setTimeout(() => host.follow.setPlayer('abc', at(time, paused)), ms)
    })
    host.follow.setPage(WATCH)
    await host.party.create()
    if (locked) await phone.party.join(room.invite)
    await guest.party.join(room.invite)
    host.follow.setPlayer('abc', at(10, paused))
    guest.follow.setPlayer('abc', at(10, paused))
    await pass()
    guest.heard.length = 0
    vi.setSystemTime(Date.now() + ms)
    guest.follow.setPlayer('abc', at(later))
    if (locked) phone.follow.setPlayer('abc', at(locked, true))
    return { room, host, guest, phone, line, places, wakes: () => host.follow.setPlayer('abc', at(11, paused)), told: () => guest.heard.flatMap(({ at }) => at === undefined ? [] : [Math.round(at)]) }
  }

  it('joins the others once its computer slept, rather than taking them back to where it fell asleep', async () => {
    const { guest, places, wakes, told } = await slept({})
    wakes()
    await pass()
    expect(places).toEqual([70])
    expect(told()).toEqual([70])
    expect(guest.follow.player('abc')!.time).toBeCloseTo(71, 0)
  })

  it('says nothing while its video loads there, and goes on to where they are by then', async () => {
    const { guest, places, wakes, told } = await slept({ loads: [4_000] })
    wakes()
    await pass(3_900)
    expect([places, told(), guest.follow.player('abc')]).toEqual([[70], [], undefined])
    await pass(200)
    expect(places).toEqual([70, 74])
    expect(told()).toEqual([74])
  })

  it('goes on from its own place when its video does not play there in ten seconds', async () => {
    const { host, guest, places, wakes, told } = await slept({ loads: [60_000] })
    wakes()
    await pass(9_900)
    expect([places, told()]).toEqual([[70], []])
    await pass(200)
    expect(told()).toEqual([70])
    expect(guest.follow.player('abc')).toMatchObject({ paused: true })
    host.follow.setPlayer('abc', { paused: false, time: 70, rate: 1, at: Date.now() })
    await pass(0)
    expect(guest.follow.player('abc')).toMatchObject({ paused: false })
  })

  /** A page of `who`, who leads, is loaded anew while the other one is at 1:00 of the video. Its own video starts a few seconds before that. */
  const loadedAnew = async ({ who = 'host', after = 3_000, paused = false }) => {
    const { room, host, guest } = await pair(WATCH)
    const other = who === 'host' ? guest : host
    if (who === 'guest') await host.party.transferLeader('guest')
    const at = (time: number, paused = false) => ({ paused, time, rate: 1, at: Date.now() })
    other.follow.setPlayer('abc', at(60, paused))
    other.heard.length = 0
    const leader = tab(room, who)
    const places: number[] = []
    let started = false
    leader.follow.onPlace(({ time, paused }) => {
      places.push(Math.round(time))
      // one that is not there yet goes nowhere
      if (started) leader.follow.setPlayer('abc', at(time, paused))
    })
    leader.follow.setPage(WATCH)
    await leader.party.join(room.invite)
    await pass(after)
    places.length = 0
    started = true
    leader.follow.setPlayer('abc', at(57))
    await pass()
    return { places, told: other.heard.flatMap(({ at }) => at === undefined ? [] : [Math.round(at)]) }
  }

  it.each([
    ['', {}, 63],
    [', also where its video needs long to start', { after: 25_000 }, 85],
    [', also where they had been paused and its video starts by itself', { paused: true }, 60],
    [', also where it had only been made the host', { who: 'guest' }, 63],
  ])('joins the others once its page is loaded anew, rather than taking them back to where its video starts%s', async (_, how, place) => {
    const { places, told } = await loadedAnew(how)
    expect({ places, told }).toEqual({ places: [place], told: [place] })
  })

  it('starts another video where that begins, not where the others were in the one before', async () => {
    const { room, guest } = await pair(WATCH)
    const at = (time: number) => ({ paused: false, time, rate: 1, at: Date.now() })
    guest.follow.setPlayer('abc', at(60))
    const host = tab(room, 'host')
    const places: number[] = []
    host.follow.onPlace(({ time }) => places.push(time))
    host.follow.setPage(WATCH)
    await host.party.join(room.invite)
    await pass(2_000)
    places.length = 0
    host.follow.setPage('/watch?v=next')
    host.follow.setPlayer('next', at(0))
    await pass()
    expect(places).toEqual([])
    expect(guest.went.at(-1)).toBe('/watch?v=next')
    expect(guest.follow.player('next')!.time).toBeCloseTo(1, 0)
  })

  it('joins them too where it had left the video paused, once they were free to go on', async () => {
    const { places, told } = await slept({ ms: 300_000, later: 200, paused: true })
    // its next repeat, which comes every ten seconds, and the party is a second old
    await pass(9_000)
    expect(places).toEqual([209])
    expect(told()).toEqual([209])
  })

  it('joins one that plays rather than one that stands still, and that one only when nobody plays', async () => {
    const both = await slept({ locked: 30 })
    both.wakes()
    await pass()
    expect(both.places).toEqual([70])

    const { guest, phone, places, wakes } = await slept({ locked: 30 })
    guest.follow.set(false)
    wakes()
    await pass(900)
    expect(places).toEqual([])
    await pass(200)
    expect(places).toEqual([30])
    expect(phone.follow.player('abc')).toMatchObject({ paused: true, time: 30 })
  })

  it('asks them again once its connection is back', async () => {
    const { line, places, wakes, told } = await slept({})
    line.drop()
    wakes()
    await pass(3_000)
    expect([places, told()]).toEqual([[], []])
    line.back()
    await pass()
    expect(places).toEqual([73])
    expect(told()).toEqual([73])
  })

  it.each<[string, (guest: ReturnType<typeof tab>['follow']) => void]>([
    ['left the video', guest => guest.setPlayer('abc')],
    ['is in another one', (guest) => {
      guest.setPage('/watch?v=own')
      guest.setPlayer('own', { paused: false, time: 500, rate: 1, at: Date.now() })
    }],
    ['does not follow', guest => guest.set(false)],
  ])('goes on from its own place where the other one %s', async (_, goes) => {
    const { guest, places, wakes } = await slept({})
    goes(guest.follow)
    wakes()
    await pass(900)
    guest.follow.set(true)
    expect(guest.follow.player('abc')).toBeUndefined()
    await pass(200)
    expect(places).toEqual([])
    expect(guest.follow.player('abc')!.time).toBeCloseTo(12, 0)
  })

  it('takes a host for awake that goes back after a long pause, or speaks once a minute from the background', async () => {
    const { host, guest } = await pair(WATCH)
    const goes = async (time: number, paused: boolean) => {
      host.follow.setPlayer('abc', { paused, time, rate: 1, at: Date.now() })
      await pass(0)
      expect(guest.follow.player('abc')?.time).toBeCloseTo(time, 0)
    }
    await goes(100, true)
    await pass(60_000)
    await goes(20, true)
    vi.stubGlobal('document', { hidden: true })
    vi.setSystemTime(Date.now() + 60_000)
    await goes(80, false)
  })

  it('tells a player with the page of its video, whichever comes first', async () => {
    const { host, guest } = await pair(WATCH)
    const paused = { paused: true, time: 60, rate: 1, at: Date.now() }
    // to another video, whose player tells nothing yet, and Back
    host.follow.setPlayer('abc', paused)
    host.follow.setPlayer('abc')
    host.follow.setPage(FIRST)
    host.follow.setPlayer('abc', paused)
    await pass()
    expect(guest.went).toEqual([WATCH, FIRST])
    host.follow.setPage(WATCH)
    await pass()
    expect(guest.follow.player('abc')).toMatchObject({ paused: true, time: 60 })
    // the next video's player starts before its page is told and before this one's is gone
    host.follow.setPlayer('next', { ...paused, time: 5 })
    host.follow.setPlayer('abc')
    await pass()
    expect(guest.follow.player('abc')).toBeUndefined()
    host.follow.setPage('/watch?v=next')
    await pass()
    expect(guest.follow.player('next')).toMatchObject({ paused: true, time: 5 })
  })

  it('keeps the place in the video when only its address changes', async () => {
    const { room, host, guest } = await pair(`${WATCH}&list=mix`)
    host.follow.setPlayer('abc', { paused: true, time: 42, rate: 1, at: Date.now() })
    await pass()
    host.follow.setPage(WATCH)
    await pass()
    const late = tab(room, 'late')
    await late.party.join(room.invite)
    await pass()
    expect([guest, late].map(({ follow }) => follow.player('abc'))).toMatchObject([{ paused: true, time: 42 }, { paused: true, time: 42 }])
  })

  it('goes to a page told before anything listened', async () => {
    const room = fakeRoom()
    const host = tab(room, 'host')
    host.follow.setPage(WATCH)
    await host.party.create()
    const party = createParty({ rooms: room.rooms('guest'), storage: null })
    const follow = party.use(followFeature).api
    await party.join(room.invite)
    await pass(2_000)
    const went: string[] = []
    follow.onPage(path => went.push(path))
    expect(went).toEqual([WATCH])
    follow.onPage(path => went.push(path))
    expect(went).toEqual([WATCH])
  })

  it('stays where it is when a host with a second tab answers somebody else from there', async () => {
    const { room, guest } = await pair(WATCH)
    const elsewhere = JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: { t: 'state', path: '/watch?v=other' } })
    // the host's own repeat comes in between
    for (let repeat = 0; repeat < 3; repeat++) {
      room.say('host', elsewhere)
      await pass(10_000)
    }
    expect(guest.went).toEqual([WATCH])
  })

  it('catches up with an old host that went on while its connection was down', async () => {
    const room = fakeRoom()
    const old = (d: object) => room.say('host', JSON.stringify({ wt: 1, t: 'f', f: 'follow', d }))
    await room.rooms('host').create()
    const guest = tab(room, 'guest')
    await guest.party.join(room.invite)
    old({ t: 'state', path: WATCH })
    await pass()
    guest.follow.setPage('/settings')
    old({ t: 'state', path: WATCH })
    await pass(10_000)
    expect(guest.went).toEqual([WATCH])
    old({ t: 'state', path: SHORT })
    await pass(10_000)
    old({ t: 'state', path: SHORT })
    await pass(10_000)
    old({ t: 'state', path: SHORT })
    await pass()
    expect(guest.went).toEqual([WATCH, SHORT])
  })

  it('repeats a paused host for tabs that do not ask', async () => {
    const { room, host } = await pair(WATCH)
    host.follow.setPlayer('abc', { paused: true, time: 42, rate: 1, at: Date.now() })
    await pass()
    const before = room.sent.length
    await pass(30_000)
    const states = room.sent.slice(before).filter(({ from, text }) => from === 'host' && text.includes('"state"'))
    expect(states).toHaveLength(3)
    expect(JSON.parse(states[0]!.text)).toMatchObject({ d: { path: WATCH, s: { paused: true, time: 42 } } })
  })

  it('takes a place told before the clocks are compared as told just now', async () => {
    const { room } = await pair(WATCH)
    // this member cannot time the leader
    const join = async (invite: string) => {
      const seat = await room.rooms('late').join(invite)
      return { ...seat, send: async (text: string) => { if (!text.includes('"ping"')) await seat.send(text) } }
    }
    const party = createParty({ rooms: { ...room.rooms('late'), join }, storage: null })
    const follow = party.use(followFeature).api
    await party.join(room.invite)
    await pass()
    expect(party.leaderClock()).toBeUndefined()
    const s = { paused: false, time: 10, rate: 1, at: Date.now() - 3_000 }
    room.say('host', JSON.stringify({ wt: 1, t: 'f', f: 'follow', d: { t: 'playback', s } }))
    await pass(0)
    expect(follow.player('abc')!.time).toBeCloseTo(10, 1)
  })

  it('hears the leader only, and no page that is none', async () => {
    const { room, host, guest } = await pair()
    const say = (from: string, d: unknown) => room.say(from, JSON.stringify({ wt: 1, t: 'f', f: 'follow', d }))
    guest.follow.setPage('/settings')
    say('guest', { t: 'nav', path: SHORT })
    say('host', { t: 'nav', path: '//evil.example/watch?v=abc' })
    say('host', { t: 'nav', path: '/party' })
    say('host', { t: 'state', path: SHORT, s: { paused: false, time: -1, rate: 1, at: 0 } })
    say('host', { t: 'playback', s: 'soon' })
    await pass()
    expect([host.went, guest.went]).toEqual([[], [FIRST]])
  })

  it('follows a new leader, and everybody goes back once the host takes the lead again', async () => {
    const { host, guest } = await pair()
    guest.follow.setPage(SHORT)
    await host.party.transferLeader('guest')
    await pass()
    expect(host.went).toEqual([SHORT])
    guest.follow.setPage(WATCH)
    guest.follow.setPlayer('abc', { paused: true, time: 7, rate: 1, at: Date.now() })
    await pass()
    expect(host.went).toEqual([SHORT, WATCH])
    expect(host.follow.player('abc')).toMatchObject({ paused: true, time: 7 })
    host.follow.setPage(FIRST)
    await host.party.reclaimLeader()
    await pass()
    expect(guest.went.at(-1)).toBe(FIRST)
    // to a page as well where it followed this one before
    guest.follow.setPage(WATCH)
    await host.party.transferLeader('guest')
    await pass()
    expect(host.went).toEqual([SHORT, WATCH, WATCH])
  })

  it('stays where it is once whoever leads has left: the next one comes there, and leads from then on', async () => {
    const { room, host, guest } = await pair(WATCH)
    const third = tab(room, 'third')
    await third.party.join(room.invite)
    host.follow.setPlayer('abc', { paused: false, time: 10, rate: 1, at: Date.now() })
    await pass()
    guest.follow.setPage('/results?search_query=cats')
    await host.party.leave()
    await pass(9_000)
    expect(guest.went).toEqual([WATCH, `${WATCH}&t=11`])
    expect(new Set(third.went)).toEqual(new Set([WATCH]))
    guest.follow.setPage(SHORT)
    await pass()
    expect(third.went.at(-1)).toBe(SHORT)
  })

  it('leaves the last one in the party on their own page once whoever leads has left', async () => {
    const { host, guest } = await pair(WATCH)
    guest.follow.setPage('/results?search_query=cats')
    await host.party.leave()
    await pass(9_000)
    expect(guest.party.isLeader()).toBe(true)
    expect(guest.went).toEqual([WATCH])
  })

  it('goes with the next one that was where whoever led was, or was nowhere yet', async () => {
    const { room, host, guest } = await pair(SHORT)
    const third = tab(room, 'third')
    await third.party.join(room.invite)
    await pass()
    await host.party.leave()
    await pass()
    expect(guest.went).toEqual([SHORT])
    guest.follow.setPage(WATCH)
    await guest.party.leave()
    await pass()
    expect(third.went.at(-1)).toBe(WATCH)
  })

  it('answers everybody who asks at once with one message, and starts over after the party', async () => {
    const { room, guest } = await pair()
    const before = room.sent.length
    const third = tab(room, 'third')
    const fourth = tab(room, 'fourth')
    await Promise.all([third.party.join(room.invite), fourth.party.join(room.invite)])
    await pass()
    expect([third.went, fourth.went]).toEqual([[FIRST], [FIRST]])
    expect(room.sent.slice(before).filter(({ text }) => text.includes('"state"'))).toHaveLength(1)
    guest.follow.set(false)
    await guest.party.leave()
    await pass()
    expect([guest.follow.following(), guest.follow.player('abc')]).toEqual([true, undefined])
  })
})
