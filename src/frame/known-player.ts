import type { Types } from 'youtubei.js/web'

import { Player } from 'youtubei.js/web'

import { isYoung, lastPlayerClearRevision } from '../engine/last-player'
import KNOWN from './known-player.json'

type Piece = string | [part: number, from: number, to: number]

/** The player that this release of FTube came with, while YouTube is sure to take it and until it refused one here. */
export const knownPlayer = () =>
  lastPlayerClearRevision() === 0 && isYoung(KNOWN.signatureTimestamp) ? KNOWN : undefined

/**
 * That player, if `playerId` is its id: from the parts of YouTube's file that sign a video's address
 * (scripts/known-player.mjs), 175 KB instead of 900 and nothing to search. Throws where YouTube gives others.
 */
export const loadKnownPlayer = async (playerId: string, fetch: typeof globalThis.fetch, cache: Types.ICache) => {
  if (playerId !== KNOWN.playerId) return undefined
  const kept = await Player.fromCache(cache, playerId)
  if (kept) return kept
  const parts = await Promise.all(KNOWN.parts.map(async ([from, to]) => {
    // the relay asks for the packed file otherwise, where the places are others
    const response = await fetch(KNOWN.file, { headers: { range: `bytes=${from}-${to! - 1}`, 'accept-encoding': 'identity' } })
    return response.text()
  }))
  const output = (KNOWN.code as Piece[])
    .map(piece => typeof piece === 'string' ? piece : parts[piece[0]]!.slice(piece[1], piece[2]))
    .join('')
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(output))
  if (btoa(String.fromCharCode(...new Uint8Array(hash))) !== KNOWN.hash) throw new Error("youtube: these are not the player's parts")
  return Player.fromSource(playerId, { cache, signature_timestamp: KNOWN.signatureTimestamp, data: { output, exported: ['nsigFunction'] } })
}
