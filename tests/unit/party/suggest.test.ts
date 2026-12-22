import type { RoomEventLike, RoomLike, RoomsApi } from '@banou/watch-together'

import { createParty } from '@banou/watch-together'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { suggestFeature } from '../../../src/party/suggest'
import { fakeRoom } from './fake-room'

const [CATS, DOGS, BIRDS] = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'].map(id => ({ id, title: `Video ${id[0]}`, durationSeconds: 90 })) as [Video, Video, Video]
type Video = { id: string, title: string, durationSeconds: number }

/** One tab in the party, whose connection can drop and come back. */
const tab = (room: ReturnType<typeof fakeRoom>, id: string) => {
  let away = false
  let hear: (event: RoomEventLike) => void = () => {}
  const line = (seat: RoomLike): RoomLike => ({
    ...seat,
    send: async (text) => {
      if (away) throw new Error('unavailable')
      return seat.send(text)
    },
    on: async (listener) => {
      hear = listener
      return seat.on((event) => { if (!away) listener(event) })
    },
  })
  const seats = room.rooms(id)
  const rooms: RoomsApi = { create: async () => line(await seats.create()), join: async invite => line(await seats.join(invite)) }
  const party = createParty({ rooms, storage: null })
  const suggest = party.use(suggestFeature).api
  const asked: string[] = []
  const settled: string[] = []
  suggest.onAsked(({ from, id }) => asked.push(`${from} ${id}`))
  suggest.onSettled(({ from, id }, verdict) => settled.push(`${from} ${id} ${verdict}`))
  return {
    party, suggest, asked, settled,
    list: () => suggest.list().map(({ from, id }) => `${from} ${id}`),
    drop: () => { away = true },
    back: () => {
      away = false
      hear({ type: 'rejoined' } as RoomEventLike)
    },
  }
}

const pass = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms)

describe('videos suggested to whoever leads', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
  afterEach(() => { vi.useRealTimers() })

  const three = async () => {
    const room = fakeRoom()
    const [host, guest, other] = [tab(room, 'host'), tab(room, 'guest'), tab(room, 'other')]
    await host.party.create()
    await guest.party.join(room.invite)
    await other.party.join(room.invite)
    await pass(5_000)
    return {
      room, host, guest, other,
      lists: () => [host, guest, other].map(({ list }) => list().join()),
      say: (from: string, d: unknown) => room.say(from, JSON.stringify({ wt: 1, t: 'f', f: 'suggest', d })),
    }
  }
  const same = (list: string) => [list, list, list]

  it('are on everybody’s list until whoever leads settles them, and there for whoever comes in later', async () => {
    const { room, host, guest, other, lists } = await three()
    expect(guest.suggest.ask(CATS)).toBe('asked')
    await pass()
    expect(lists()).toEqual(same(`guest ${CATS.id}`))
    expect(host.suggest.list()).toEqual([{ ...CATS, from: 'guest', at: expect.any(Number), thumbnail: `https://i.ytimg.com/vi/${CATS.id}/hqdefault.jpg` }])
    expect([host.asked, guest.asked]).toEqual([[`guest ${CATS.id}`], []])
    expect(other.suggest.ask(CATS)).toBe('known')

    other.suggest.settle(CATS.id, 'declined')
    await pass()
    expect(lists()).toEqual(same(`guest ${CATS.id}`))
    host.suggest.settle(CATS.id, 'queued')
    await pass()
    expect(lists()).toEqual(same(''))
    expect(guest.settled).toEqual([`guest ${CATS.id} queued`])

    other.suggest.ask(DOGS)
    await pass()
    const late = tab(room, 'late')
    await late.party.join(room.invite)
    await pass()
    expect(late.list()).toEqual([`other ${DOGS.id}`])
    // said again for the one who came in, which is news to nobody
    expect([host.asked, late.asked]).toEqual([[`guest ${CATS.id}`, `other ${DOGS.id}`], []])

    await host.party.transferLeader('guest')
    await pass()
    guest.suggest.settle(DOGS.id, 'played')
    await pass()
    expect([...lists(), late.list().join()]).toEqual(['', '', '', ''])
    other.suggest.ask(BIRDS)
    await pass()
    await guest.party.leave()
    expect([guest.list(), guest.suggest.ask(CATS)]).toEqual([[], 'failed'])
  })

  it('reach the others late from a member that was away, which hears late what became of its own', async () => {
    const { host, guest, lists } = await three()
    guest.suggest.ask(CATS)
    await pass()
    guest.drop()
    host.suggest.settle(CATS.id, 'declined')
    guest.suggest.ask(DOGS)
    await pass()
    expect(lists()).toEqual(['', `guest ${CATS.id},guest ${DOGS.id}`, ''])
    guest.back()
    await pass()
    expect(lists()).toEqual(same(`guest ${DOGS.id}`))
    expect(guest.settled).toEqual([`guest ${CATS.id} declined`])
    // declined once, it can be asked for again, also while away
    guest.drop()
    guest.suggest.ask(CATS)
    await pass()
    guest.back()
    await pass()
    expect(lists()).toEqual(same(`guest ${DOGS.id},guest ${CATS.id}`))
    expect(guest.settled).toHaveLength(1)
    expect(host.asked).toEqual([CATS, DOGS, CATS].map(({ id }) => `guest ${id}`))
  })

  it('are what those in the party say: nothing settled while a tab was away stays on its list', async () => {
    const { host, guest, other, lists } = await three()
    guest.suggest.ask(CATS)
    await pass()
    other.drop()
    host.suggest.settle(CATS.id, 'declined')
    guest.suggest.ask(DOGS)
    await pass()
    expect(other.list()).toEqual([`guest ${CATS.id}`])
    other.back()
    await pass()
    expect(lists()).toEqual(same(`guest ${DOGS.id}`))
  })

  it('are settled for a member that comes back under another leader', async () => {
    const { host, guest, other, lists } = await three()
    guest.suggest.ask(CATS)
    await pass()
    guest.drop()
    host.suggest.settle(CATS.id, 'declined')
    await host.party.transferLeader('other')
    await pass()
    guest.back()
    await pass(30_000)
    expect(guest.party.leaderId()).toBe('other')
    expect([lists(), guest.settled, other.settled]).toEqual([same(''), [`guest ${CATS.id} declined`], [`guest ${CATS.id} declined`]])
  })

  it('are news to a leader that was away for a moment, but not to one that came in anew', async () => {
    const { room, host, guest } = await three()
    host.drop()
    guest.suggest.ask(CATS)
    await pass()
    host.back()
    await pass()
    expect(host.asked).toEqual([`guest ${CATS.id}`])
    host.back()
    await pass()
    expect(host.asked).toHaveLength(1)
    const again = tab(room, 'host')
    await again.party.join(room.invite)
    await pass()
    expect([again.list(), again.asked]).toEqual([[`guest ${CATS.id}`], []])
  })

  it('go with the member that suggested them, whether it leaves or opens the party anew', async () => {
    const { room, host, guest, other, lists } = await three()
    guest.suggest.ask(CATS)
    other.suggest.ask(DOGS)
    await pass()
    await guest.party.leave()
    await pass()
    expect(lists()).toEqual([`other ${DOGS.id}`, '', `other ${DOGS.id}`])
    const again = tab(room, 'other')
    await again.party.join(room.invite)
    await pass()
    expect([host.list(), again.list(), again.suggest.ask(DOGS)]).toEqual([[], [], 'asked'])
  })

  it('are one member’s in all of its tabs', async () => {
    const { room, guest, say, lists } = await three()
    // the other tab suggests one, and a third one comes in
    say('guest', { own: [{ ...CATS, at: 1 }] })
    await pass()
    expect([lists(), guest.asked]).toEqual([same(`guest ${CATS.id}`), []])
    room.sent.length = 0
    say('guest', null)
    await pass()
    expect(room.sent.at(-1)).toMatchObject({ from: 'guest', text: expect.stringContaining(CATS.id) })
    expect(lists()).toEqual(same(`guest ${CATS.id}`))
  })

  it('can come from two at once, who both hear what became of the video', async () => {
    const { host, guest, other, lists } = await three()
    other.drop()
    guest.suggest.ask(CATS)
    await pass()
    expect(other.suggest.ask(CATS)).toBe('asked')
    other.back()
    await pass()
    expect([lists(), host.asked]).toEqual([same(`guest ${CATS.id}`), [`guest ${CATS.id}`]])
    other.drop()
    host.suggest.settle(CATS.id, 'queued')
    await pass()
    other.back()
    await pass()
    expect(lists()).toEqual(same(''))
    expect([guest, other].map(({ settled }) => settled)).toEqual([
      [`guest ${CATS.id} queued`, `other ${CATS.id} queued`], [`other ${CATS.id} queued`],
    ])
  })

  it('are said again in one message for all who come back together', async () => {
    const { room, host, guest, other, lists } = await three()
    guest.suggest.ask(CATS)
    guest.suggest.ask(DOGS)
    await pass()
    room.sent.length = 0
    for (const one of [host, other]) one.back()
    await pass()
    expect(room.sent.filter(({ from }) => from === 'guest')).toHaveLength(1)
    expect(lists()).toEqual(same(`guest ${CATS.id},guest ${DOGS.id}`))
  })

  it('are videos alone, with no picture but YouTube’s, and at most ten for each member', async () => {
    const { guest, lists, say } = await three()
    const own = (...videos: unknown[]) => say('other', { own: videos.map((video, at) => video && typeof video === 'object' ? { at, ...video } : video) })
    for (const bad of [7, 'x', [], {}, { own: 7 }, { own: null }]) say('other', bad)
    own(7, null, {}, { ...CATS, id: '../../evil' }, { ...CATS, id: 'https://a.b' }, { ...CATS, title: ' ' }, { ...CATS, title: 5 }, { ...CATS, at: 'now' })
    await pass()
    expect(lists()).toEqual(same(''))
    own({ ...CATS, title: 'x'.repeat(5_000), thumbnail: 'https://elsewhere.example/me.gif', durationSeconds: 'long' })
    await pass()
    expect(guest.suggest.list()).toEqual([{ id: CATS.id, title: 'x'.repeat(200), thumbnail: `https://i.ytimg.com/vi/${CATS.id}/hqdefault.jpg`, from: 'other', at: 0 }])

    const many = Array.from({ length: 12 }, (_, index) => ({ id: `many${String(index).padStart(7, '0')}`, title: 'Many' }))
    own(...many)
    own(...many.toReversed())
    const asked = [...Array(12).keys()].map(index => guest.suggest.ask({ id: `more${String(index).padStart(7, '0')}`, title: 'More' }))
    expect(asked.filter(answer => answer === 'asked')).toHaveLength(10)
    expect(asked.slice(10)).toEqual(['full', 'full'])
    await pass()
    expect(guest.list().filter(entry => entry.startsWith('other'))).toHaveLength(10)
    expect(guest.list()).toHaveLength(20)
  })
})
