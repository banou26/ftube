import type { RoomEventLike, RoomLike, StorageLike } from '@banou/watch-together'
import type { PlaybackState } from '@banou/watch-together/playback'
import type { PartyQueue } from '../../../src/party/queue'

import { advance } from '@banou/watch-together/playback'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { videoIdOfPath } from '../../../src/party/path'
import { loadPartyRooms } from '../../../src/party/rooms-bridge'
import { createPartyStore } from '../../../src/party/store'
import { fakeRoom } from './fake-room'

const door = vi.hoisted(() => ({ room: undefined as unknown }))
vi.mock('../../../src/engine/platform', () => ({ startPlatform: async () => {} }))
vi.mock('@fkn/lib/rooms', () => ({ create: async () => door.room, join: async () => door.room }))

const SEEDS = [...Array(40).keys()]
const PAGES = ['/watch?v=aaa', '/watch?v=bbb', '/results?search_query=cats', '/channel/UC1'] as const

type Seen = { page: string | undefined, player: PlaybackState | undefined, queue?: string, lines: string[], members: number, over: boolean }
type Member = { setPage: (path: string) => void, setPlayer: (state?: PlaybackState) => void, setQueue: (titles: string) => void, say: (text: string) => unknown, seen: () => Seen, leave: () => unknown }
type Tab = Member & { since: number, close: () => void, back: () => void }

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const now = (state: PlaybackState) => advance(state, state.at, Date.now())
const randomFrom = (seed: number) => () => {
  seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0
  return ((seed ^ (seed >>> 12)) >>> 0) / 4294967296
}

/** The room as one tab has it: late by `latency`, silent while its member is away, and dead once the tab is closed. */
const lineOf = (room: RoomLike, old: boolean, away: Set<string>, latency: number, sent: number[]) => {
  let open = true
  let hear: (event: RoomEventLike) => void = () => {}
  const line: RoomLike = {
    ...room,
    members: async () => (await room.members()).filter(({ id }) => !away.has(id)),
    send: async (text) => {
      if (!open || away.has(room.self.id)) throw new Error('unavailable')
      sent.push(Date.now())
      return room.send(old ? asBefore(text) : text)
    },
    on: async (listener) => {
      hear = event => setTimeout(() => { if (open) listener(event) }, latency)
      return room.on((event) => { if (!away.has(room.self.id)) hear(event) })
    },
  }
  return { line, close: () => { open = false }, back: () => hear({ type: 'rejoined' } as RoomEventLike) }
}

/** What a tab from before December 26 makes of its messages. */
const asBefore = (text: string) => {
  const { t, f, d } = JSON.parse(text) as { t: string, f?: string, d?: unknown }
  if (t !== 'f') return text
  if (f === 'chat') return JSON.stringify({ t: 'chat', text: d })
  return f === 'follow' && d ? JSON.stringify(d) : text
}

const sitDown = async (room: RoomLike, storage: StorageLike): Promise<Member> => {
  door.room = room
  const party = createPartyStore(loadPartyRooms, storage)
  let page: string | undefined
  let own: string | undefined
  let queue: PartyQueue = { items: [], resumeIndex: 0 }
  const setQueue = (next: PartyQueue) => {
    queue = next
    party.queue.set(next)
  }
  party.queue.onTake(setQueue)
  party.follow.onPage((path) => { page = path })
  await (storage.getItem('yt-client:party-invite') ? party.resume() : room.owner === room.self.id ? party.create() : party.join(room.invite))
  return {
    setPage: (path) => {
      // on another page the video goes on in the miniplayer
      own = videoIdOfPath(path) ?? own
      party.follow.setPage(path)
    },
    setPlayer: state => party.follow.setPlayer(own!, state),
    setQueue: titles => setQueue({ items: [...titles].map(title => ({ id: title.repeat(11), title })), resumeIndex: 0 }),
    say: party.chat.send,
    seen: () => {
      const state = party.getState()
      const video = videoIdOfPath(page)
      return { page, player: video ? party.follow.player(video) : undefined, queue: queue.items.map(({ title }) => title).join(''), lines: party.chat.lines().map(({ text }) => text), members: state.status === 'active' ? state.members.length : 0, over: state.status === 'ended' }
    },
    leave: party.leave,
  }
}

const play = async (seed: number) => {
  vi.clearAllTimers()
  const next = randomFrom(seed)
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!
  const hub = fakeRoom()
  const [away, tabs, said, steps] = [new Set<string>(), new Map<string, Tab>(), [] as string[], [] as string[]]
  const ids = ['host', 'one', 'two']
  const seats = ids.map(id => ({ id, room: undefined as RoomLike | undefined, old: next() < 0.4, latency: pick([0, 80, 300]), sent: [] as number[], data: new Map<string, string>() }))
  const open = async (seat: typeof seats[number]) => {
    const { id, old, data } = seat
    const { line, close, back } = lineOf(seat.room ??= await hub.rooms(id).join(hub.invite), old, away, seat.latency, seat.sent)
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) }, removeItem: (key: string) => { data.delete(key) } }
    tabs.set(id, { ...await sitDown(line, storage), since: said.length, close, back })
  }
  let page: string = PAGES[0]
  let player: PlaybackState = { paused: true, time: 60, rate: 1, at: Date.now() }
  let queue: string | undefined = ''
  let closed = false
  const host = () => tabs.get('host')!
  const tell = (state?: Partial<PlaybackState>) => host().setPlayer(player = { ...now(player), ...state })
  for (const seat of seats) { await open(seat); if (seat.id === 'host') { host().setPage(page); tell() } await pass(700) }
  setInterval(() => { if (!player.paused) tell() }, 5_000)
  const count = Math.floor(next() * 14)
  for (let index = 0; index < count; index++) {
    const [seat, step, ms] = [pick([seats[0]!, ...seats]), pick(['go', 'go', 'pause', 'seek', 'speed', 'queue', 'queue', 'say', 'blip', 'blip', 'reload']), pick([500, 7_500, 19_000])]
    const { id } = seat
    if (step === 'go') {
      const to = pick(PAGES)
      host().setPage(to)
      if (videoIdOfPath(to)) {
        page = to
        player = { paused: false, time: 0, rate: 1, at: Date.now() }
        tell()
      }
    } else if (step === 'pause') tell({ paused: next() < 0.7 })
    else if (step === 'seek') tell({ time: Math.floor(next() * 1_000) })
    else if (step === 'speed') tell({ rate: pick([0.5, 1, 2]) })
    else if (step === 'queue') { if (!closed) host().setQueue(queue = pick(['a', 'ab', 'cab', ''])) }
    else if (step === 'say') { if (!away.size) { said.push(`line ${index}`); tabs.get(id)!.say(`line ${index}`) } }
    else if (away.has(id)) continue
    else {
      away.add(id)
      // a tab that is loaded anew is of today
      if (step === 'reload') { tabs.get(id)!.close(); seat.old = false }
      // a host has back what the others know, which may be what was before
      if (step === 'reload' && id === 'host') [queue, closed] = [undefined, true]
      setTimeout(async () => {
        away.delete(id)
        if (step === 'blip') return tabs.get(id)!.back()
        await open(seat)
        if (id === 'host') { closed = false; host().setPage(page); tell() }
      }, ms)
    }
    steps.push(`${id} ${step} ${ms}`)
    await pass(step === 'say' ? 800 : pick([500, 1_000, 3_000, 16_000]))
  }
  await pass(60_000)

  const truth = { paused: player.paused, rate: player.rate, near: true }
  queue ??= host().seen().queue
  const seen = [...tabs].map(([id, { since, seen }]) => {
    const { page: where, player: there, queue: has, lines, members, over } = seen()
    const same = there && { paused: there.paused, rate: there.rate, near: Math.abs(there.time - now(player).time) < 2.5 }
    return { id, page: id === 'host' ? page : where, player: id === 'host' ? truth : same, queue: has, missed: said.slice(since).join() === lines.join() ? '' : lines.join(), members, over }
  })
  const wanted = seats.map(({ id }) => ({ id, page, player: truth, queue, missed: '', members: 3, over: false }))
  const flood = seats.some(({ sent }) => sent.some((at, index) => sent[index + 30]! - at < 3_000))
  await host().leave()
  await pass(2_000)
  // the party goes on
  const left = [...tabs.values()].filter(({ seen }, index) => index && seen().over).length
  return JSON.stringify(seen) === JSON.stringify(wanted) && !flood && !left ? [] : [{ seed, steps, seen, wanted, flood, left }]
}

beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
afterEach(() => { vi.useRealTimers() })
it('keeps everybody with the host, whatever happened', { timeout: 20_000 }, async () => {
  const wrong = []
  for (const seed of SEEDS) wrong.push(...await play(seed))
  expect(wrong.slice(0, 1), `${wrong.length} of ${SEEDS.length} parties`).toEqual([])
})
