import type { FunctionComponent } from 'preact'

import { EyeOff, Globe, Lock } from 'lucide-react'

// upstream's fixed ids, which the library aggregation does not list reliably
export { WATCH_LATER_ID } from '../player/watch-later'
export const LIKED_VIDEOS_ID = 'LL'

/** A playlist's page. A mix has none: it opens on `mixVideoId`, with itself beside it. */
export const playlistHrefFor = (playlistId: string, mixVideoId?: string | null) =>
  mixVideoId
    ? `/watch?${new URLSearchParams({ v: mixVideoId, list: playlistId })}`
    : `/playlist?list=${encodeURIComponent(playlistId)}`

export type PlaylistIcon = FunctionComponent<{ size?: number, strokeWidth?: number }>

export const privacyIcon = (privacy?: string | null): PlaylistIcon | undefined => {
  const value = privacy?.toUpperCase()
  if (value === 'PUBLIC') return Globe
  if (value === 'UNLISTED') return EyeOff
  if (value === 'PRIVATE') return Lock
  return undefined
}

export const restrictedPrivacyIcon = (privacy?: string | null) =>
  privacy?.toUpperCase() === 'PUBLIC' ? undefined : privacyIcon(privacy)
