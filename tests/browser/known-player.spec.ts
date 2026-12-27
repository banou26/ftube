import type { StoredLastPlayer } from '../../src/engine/last-player'

import { LAST_PLAYER_KEY } from '../../src/engine/last-player'
import KNOWN from '../../src/frame/known-player.json' with { type: 'json' }
import { expect, test } from './test'

const DAY = 86_400_000
const FORTNIGHT = 14
const FIRST_PLAYER = 'test:first-player'

test('a first video starts with the bundled player and reaches the first frame', { tag: '@youtube' }, async ({ page }) => {
  // A playback restart can replace the saved player before the first frame. Record the first write, including a wrong one.
  await page.addInitScript(({ first, last }) => {
    if (window !== top || sessionStorage.getItem(first) !== null) return
    Storage.prototype.setItem = new Proxy(Reflect.get(Storage.prototype, 'setItem'), {
      apply(save, storage, args: [string, string]) {
        Reflect.apply(save, storage, args)
        if (storage !== localStorage || args[0] !== last) return
        Storage.prototype.setItem = save
        sessionStorage.setItem(first, args[1])
      },
    })
  }, { first: FIRST_PLAYER, last: LAST_PLAYER_KEY })
  await page.goto('/watch?v=jNQXAC9IVRw')
  await page.waitForFunction(() => performance.getEntriesByName('yt:first-frame').length, null, { timeout: 60_000 })
  const { playerId, signatureTimestamp } = KNOWN
  const first = await page.evaluate(key => sessionStorage.getItem(key), FIRST_PLAYER)
  expect(JSON.parse(first ?? 'null') as StoredLastPlayer | null).toMatchObject({ playerId, signatureTimestamp })
  // out of its whole file it is 180 KB
  const kept = await page.evaluate(id => new Promise<number>((resolve, reject) => {
    const opened = indexedDB.open('youtubei.js')
    opened.onerror = () => reject(opened.error)
    opened.onsuccess = () => {
      const db = opened.result
      if (!db.objectStoreNames.contains('kv-store')) {
        db.close()
        return resolve(0)
      }
      const read = db.transaction('kv-store').objectStore('kv-store').get(id)
      db.close()
      read.onerror = () => reject(read.error)
      read.onsuccess = () => resolve((read.result as { v?: ArrayBuffer } | undefined)?.v?.byteLength ?? 0)
    }
  }), playerId)
  expect(kept).toBeGreaterThan(0)
  expect(kept).toBeLessThan(30_000)
  expect(Date.now() / DAY - signatureTimestamp, 'the player is old: node scripts/known-player.mjs').toBeLessThan(FORTNIGHT)
})
