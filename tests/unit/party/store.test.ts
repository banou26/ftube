import type * as rooms from '@fkn/lib/rooms'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { Person, PresenceWire } from '../../../src/social'
import type { PartyMessage } from '../../../src/party/protocol'
import type { PartyMessageMeta, RoomsApi, SocialPresenceApi, StorageLike } from '../../../src/party/store'

import { decodePartyMessage, encodePartyMessage } from '../../../src/party/protocol'
import {
  CHAT_KEEP,
  CLOCK_SPACING_MS,
  createPartyStore,
  PARTY_NAME_KEY,
  PARTY_SESSION_KEY,
  STATE_HEARTBEAT_MS,
} from '../../../src/party/store'

type Listener = (event: rooms.RoomEvent) => void

const memoryStorage = (): StorageLike & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) },
    removeItem: (key) => { data.delete(key) },
  }
}

const createFakeHub = () => {
  const invite = `${'A'.repeat(43)}.https://youtube.fkn.app/room-1`
  const peers = new Map<string, { member: rooms.RoomMember, listener?: Listener, close: (end: rooms.RoomEnd) => void }>()
  let owner = ''
  const blocked = new Set<string>()
  const removed = vi.fn()
  const blockedFn = vi.fn()

  const connect = (id: string, isOwner: boolean): rooms.Room => {
    if (blocked.has(id)) {
      throw Object.assign(new Error('rooms: blocked'), { code: 'blocked' })
    }
    if (isOwner) owner = id
    const member = { id } as rooms.RoomMember
    const closed = Promise.withResolvers<rooms.RoomEnd>()
    const entry = { member, listener: undefined as Listener | undefined, close: closed.resolve }
    peers.set(id, entry)

    setTimeout(() => {
      if (!peers.has(id)) return
      for (const [peerId, peer] of peers) {
        if (peerId !== id) peer.listener?.({ type: 'joined', member })
      }
    }, 10)

    let seq = 0
    const leave = async (reason: rooms.RoomEnd['reason'] = 'left') => {
      if (!peers.has(id)) return
      peers.delete(id)
      for (const peer of peers.values()) {
        peer.listener?.({ type: 'left', id, reason: 'left' })
      }
      closed.resolve({ reason })
    }

    return {
      id: 'https://youtube.fkn.app/room-1',
      name: 'room-1',
      key: 'A'.repeat(43),
      invite,
      self: member,
      get owner() { return owner },
      claimed: false,
      mailbox: null,
      members: async () => [...peers.values()].map((peer) => peer.member),
      send: async (text: string): Promise<rooms.RoomSent> => {
        const message: rooms.RoomMessage = { seq: ++seq, from: id, at: Date.now(), text, envelope: null }
        for (const peer of peers.values()) {
          peer.listener?.({ type: 'message', message, replayed: false })
        }
        return { seq: message.seq, stored: false }
      },
      remove: async (targetId: string) => {
        removed(targetId)
        const target = peers.get(targetId)
        if (!target) return
        peers.delete(targetId)
        for (const peer of peers.values()) peer.listener?.({ type: 'left', id: targetId, reason: 'removed' })
        target.close({ reason: 'removed' })
      },
      block: async (targetId: string) => {
        blockedFn(targetId)
        blocked.add(targetId)
        const target = peers.get(targetId)
        if (!target) return
        peers.delete(targetId)
        for (const peer of peers.values()) peer.listener?.({ type: 'left', id: targetId, reason: 'blocked' })
        target.close({ reason: 'blocked' })
      },
      on: async (listener: Listener) => {
        entry.listener = listener
        return () => {
          if (entry.listener === listener) entry.listener = undefined
        }
      },
      leave: () => leave('left'),
      closed: closed.promise,
    } as unknown as rooms.Room
  }

  const apiFor = (id: string): RoomsApi => ({
    create: async () => connect(id, true),
    join: async (wanted: string) => {
      if (wanted !== invite || !owner) throw Object.assign(new Error('rooms: not found'), { code: 'not-found' })
      return connect(id, false)
    },
  })

  return { invite, apiFor, removed, blockedFn }
}

describe('createPartyStore', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-22T00:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads @fkn/lib/rooms lazily only when a party starts or joins', async () => {
    const hub = createFakeHub()
    const loader = vi.fn(async () => hub.apiFor('host-1'))
    const store = createPartyStore(loader, memoryStorage())
    expect(loader).not.toHaveBeenCalled()
    await store.create()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(store.getState()).toMatchObject({ status: 'active', role: 'host', members: 1 })
    await store.leave()
  })

  it('syncs location, playback heartbeats, clock offset, chat, names, and drops guest steering', async () => {
    const hub = createFakeHub()
    const hostStorage = memoryStorage()
    const guestStorage = memoryStorage()
    const host = createPartyStore(async () => hub.apiFor('host-1'), hostStorage)
    const guest = createPartyStore(async () => hub.apiFor('guest-1'), guestStorage)

    host.setLocation('/watch?v=dQw4w9WgXcQ')
    host.setPlayback({ paused: false, time: 30, rate: 1, at: Date.now() })
    host.setName('HostUser')
    await host.create()
    expect(hostStorage.data.get(PARTY_SESSION_KEY)).toBe(hub.invite)
    expect(hostStorage.data.get(PARTY_NAME_KEY)).toBe('HostUser')

    const guestHeard: Array<{ message: PartyMessage, meta: PartyMessageMeta }> = []
    guest.onMessage((message, meta) => guestHeard.push({ message, meta }))

    await guest.join(hub.invite)
    await vi.advanceTimersByTimeAsync(20)
    expect(guest.getState()).toMatchObject({ status: 'active', role: 'guest', members: 2 })
    expect(host.getState()).toMatchObject({ status: 'active', role: 'host', members: 2 })

    // Host sent state snapshot to the joiner with location + playback (advanced by the 10 ms join delay).
    expect(guest.hostPath()).toBe('/watch?v=dQw4w9WgXcQ')
    expect(guest.hostPlayback()).toMatchObject({ path: '/watch?v=dQw4w9WgXcQ', state: { paused: false, rate: 1 } })
    expect(guest.hostPlayback()?.state.time).toBeCloseTo(30.01, 2)
    expect(guest.nameOf('host-1')).toBe('HostUser')

    // Guest clock sync runs on join and measures host offset via ping/pong.
    await vi.advanceTimersByTimeAsync(CLOCK_SPACING_MS * 2)
    expect(guest.hostClock()).toMatchObject({ rtt: 0, offset: 0 })

    // Guest attempts to send host-only steering are blocked locally.
    guest.send({ t: 'nav', path: '/results?search_query=hack' })
    expect(guest.hostPath()).toBe('/watch?v=dQw4w9WgXcQ')

    // Even if a spoofed host-only frame arrives from another guest, it is dropped on receipt.
    const guest2 = createPartyStore(async () => hub.apiFor('guest-2'), memoryStorage())
    await guest2.join(hub.invite)
    const spoofed = encodePartyMessage({ t: 'nav', path: '/results?search_query=spoof' })
    await (await hub.apiFor('guest-2').join(hub.invite)).send(spoofed)
    expect(guest.hostPath()).toBe('/watch?v=dQw4w9WgXcQ')

    // Chat round-trips to both host and guest with sender names.
    guest.setName('GuestUser')
    guest.send({ t: 'chat', text: 'hello everyone' })
    expect(host.chat().at(-1)).toMatchObject({ from: 'guest-1', self: false, name: 'GuestUser', text: 'hello everyone' })
    expect(guest.chat().at(-1)).toMatchObject({ from: 'guest-1', self: true, name: 'GuestUser', text: 'hello everyone' })

    // Heartbeat advances playing time by 10 seconds.
    const before = guestHeard.length
    await vi.advanceTimersByTimeAsync(STATE_HEARTBEAT_MS)
    const beat = guestHeard.slice(before).findLast((entry) => entry.message.t === 'state')?.message
    expect(beat).toMatchObject({ t: 'state', path: '/watch?v=dQw4w9WgXcQ' })
    if (beat?.t === 'state') expect(beat.s?.time).toBeGreaterThanOrEqual(40)

    // Replay / Catch up re-enables following and replays with replayed: true.
    guest.setFollowing(false)
    expect(guest.following()).toBe(false)
    const preReplay = guestHeard.length
    guest.replay()
    expect(guest.following()).toBe(true)
    expect(guestHeard.slice(preReplay).some((entry) => entry.meta.replayed && entry.message.t === 'state')).toBe(true)

    // Roster reports host/self/name accurately.
    const roster = await host.roster()
    expect(roster.find((m) => m.id === 'host-1')).toMatchObject({ host: true, self: true, name: 'HostUser' })
    expect(roster.find((m) => m.id === 'guest-1')).toMatchObject({ host: false, self: false, name: 'GuestUser' })

    await host.leave()
    await guest.leave()
    await guest2.leave()
  })

  it('caps chat history at CHAT_KEEP lines', async () => {
    const hub = createFakeHub()
    const host = createPartyStore(async () => hub.apiFor('host-1'), memoryStorage())
    await host.create()
    for (let index = 0; index < CHAT_KEEP + 25; index++) {
      host.send({ t: 'chat', text: `line ${index}` })
    }
    expect(host.chat()).toHaveLength(CHAT_KEEP)
    expect(host.chat()[0]?.text).toBe('line 25')
    expect(host.chat().at(-1)?.text).toBe(`line ${CHAT_KEEP + 24}`)
    await host.leave()
  })

  it('supports host kick and ban, ignores guest moderation, and ends guests when host leaves', async () => {
    const hub = createFakeHub()
    const host = createPartyStore(async () => hub.apiFor('host-1'), memoryStorage())
    const guest1 = createPartyStore(async () => hub.apiFor('guest-1'), memoryStorage())
    const guest2 = createPartyStore(async () => hub.apiFor('guest-2'), memoryStorage())
    await host.create()
    await guest1.join(hub.invite)
    await guest2.join(hub.invite)

    // Guest cannot kick the host.
    await guest1.kick('host-1')
    expect(hub.removed).not.toHaveBeenCalled()

    // Host kicks guest-1.
    await host.kick('guest-1')
    await vi.waitFor(() => expect(guest1.getState()).toStrictEqual({ status: 'ended', reason: 'removed' }))

    // Host bans guest-2.
    await host.ban('guest-2')
    await vi.waitFor(() => expect(guest2.getState()).toStrictEqual({ status: 'ended', reason: 'blocked' }))

    // A fresh guest sees host-left when host leaves.
    const guest3 = createPartyStore(async () => hub.apiFor('guest-3'), memoryStorage())
    await guest3.join(hub.invite)
    await host.leave()
    await vi.waitFor(() => expect(guest3.getState()).toStrictEqual({ status: 'ended', reason: 'host-left' }))
  })

  it('resumes a stored invite and quietly returns to idle when an old room expired', async () => {
    const hub = createFakeHub()
    const storage = memoryStorage()
    storage.setItem(PARTY_SESSION_KEY, hub.invite)
    const store = createPartyStore(async () => hub.apiFor('guest-1'), storage)
    // No host created yet -> not-found -> silent idle on resume.
    await store.resume()
    expect(store.getState()).toStrictEqual({ status: 'idle' })
    expect(storage.data.has(PARTY_SESSION_KEY)).toBe(false)

    // With an active host, resume joins the room.
    const host = createPartyStore(async () => hub.apiFor('host-1'), memoryStorage())
    await host.create()
    storage.setItem(PARTY_SESSION_KEY, hub.invite)
    await store.resume()
    expect(store.getState()).toMatchObject({ status: 'active', role: 'guest' })
    await host.leave()
    await store.leave()
  })

  const person = (over: Partial<Person> = {}): Person => ({
    name: 'alice',
    displayName: 'Alice',
    friend: false,
    picture: 'blob:https://youtube.fkn.app/0b6c7e1a-1f4e-4c55-9a1e-1d2f3a4b5c6d',
    ...over,
  })

  // `social.presence` as the party store reaches it: each presence opened, over which room and wire, the people Social
  // proves in it (`prove`), told to its listeners, and how many times it was ended. `hold` keeps the library loading.
  const createFakeSocial = (hold = false) => {
    const release = Promise.withResolvers<void>()
    if (!hold) release.resolve()
    let loads = 0
    const opened: {
      room: rooms.Room
      wire: PresenceWire
      people: Map<string, Person>
      listeners: Set<() => void>
      ended: number
    }[] = []
    const api: SocialPresenceApi = async () => {
      loads += 1
      await release.promise
      return {
        presence: (room, wire) => {
          const entry = { room, wire, people: new Map<string, Person>(), listeners: new Set<() => void>(), ended: 0 }
          opened.push(entry)
          const of = (memberId: string) => ({ memberId, self: memberId === room.self.id, person: entry.people.get(memberId) ?? null })
          return {
            of,
            list: () => [...entry.people.keys()].sort().map(of),
            on: (listener) => {
              entry.listeners.add(listener)
              return () => {
                entry.listeners.delete(listener)
              }
            },
            end: () => {
              entry.ended += 1
            },
          }
        },
      }
    }
    const prove = (memberId: string, proved: Person | null, index = opened.length - 1) => {
      const entry = opened[index]!
      if (proved) entry.people.set(memberId, proved)
      else entry.people.delete(memberId)
      for (const listener of entry.listeners) listener()
    }
    return { api, opened, prove, loads: () => loads, finishLoad: () => release.resolve() }
  }

  // Mutation: forward Social's frames to presence by hand, or keep a whois of the store's own, and frames reach presence
  // twice or a frame the library never asked for goes on the room.
  it('hands social.presence the room itself, its frames wrapped in the party messages, and sends no Social frame of its own', async () => {
    const hub = createFakeHub()
    const social = createFakeSocial()
    const host = createPartyStore(async () => hub.apiFor('host-1'), memoryStorage())
    const guest = createPartyStore(async () => hub.apiFor('guest-1'), memoryStorage(), social.api)
    const onPresence = vi.fn()
    guest.onPresence(onPresence)
    const guestMessages: PartyMessage['t'][] = []
    guest.onMessage((message) => guestMessages.push(message.t))

    await host.create()
    // every Social frame that goes on the room, as a member reading it raw hears them
    const onRoom: string[] = []
    const watcher = await hub.apiFor('watcher').join(hub.invite)
    await watcher.on((event) => {
      if (event.type !== 'message') return
      const message = decodePartyMessage(event.message.text)
      if (message?.t === 'social') onRoom.push(message.p)
    })
    await guest.join(hub.invite)
    await vi.advanceTimersByTimeAsync(20)

    expect(social.opened).toHaveLength(1)
    const [{ room, wire }] = social.opened as [typeof social.opened[number]]
    expect([room.id, room.self.id]).toEqual(['https://youtube.fkn.app/room-1', 'guest-1'])
    expect(onPresence).toHaveBeenCalled()

    const frame = '{"t":"social.hello","v":2}'
    expect(wire.wrap(frame)).toBe(encodePartyMessage({ t: 'social', p: frame }))
    expect(wire.unwrap(wire.wrap(frame))).toBe(frame)
    expect(wire.unwrap(encodePartyMessage({ t: 'chat', text: 'hi' }))).toBeNull()
    expect(wire.unwrap('not json')).toBeNull()

    // what presence sends goes on the room as it is, the one Social frame there, and no store reads it as a party message
    await room.send(wire.wrap(frame))
    host.send({ t: 'chat', text: 'hi' })
    expect(onRoom).toEqual([frame])
    expect(guestMessages).toContain('chat')
    expect(guestMessages).not.toContain('social')
    expect(social.loads()).toBe(1)

    await watcher.leave()
    await guest.leave()
    await host.leave()
  })

  it("prefers what Social calls a member, then the party name they gave, and updates chat as Social proves them", async () => {
    const hub = createFakeHub()
    const social = createFakeSocial()
    const host = createPartyStore(async () => hub.apiFor('host-1'), memoryStorage(), social.api)
    const ann = createPartyStore(async () => hub.apiFor('ann'), memoryStorage())
    const raw = createPartyStore(async () => hub.apiFor('raw'), memoryStorage())

    host.setName('FallbackHost')
    await host.create()
    await ann.join(hub.invite)
    await raw.join(hub.invite)
    ann.setName('AnnParty')
    await vi.advanceTimersByTimeAsync(20)

    ann.send({ t: 'chat', text: 'earlier' })
    expect(host.chat()[0]?.name).toBe('AnnParty')
    expect(host.nameOf('host-1')).toBe('FallbackHost')

    const onPresence = vi.fn()
    host.onPresence(onPresence)
    social.prove('host-1', person({ name: 'hosthandle', displayName: 'Bestie', friend: true }))
    social.prove('ann', person({ name: 'annhandle', displayName: 'AnnDisplay' }))
    expect(onPresence).toHaveBeenCalledTimes(2)

    expect(host.nameOf('host-1')).toBe('Bestie')
    expect(host.nameOf('ann')).toBe('AnnDisplay')
    expect(host.nameOf('raw')).toBeUndefined()
    expect(host.chat()[0]?.name).toBe('AnnDisplay')
    expect(host.personOf('ann')).toMatchObject({ name: 'annhandle', friend: false })
    expect(host.personOf('host-1')?.friend).toBe(true)
    expect(host.personOf('raw')).toBeUndefined()

    const roster = await host.roster()
    expect(roster.find((m) => m.id === 'ann')).toStrictEqual({ id: 'ann', name: 'AnnDisplay', host: false, self: false })
    expect(roster.find((m) => m.id === 'raw')).toStrictEqual({ id: 'raw', name: undefined, host: false, self: false })

    // a person Social no longer proves goes back to the name given to the party
    social.prove('ann', null)
    expect(host.nameOf('ann')).toBe('AnnParty')

    await raw.leave()
    await ann.leave()
    await host.leave()
  })

  it('ends presence when the party ends, and opens none for a room left before Social loaded', async () => {
    const hub = createFakeHub()
    const social = createFakeSocial()
    const host = createPartyStore(async () => hub.apiFor('host-1'), memoryStorage(), social.api)
    await host.create()
    await vi.advanceTimersByTimeAsync(20)
    expect(social.opened.map((entry) => entry.ended)).toEqual([0])
    await host.leave()
    expect(social.opened.map((entry) => entry.ended)).toEqual([1])
    expect(host.personOf('host-1')).toBeUndefined()

    const slow = createFakeSocial(true)
    const slowHost = createPartyStore(async () => hub.apiFor('host-1'), memoryStorage(), slow.api)
    await slowHost.create()
    await slowHost.leave()
    slow.finishLoad()
    await vi.advanceTimersByTimeAsync(20)
    expect(slow.loads()).toBe(1)
    expect(slow.opened).toEqual([])
  })

  it('ends the presence of a room it switches away from, and opens one over the next room', async () => {
    const closed = [Promise.withResolvers<rooms.RoomEnd>(), Promise.withResolvers<rooms.RoomEnd>()]
    const makeRoom = (index: number, roomId: string, selfId: string): rooms.Room => ({
      id: roomId,
      name: 'custom',
      key: 'A'.repeat(43),
      invite: `${'A'.repeat(43)}.${roomId}`,
      self: { id: selfId } as rooms.RoomMember,
      owner: selfId,
      claimed: false,
      mailbox: null,
      members: async () => [{ id: selfId }] as rooms.RoomMember[],
      send: async () => ({ seq: 1, stored: false }),
      remove: async () => {},
      block: async () => {},
      on: async () => () => {},
      leave: async () => { closed[index]!.resolve({ reason: 'left' }) },
      closed: closed[index]!.promise,
    } as unknown as rooms.Room)

    const social = createFakeSocial()
    const store = createPartyStore(async () => ({
      create: async () => makeRoom(1, 'https://youtube.fkn.app/second', 'self-2'),
      join: async () => makeRoom(0, 'https://youtube.fkn.app/first', 'self-1'),
    }), memoryStorage(), social.api)

    await store.join('first')
    await vi.advanceTimersByTimeAsync(20)
    await store.create()
    await vi.advanceTimersByTimeAsync(20)
    expect(social.opened.map((entry) => [entry.room.id, entry.ended])).toEqual([
      ['https://youtube.fkn.app/first', 1],
      ['https://youtube.fkn.app/second', 0],
    ])
    await store.leave()
  })

  it('tracks sharedVideoId across host navigation, guest miniplayer docking, and room leave', async () => {
    const hub = createFakeHub()
    const host = createPartyStore(async () => hub.apiFor('host-1'), memoryStorage())
    const guest = createPartyStore(async () => hub.apiFor('guest-1'), memoryStorage())

    host.setLocation('/')
    await host.create()
    expect(host.sharedVideoId()).toBeUndefined()

    await guest.join(hub.invite)
    await vi.advanceTimersByTimeAsync(20)
    expect(guest.sharedVideoId()).toBeUndefined()

    host.setLocation('/watch?v=shared-123')
    host.send({ t: 'nav', path: '/watch?v=shared-123' })
    expect(host.sharedVideoId()).toBe('shared-123')
    expect(guest.sharedVideoId()).toBe('shared-123')

    // Docking to another route preserves the current sharedVideoId until a new watch route plays, host switches to Shorts, or party ends.
    host.setLocation('/settings')
    host.send({ t: 'nav', path: '/settings' })
    expect(host.sharedVideoId()).toBe('shared-123')
    expect(guest.sharedVideoId()).toBe('shared-123')

    host.setLocation('/shorts/short-1')
    host.send({ t: 'nav', path: '/shorts/short-1' })
    expect(host.sharedVideoId()).toBeUndefined()
    expect(guest.sharedVideoId()).toBeUndefined()

    host.setLocation('/watch?v=shared-456')
    host.send({ t: 'nav', path: '/watch?v=shared-456' })
    expect(host.sharedVideoId()).toBe('shared-456')
    expect(guest.sharedVideoId()).toBe('shared-456')

    await host.leave()
    await vi.advanceTimersByTimeAsync(20)
    expect(host.sharedVideoId()).toBeUndefined()
    expect(guest.sharedVideoId()).toBeUndefined()
  })
})
