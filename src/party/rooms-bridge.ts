import { startPlatform } from '../engine/platform'

/** Loads `@fkn/lib/rooms` after mounting the single broker frame shared with `@fkn/lib`. */
export const loadPartyRooms = async () => {
  await startPlatform()
  return import('@fkn/lib/rooms')
}
