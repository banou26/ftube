import type { RoomLike, RoomsApi } from '@banou/watch-together'
import type { RoomsApi as OldRoomsApi } from '../../../src/party/store'

import { createParty } from '@banou/watch-together'
import { chatFeature } from '@banou/watch-together/chat'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { followFeature } from '../../../src/party/follow'
import { read, write } from '../../../src/party/legacy-wire'
import { decodePartyMessage } from '../../../src/party/protocol'
import { createPartyStore } from '../../../src/party/store'
import { fakeRoom } from './fake-room'

const player = { paused: false, time: 12.5, rate: 1.5, at: 1_000 }
const follow = (d: unknown) => ({ wt: 1, t: 'f', f: 'follow', d })

describe('the messages from before the shared library', () => {
  it.each([
    ['nav', { t: 'nav', path: '/watch?v=abc' }, follow({ t: 'nav', path: '/watch?v=abc' })],
    ['playback', { t: 'playback', s: player }, follow({ t: 'playback', s: player })],
    ['state', { t: 'state', path: '/watch?v=abc', s: player }, follow({ t: 'state', path: '/watch?v=abc', s: player })],
    ['chat', { t: 'chat', text: 'ready' }, { wt: 1, t: 'f', f: 'chat', d: 'ready' }],
    ['name', { t: 'name', name: 'Sam' }, { wt: 1, t: 'name', name: 'Sam' }],
    ['social', { t: 'social', p: '{"t":"social.hello","v":1}' }, { wt: 1, t: 'social', p: '{"t":"social.hello","v":1}' }],
    ['ping', { t: 'ping', n: 3, at: 500 }, { wt: 1, t: 'ping', n: 3, at: 500 }],
    ['pong', { t: 'pong', n: 3, at: 500, host: 520 }, { wt: 1, t: 'pong', n: 3, at: 500, leader: 520 }],
  ])('carries %s both ways', (_kind, old, frame) => {
    expect(JSON.parse(read(JSON.stringify(old)))).toMatchObject(frame)
    // an old tab reads it, and a new one gets the library's frame back
    expect(decodePartyMessage(write(JSON.stringify(frame)))).toEqual(old)
    expect(JSON.parse(read(write(JSON.stringify(frame))))).toMatchObject(frame)
  })

  it('leaves everything else alone', () => {
    for (const text of ['not json', '3', 'null', '{"t":"later"}', '{"wt":1,"t":"leader","to":"a"}', '{"wt":1,"t":"f","f":"queue","d":{"t":"nav"}}', '{"wt":1,"t":"f","f":"follow","d":null}']) {
      expect([read(text), write(text)]).toEqual([text, text])
    }
  })

  describe('a tab from before beside a new one', () => {
    beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
    afterEach(() => { vi.useRealTimers() })
    const pass = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms)

    const newTab = (room: ReturnType<typeof fakeRoom>, id: string) => {
      const wrap = (inner: RoomLike): RoomLike => ({
        ...inner,
        send: text => inner.send(write(text)),
        on: listener => inner.on(event => listener(event.type === 'message' && 'message' in event ? { ...event, message: { ...event.message, text: read(event.message.text) } } : event)),
      })
      const { create, join } = room.rooms(id)
      const rooms: RoomsApi = { create: async () => wrap(await create()), join: async invite => wrap(await join(invite)) }
      const party = createParty({ rooms, storage: null, onOwnerLeave: 'end' })
      const [follows, chat] = [party.use(followFeature).api, party.use(chatFeature()).api]
      const went: string[] = []
      follows.onPage(path => went.push(path))
      return { party, follows, chat, went }
    }
    const oldTab = (room: ReturnType<typeof fakeRoom>, id: string) => {
      const store = createPartyStore(async () => room.rooms(id) as unknown as OldRoomsApi, undefined)
      const pages: string[] = []
      store.onMessage((message) => { if (message.t === 'nav' || message.t === 'state') pages.push(message.path) })
      return { store, pages }
    }

    it('follows an old host', async () => {
      const room = fakeRoom()
      const host = oldTab(room, 'host')
      const guest = newTab(room, 'guest')
      host.store.setLocation('/watch?v=abc')
      await host.store.create()
      await guest.party.join(room.invite)
      await pass(12_000)
      expect(guest.went).toEqual(['/watch?v=abc'])
      host.store.send({ t: 'playback', s: { paused: true, time: 30, rate: 1, at: Date.now() } })
      host.store.send({ t: 'chat', text: 'hello' })
      host.store.send({ t: 'nav', path: '/shorts' })
      await pass()
      expect(guest.went).toEqual(['/watch?v=abc', '/shorts'])
      expect(guest.chat.lines().map(line => line.text)).toEqual(['hello'])
      expect(guest.party.leaderClock()?.offset).toBe(0)
      await host.store.leave()
      await pass()
      expect(guest.party.getState()).toMatchObject({ status: 'ended', reason: 'owner-left' })
    })

    it('leads an old guest', async () => {
      const room = fakeRoom()
      const host = newTab(room, 'host')
      const guest = oldTab(room, 'guest')
      host.follows.setPage('/watch?v=abc')
      host.follows.setPlayer({ paused: true, time: 30, rate: 1, at: Date.now() })
      await host.party.create()
      await guest.store.join(room.invite)
      await pass(3_000)
      expect(guest.pages).toEqual(['/watch?v=abc'])
      expect(guest.store.hostPlayback()).toMatchObject({ path: '/watch?v=abc', state: { paused: true, time: 30 } })
      expect(guest.store.hostClock()?.offset).toBe(0)
      host.follows.setPage('/shorts')
      guest.store.send({ t: 'chat', text: 'hi' })
      host.chat.send('welcome')
      await pass()
      expect(guest.pages).toEqual(['/watch?v=abc', '/shorts'])
      expect(guest.store.chat().map(line => line.text)).toEqual(['hi', 'welcome'])
      expect(host.chat.lines().map(line => line.text)).toEqual(['hi', 'welcome'])
      await host.party.leave()
      await pass()
      expect(guest.store.getState()).toMatchObject({ status: 'ended', reason: 'host-left' })
    })
  })
})
