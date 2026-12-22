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
    return { room, host, guest, other, lists: () => [host, guest, other].map(({ list }) => list().join()) }
  }
  const same = (list: string) => [list, list, list]

  it('are on everybody’s list until whoever leads settles them, and there for whoever comes in later', async () => {
    const { room, host, guest, other, lists } = await three()
    expect(guest.suggest.ask(CATS)).toBe(true)
    await pass()
    expect(lists()).toEqual(same(`guest ${CATS.id}`))
    expect(host.suggest.list()).toEqual([{ ...CATS, from: 'guest', thumbnail: `https://i.ytimg.com/vi/${CATS.id}/hqdefault.jpg` }])
    expect([host.asked, guest.asked]).toEqual([[`guest ${CATS.id}`], []])
    expect(other.suggest.ask(CATS)).toBe(false)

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
    expect([guest.list(), guest.suggest.ask(CATS)]).toEqual([[], false])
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
    // declined once, it can be asked for again
    guest.suggest.ask(CATS)
    await pass()
    guest.back()
    await pass()
    expect(lists()).toEqual(same(`guest ${DOGS.id},guest ${CATS.id}`))
  })

  it('are said again once for all who come back together', async () => {
    const { room, host, guest, other, lists } = await three()
    guest.suggest.ask(CATS)
    guest.suggest.ask(DOGS)
    await pass()
    room.sent.length = 0
    for (const one of [host, other]) one.back()
    await pass()
    expect(room.sent.filter(({ from, text }) => from === 'guest' && text.includes('"again":true'))).toHaveLength(2)
    expect(lists()).toEqual(same(`guest ${CATS.id},guest ${DOGS.id}`))
  })

  it('are videos alone, with no picture but YouTube’s, and at most ten for each member', async () => {
    const { room, guest, lists } = await three()
    const say = (d: unknown) => room.say('other', JSON.stringify({ wt: 1, t: 'f', f: 'suggest', d }))
    for (const bad of [7, 'x', [], {}, { ...CATS, id: '../../evil' }, { ...CATS, id: 'https://a.b' }, { ...CATS, title: ' ' }, { ...CATS, title: 5 }]) say(bad)
    await pass()
    expect(lists()).toEqual(same(''))
    say({ ...CATS, title: 'x'.repeat(5_000), thumbnail: 'https://elsewhere.example/me.gif', durationSeconds: 'long' })
    await pass()
    expect(guest.suggest.list()).toEqual([{ id: CATS.id, title: 'x'.repeat(200), thumbnail: `https://i.ytimg.com/vi/${CATS.id}/hqdefault.jpg`, from: 'other' }])

    for (let index = 0; index < 12; index++) say({ id: `many${String(index).padStart(7, '0')}`, title: 'Many' })
    const asked = [...Array(12).keys()].map(index => guest.suggest.ask({ id: `more${String(index).padStart(7, '0')}`, title: 'More' }))
    expect(asked.filter(Boolean)).toHaveLength(10)
    await pass()
    expect(guest.list().filter(entry => entry.startsWith('other'))).toHaveLength(10)
    expect(guest.list()).toHaveLength(20)
  })
})
