import { readAuthSource, readAuthUser, readChannel, readSignedIn, usesOwnPlaylists } from '../engine/signed-in'

type Viewer = {
  /** Absent in an answer, which is one. */
  ready?: boolean
  signedIn: boolean
  handle?: string | null
  accounts: readonly { selected?: boolean | null, authUser?: string | null, brandPageId?: string | null }[]
}

/** Whose playlists are on screen while nobody is signed in to YouTube: FTube's own. */
export const OWN_VIEWER = 'ftube'

/** Ephemeral identity for private playlist reads and writes, including the selected brand channel. None while a sign-in to YouTube is missing its session. */
export const playlistViewer = (session: Viewer) => {
  if (session.ready === false) return undefined
  if (!session.signedIn) return usesOwnPlaylists() ? OWN_VIEWER : undefined
  const selected = session.accounts.find(account => account.selected)
  return JSON.stringify([session.handle, selected?.authUser, selected?.brandPageId])
}

/**
 * How a list of the viewer's playlists is read. FTube's own are read each time: it takes no request, and another tab or
 * device may have changed them.
 */
export const playlistPolicy = () => usesOwnPlaylists() ? 'network-only' as const : 'cache-first' as const

/** Detect a changed account even before the next Session result arrives. */
export const playlistAuthScope = () => JSON.stringify([readSignedIn(), readAuthSource(), readAuthUser(), readChannel()])

/** Only unabridged counts can confirm that all playlist entries were received. */
export const playlistCount = (text?: string | null) => {
  if (text && /^\s*no\s+videos?\s*$/iu.test(text)) return 0
  const count = text?.match(/^\D*?(\d{1,3}(?:[,.\s]\d{3})+|\d+)(?:\s+\D*)?$/u)
  return count ? Number(count[1]!.replace(/\D/g, '')) : undefined
}
