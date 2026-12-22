import type { RoomLike, RoomsApi } from '@banou/watch-together'

import { startPlatform } from '../engine/platform'
import { read, write } from './legacy-wire'

/** The room, speaking to tabs from before the shared library as well. */
const bridged = (room: RoomLike): RoomLike => new Proxy(room, {
  get: (target, key) => {
    if (key === 'send') return (text: string) => target.send(write(text))
    if (key === 'on') {
      return (listener: Parameters<RoomLike['on']>[0]) => target.on(event =>
        listener('message' in event && event.type === 'message' ? { ...event, message: { ...event.message, text: read(event.message.text) } } : event))
    }
    const value: unknown = Reflect.get(target, key, target)
    return typeof value === 'function' ? value.bind(target) as unknown : value
  },
})

/** Loads `@fkn/lib/rooms` after mounting the single broker frame shared with `@fkn/lib`. */
export const loadPartyRooms = async (): Promise<RoomsApi> => {
  await startPlatform()
  const rooms = await import('@fkn/lib/rooms')
  return {
    create: async () => bridged(await rooms.create()),
    join: async invite => bridged(await rooms.join(invite)),
  }
}
