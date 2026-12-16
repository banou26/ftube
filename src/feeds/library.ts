import { isPastStreamVideo } from './filter'

export type LibraryKind = 'all' | 'videos' | 'live' | 'shorts'

type LibraryVideo = {
  isLive?: boolean | null
  isShort?: boolean | null
  wasLive?: boolean
  publishedText?: string | null
}

/** A replay belongs with live streams, even when its current badge no longer says Live. */
export const matchesLibraryKind = (video: LibraryVideo, kind: LibraryKind): boolean => {
  if (kind === 'all') return true
  if (video.isShort) return kind === 'shorts'
  if (video.isLive || video.wasLive || isPastStreamVideo(video)) return kind === 'live'
  return kind === 'videos'
}
