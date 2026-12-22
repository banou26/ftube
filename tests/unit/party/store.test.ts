import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { createPartyStore, PARTY_NAME_KEY, PARTY_SESSION_KEY } from '../../../src/party/store'
import { fakeRoom } from './fake-room'

const memory = () => {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  }
}

const pass = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms)

describe('FTube’s party', () => {
  beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
  afterEach(() => { vi.useRealTimers() })

  it('comes back after a reload, under the keys every version of FTube used, and is over once left', async () => {
    const room = fakeRoom()
    const storage = memory()
    const rooms = vi.fn(async () => room.rooms('host'))
    const host = createPartyStore(rooms, storage)
    expect(rooms).not.toHaveBeenCalled()
    host.setName('  DJ   Host ')
    await host.create()
    await pass()
    expect(Object.fromEntries(storage.data)).toEqual({ [PARTY_SESSION_KEY]: room.invite, [PARTY_NAME_KEY]: 'DJ Host' })
    expect([PARTY_SESSION_KEY, PARTY_NAME_KEY]).toEqual(['yt-client:party-invite', 'yt-client:party-name'])

    const reloaded = createPartyStore(rooms, storage)
    await reloaded.resume()
    await pass()
    expect(reloaded.getState()).toMatchObject({ status: 'active', isOwner: true, isLeader: true })
    await reloaded.leave()
    expect(storage.data.has(PARTY_SESSION_KEY)).toBe(false)
  })

  it('ends for everybody when the host leaves, and only for a guest who leaves', async () => {
    const room = fakeRoom()
    const [host, guest, third] = ['host', 'guest', 'third'].map(id => createPartyStore(room.rooms(id), null)) as [ReturnType<typeof createPartyStore>, ReturnType<typeof createPartyStore>, ReturnType<typeof createPartyStore>]
    await host.create()
    await guest.join(room.invite)
    await third.join(room.invite)
    await pass()
    host.chat.send('hello')
    host.follow.setPage('/shorts')
    await pass()
    expect(guest.chat.lines().map(({ text, self }) => [text, self])).toEqual([['hello', false]])
    await third.leave()
    await pass()
    expect(host.getState()).toMatchObject({ status: 'active', members: ['guest', 'host'] })
    await host.leave()
    await pass()
    expect(guest.getState()).toEqual({ status: 'ended', reason: 'owner-left' })
    expect(guest.chat.lines()).toEqual([])
  })
})
