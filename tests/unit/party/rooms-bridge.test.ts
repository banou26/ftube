import { expect, it, vi } from 'vite-plus/test'

import { loadPartyRooms } from '../../../src/party/rooms-bridge'
import { createPartyStore } from '../../../src/party/store'
import { fakeRoom } from './fake-room'

const door = vi.hoisted(() => ({ rooms: undefined as unknown }))
vi.mock('../../../src/engine/platform', () => ({ startPlatform: async () => {} }))
vi.mock('@fkn/lib/rooms', () => ({ create: () => (door.rooms as { create: () => unknown }).create(), join: () => (door.rooms as { create: () => unknown }).create() }))

it('brings every message to the others as it was sent', async () => {
  const hub = fakeRoom()
  const sitDown = async (id: string) => {
    door.rooms = hub.rooms(id)
    return (await loadPartyRooms()).join(hub.invite)
  }
  const [host, guest] = [await sitDown('host'), await sitDown('guest')]
  const heard: string[] = []
  await host.on((event) => { if (event.type === 'message') heard.push((event as { message: { text: string } }).message.text) })
  const s = { paused: false, time: 12.5, rate: 1, at: 1_000 }
  const sent = [
    ...[null, { t: 'nav', path: '/watch?v=abc' }, { t: 'state', path: '/watch?v=abc', s }, { t: 'playback', s }, { t: 'place', videoId: 'abc', s }].map(d => ({ wt: 1, t: 'f', f: 'follow', d })),
    { wt: 1, t: 'f', f: 'chat', d: 'ready' },
    { wt: 1, t: 'pong', n: 3, at: 500, leader: 520 },
  ].map(frame => JSON.stringify(frame))
  for (const text of sent) await guest.send(text)
  expect(heard).toEqual(sent)
})

it('a friend who reopened an empty room gives the returning host moderation rights', async () => {
  const hub = fakeRoom()
  const seat = await hub.rooms('friend').create()
  const grant = vi.fn(async () => {})
  door.rooms = { create: async () => ({ ...seat, grant }) }
  const friend = createPartyStore(loadPartyRooms, null)
  try {
    await friend.join(hub.invite)
    expect(friend.isLeader()).toBe(true)
    const host = await hub.rooms('host').join(hub.invite)
    expect(grant).not.toHaveBeenCalled()
    await host.send(JSON.stringify({ wt: 1, t: 'leader.sync', owner: 'host', leaderId: 'host', sinceSeq: 0, guess: false }))
    expect(friend.leaderId()).toBe('host')
    expect(grant).toHaveBeenCalledWith('host', 'remove')
    expect(grant).toHaveBeenCalledWith('host', 'block')
  } finally {
    await friend.leave()
  }
})
