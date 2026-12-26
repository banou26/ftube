import type { Types } from 'youtubei.js/web'

import { Player } from 'youtubei.js/web'

import { bringFile } from '../engine/line'
import workerUrl from './player.worker?worker&url'

/** What `Player.create` does, with the search through YouTube's program in a worker of its own (./player.worker.ts). */
export const searchPlayer = async (playerId: string, fetch: typeof globalThis.fetch, cache: Types.ICache) => {
  const kept = await Player.fromCache(cache, playerId)
  if (kept) return kept
  const [program] = await Promise.all([
    fetch(`https://www.youtube.com/s/player/${playerId}/player_es6.vflset/en_US/base.js`)
      .then(response => response.ok ? response.text() : Promise.reject(new Error(`youtube: no player program, ${response.status}`))),
    bringFile(workerUrl),
  ])
  const worker = new Worker(workerUrl, { type: 'module' })
  const data = await new Promise<Types.BuildScriptResult>((resolve, reject) => {
    worker.onmessage = event => resolve(event.data as Types.BuildScriptResult)
    worker.onerror = reject
    worker.postMessage(program)
  }).finally(() => worker.terminate())
  return Player.fromSource(playerId, { cache, signature_timestamp: Number(data.exportedRawValues?.signatureTimestampVar) || 0, data })
}
