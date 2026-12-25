import type { StoredLastPlayer } from '../../src/engine/last-player'

import { LAST_PLAYER_KEY } from '../../src/engine/last-player'
import KNOWN from '../../src/frame/known-player.json' with { type: 'json' }
import { expect, test } from './test'

const DAY = 86_400_000
const FORTNIGHT = 14

test('a first video plays with a few parts of the player that FTube came with', { tag: '@youtube' }, async ({ page }) => {
  await page.goto('/watch?v=aqz-KE-bpKQ')
  await page.waitForFunction(() => performance.getEntriesByName('yt:first-frame').length, null, { timeout: 60_000 })
  const { playerId, signatureTimestamp } = KNOWN
  expect(JSON.parse((await page.evaluate(key => localStorage.getItem(key), LAST_PLAYER_KEY))!) as StoredLastPlayer).toMatchObject({ playerId, signatureTimestamp })
  // out of its whole file it is 180 KB
  const kept = await page.evaluate(id => new Promise<number>(resolve => {
    const opened = indexedDB.open('youtubei.js')
    opened.onsuccess = () => {
      const read = opened.result.transaction('kv-store').objectStore('kv-store').get(id)
      read.onsuccess = () => resolve((read.result as { v: ArrayBuffer }).v.byteLength)
    }
  }), playerId)
  expect(kept).toBeLessThan(30_000)
  expect(Date.now() / DAY - signatureTimestamp, 'the player is old: node scripts/known-player.mjs').toBeLessThan(FORTNIGHT)
})
