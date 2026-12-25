import type { PartyQueue } from '../../../src/party/queue'
import type { QueueEntry } from '../../../src/player/queue'

import { createParty } from '@banou/watch-together'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { queueFeature } from '../../../src/party/queue'
import { fakeLine, fakeRoom } from './fake-room'

const video = (letter: string): QueueEntry => ({ id: letter.repeat(11), title: `Video ${letter}`, durationSeconds: 90, channel: { name: 'Somebody' } })
/** `abc 1`: the videos a, b and c, of which b comes next. */
const queueOf = (text: string): PartyQueue => {
  const [letters = '', next] = text.split(' ')
  return { items: [...letters].map(video), resumeIndex: Number(next) }
}

/** One tab in the party, with a queue that keeps what it is told to. */
const tab = (room: ReturnType<typeof fakeRoom>, id: string, before = ' 0') => {
  const { rooms, drop, back } = fakeLine(room, id)
  const party = createParty({ rooms, storage: null })
  const { set, onTake } = party.use(queueFeature).api
  let queue: PartyQueue
  const put = (next: PartyQueue) => {
    queue = next
    set(next)
  }
  onTake(put)
  put(queueOf(before))
  return {
    party, drop, back,
    put: (next: string | PartyQueue) => put(typeof next === 'string' ? queueOf(next) : next),
    items: () => queue.items,
    has: () => `${queue.items.map(({ id }) => id[0]).join('')} ${queue.resumeIndex}`,
  }
}

const pass = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms)

describe('the queue of a party', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
  afterEach(() => { vi.useRealTimers() })

  const three = async (lined = 'abc 1') => {
    const room = fakeRoom()
    const [host, guest, other] = [tab(room, 'host', lined), tab(room, 'guest', 'xy 0'), tab(room, 'other')]
    await host.party.create()
    await guest.party.join(room.invite)
    await other.party.join(room.invite)
    await pass(5_000)
    room.sent.length = 0
    return {
      room, host, guest, other,
      all: () => [host, guest, other].map(({ has }) => has()),
      say: (from: string, d: unknown) => room.say(from, JSON.stringify({ wt: 1, t: 'f', f: 'queue', d })),
      told: () => room.sent.filter(({ text }) => text.includes('"queue"') && text.includes('items')),
    }
  }
  const same = (queue: string) => [queue, queue, queue]

  it('is what whoever leads has in it, in every tab, and nobody else changes it', async () => {
    const { host, guest, all, say } = await three()
    expect(all()).toEqual(same('abc 1'))
    expect(guest.items()[0]).toEqual({ ...video('a'), thumbnail: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg' })
    host.put('abcd 2')
    await pass()
    expect(all()).toEqual(same('abcd 2'))
    // as closing the player empties it
    guest.put(' 0')
    say('other', { items: [video('z')], next: 0 })
    await pass()
    expect(all()).toEqual(same('abcd 2'))
    host.put(' 0')
    await pass()
    expect(all()).toEqual(same(' 0'))
  })

  it('goes on with the next one to lead, by hand or once the host is gone', async () => {
    const { host, guest, other, all } = await three()
    await host.party.transferLeader('guest')
    await pass()
    expect(all()).toEqual(same('abc 1'))
    // its player goes on to the next one
    guest.put({ items: guest.items(), resumeIndex: 2 })
    await pass()
    expect(all()).toEqual(same('abc 2'))
    guest.put('abce 2')
    await pass()
    expect(all()).toEqual(same('abce 2'))
    await guest.party.transferLeader('other')
    await pass()
    await host.party.leave()
    await other.party.leave()
    await pass()
    expect([guest.party.isLeader(), guest.has()]).toEqual([true, 'abce 2'])
  })

  it('is the newest one that the next to lead heard of, not what somebody has who was away', async () => {
    const { host, guest, other } = await three()
    other.drop()
    host.put('abcd 1')
    await pass()
    host.drop()
    other.back()
    await pass()
    expect(other.has()).toBe('abc 1')
    await host.party.leave()
    await pass()
    expect([guest.party.isLeader(), guest.has(), other.has()]).toEqual([true, 'abcd 1', 'abcd 1'])
  })

  it('comes back to a host that opened the page anew, from one of the others', async () => {
    const { room, guest, other, told } = await three()
    // a video queued while it comes in is not the party's whole queue
    const again = tab(room, 'host', 'z 0')
    await again.party.join(room.invite)
    await pass(200)
    expect(told().map(({ from }) => from)).toEqual(['guest', 'other', 'host'])
    await pass(30_000)
    expect([again, guest, other].map(({ has }) => has())).toEqual(same('abc 1'))
    expect(again.party.isLeader()).toBe(true)
  })

  it('comes back to a guest that leads and opened the page anew, and does not know yet that it leads', async () => {
    const { room, host, other } = await three()
    await host.party.transferLeader('other')
    await pass()
    other.put('abcf 3')
    await pass()
    const again = tab(room, 'other')
    await again.party.join(room.invite)
    await pass(30_000)
    expect(again.party.isLeader()).toBe(true)
    expect([again, host].map(({ has }) => has())).toEqual(['abcf 3', 'abcf 3'])
  })

  it('is one for two tabs of whoever leads', async () => {
    const room = fakeRoom()
    const seat = await room.rooms('host').create()
    const rooms = () => ({ create: async () => seat, join: async () => ({ ...seat, leave: async () => {} }) })
    const [host, second, guest] = [tab({ ...room, rooms }, 'host', 'abc 1'), tab({ ...room, rooms }, 'host'), tab(room, 'guest')]
    const all = () => [host, second, guest].map(({ has }) => has())
    await host.party.create()
    await guest.party.join(room.invite)
    await pass(5_000)
    await second.party.join(room.invite)
    await pass()
    expect(all()).toEqual(same('abc 1'))
    second.put('abcd 2')
    await pass()
    expect(all()).toEqual(same('abcd 2'))
    // whoever comes in asks both
    guest.back()
    await pass()
    expect(all()).toEqual(same('abcd 2'))
    await second.party.leave()
    host.put('abce 2')
    await pass()
    await second.party.join(room.invite)
    await pass()
    expect(all()).toEqual(same('abce 2'))
  })

  it('is told again to a tab that was away, and by a host that was', async () => {
    const { host, guest, all } = await three()
    guest.drop()
    host.put('abcg 1')
    await pass()
    expect(guest.has()).toBe('abc 1')
    guest.back()
    await pass()
    expect(all()).toEqual(same('abcg 1'))
    host.drop()
    host.put('abch 1')
    await pass()
    host.back()
    await pass()
    expect(all()).toEqual(same('abch 1'))
    // emptied meanwhile, it is not one that lost what was in it
    host.drop()
    host.put(' 0')
    await pass()
    host.back()
    await pass()
    expect(all()).toEqual(same(' 0'))
  })

  it('gives a tab back what it had before, unless it leads by then', async () => {
    const { host, guest, other } = await three()
    await guest.party.leave()
    expect(guest.has()).toBe('xy 0')
    await host.party.transferLeader('other')
    await pass()
    other.put('q 0')
    await pass()
    await host.party.leave()
    expect(host.has()).toBe('abc 1')
    await other.party.leave()
    expect(other.has()).toBe('q 0')
  })

  it('leaves a tab its own while the host says nothing of one, as an older FTube does', async () => {
    const room = fakeRoom()
    const host = createParty({ rooms: room.rooms('host'), storage: null })
    const [guest, other] = [tab(room, 'guest', 'xy 0'), tab(room, 'other')]
    await host.create()
    await guest.party.join(room.invite)
    await other.party.join(room.invite)
    await pass(5_000)
    expect([guest, other].map(({ has }) => has())).toEqual(['xy 0', ' 0'])
    await host.transferLeader('guest')
    await pass()
    expect(other.has()).toBe('xy 0')
  })

  it('is told twice at the most for many changes in a row', async () => {
    const { host, all, told } = await three()
    for (const next of ['a', 'ab', 'abc', 'abcd', 'abcde']) {
      host.put(`${next} 1`)
      await pass(50)
    }
    await pass()
    expect(told()).toHaveLength(2)
    expect(all()).toEqual(same('abcde 1'))
  })

  it('is empty where the host never had one, also when somebody else tells of one', async () => {
    const { all, say } = await three(' 0')
    expect(all()).toEqual(same(' 0'))
    say('other', { items: [video('z')], next: 0 })
    await pass()
    expect(all()).toEqual(same(' 0'))
  })

  it('takes nothing that is no queue, only videos, and as many as fit a message of the room', async () => {
    const { host, guest, say } = await three()
    for (const bad of [7, 'x', [], {}, { items: 7, next: 0 }, { items: [], next: 'b' }]) say('host', bad)
    await pass()
    expect(guest.has()).toBe('abc 1')
    say('host', { items: [7, null, {}, { ...video('b'), id: '../../evil' }, { ...video('b'), thumbnail: 'https://elsewhere.example/me.gif', channel: { name: 'x' } }], next: 0 })
    await pass()
    expect(guest.items()).toEqual([{ id: 'bbbbbbbbbbb', title: 'Video b', durationSeconds: 90, thumbnail: 'https://i.ytimg.com/vi/bbbbbbbbbbb/hqdefault.jpg' }])
    // YouTube cuts a name after 100 characters
    const long = { ...video('m'), title: '漢'.repeat(100), channel: { name: '漢'.repeat(100) } }
    host.put({ items: Array<QueueEntry>(400).fill(long), resumeIndex: 0 })
    await pass()
    expect(guest.items()).toHaveLength(250)
    say('host', { items: Array(400).fill({ id: 'nnnnnnnnnnn', title: 'n' }), next: 0 })
    await pass()
    expect(guest.has()).toBe(`${'n'.repeat(250)} 0`)
  })
})
