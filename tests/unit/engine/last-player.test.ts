import { afterEach, expect, it, vi } from 'vite-plus/test'

import { readLastPlayer, writeLastPlayer } from '../../../src/engine/last-player'

const DAY = 86_400_000
const PLAYER = { playerId: '4c4e7363', signatureTimestamp: 20810, directSafe: false }

afterEach(() => vi.unstubAllGlobals())

it("keeps a player for 21 days from its own day, whenever it was loaded, and not where this computer's clock is far off", () => {
  let stored = ''
  vi.stubGlobal('localStorage', { getItem: () => stored, setItem: (_: string, value: string) => { stored = value } })
  writeLastPlayer(PLAYER.playerId, PLAYER.signatureTimestamp, PLAYER.directSafe)
  const after = (days: number) => readLastPlayer(() => (PLAYER.signatureTimestamp + days) * DAY)
  expect(after(0)).toEqual(PLAYER)
  expect(after(20.9)).toEqual(PLAYER)
  expect(after(21)).toBeUndefined()
  expect(after(-365)).toBeUndefined()
})
