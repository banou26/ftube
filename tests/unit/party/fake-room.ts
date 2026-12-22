import type { RoomEventLike, RoomLike, RoomsApi } from '@banou/watch-together'

type Seat = { listeners: Set<(event: RoomEventLike) => void>, close: (end: { reason: string }) => void }

/** One room in memory, as FKN's rooms run it: one order for everybody, and a member hears its own messages too. */
export const fakeRoom = () => {
  const seats = new Map<string, Seat>()
  const sent: { from: string, text: string }[] = []
  const invite = `${'k'.repeat(43)}.https://ftube.example/room-1`
  let owner = ''
  let seq = 0
  const tell = (event: RoomEventLike, except?: string) => queueMicrotask(() => {
    for (const [id, { listeners }] of seats) if (id !== except) for (const listener of listeners) listener(event)
  })
  const say = (from: string, text: string) => {
    sent.push({ from, text })
    tell({ type: 'message', message: { seq: ++seq, from, at: Date.now(), text }, replayed: false })
  }
  const leave = (id: string, reason: string) => {
    const seat = seats.get(id)
    if (!seats.delete(id)) return
    seat!.close({ reason })
    tell({ type: 'left', id })
  }
  const sit = (id: string): RoomLike => {
    owner ||= id
    const listeners: Seat['listeners'] = new Set()
    const { promise: closed, resolve: close } = Promise.withResolvers<{ reason: string }>()
    seats.set(id, { listeners, close })
    const self = (id: string) => ({ id, maxMessageBytes: 262_144, permissions: { remove: id === owner, block: id === owner } })
    tell({ type: 'joined', member: { id } }, id)
    return {
      id: 'https://ftube.example/room-1', invite, self: self(id), owner, closed,
      members: async () => [...seats.keys()].map(self),
      send: async text => say(id, text),
      remove: async target => leave(target, 'removed'),
      block: async target => leave(target, 'blocked'),
      on: async (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      leave: async () => leave(id, 'left'),
    }
  }
  return {
    invite, sent, say, leave,
    /** The connection of `id` is back after it was down. */
    rejoin: (id: string) => { for (const listener of seats.get(id)!.listeners) listener({ type: 'rejoined' }) },
    rooms: (id: string): RoomsApi => ({ create: async () => sit(id), join: async () => sit(id) }),
  }
}
