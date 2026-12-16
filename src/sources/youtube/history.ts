import type { SourceVideo } from '../types'

import { normalizeFeedVideo, normalizeLockupVideo, normalizeShortsLockup } from './normalize'

/** Keep Shorts nested inside a watch day's reel shelf in that day. */
export const historyVideos = (nodes?: Iterable<unknown>): SourceVideo[] => {
  const videos: SourceVideo[] = []
  for (const item of nodes ?? []) {
    const node = item as { type?: string, items?: Iterable<unknown> } | undefined
    if (!node) continue
    if (node.type === 'ReelShelf') {
      videos.push(...historyVideos(node.items))
      continue
    }
    const video = node.type === 'ShortsLockupView'
      ? normalizeShortsLockup(node)
      : normalizeFeedVideo(node) ?? normalizeLockupVideo(node)
    if (video) videos.push(node.type === 'ReelItem' ? { ...video, isShort: true } : video)
  }
  return videos
}
