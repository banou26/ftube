import { readAuthSource, readAuthUser, readChannel, readSignedIn } from '../engine/signed-in'

type Viewer = {
  signedIn: boolean
  handle?: string | null
  accounts: readonly { selected?: boolean | null, authUser?: string | null, brandPageId?: string | null }[]
}

/** Ephemeral identity for private playlist reads and writes, including the selected brand channel. */
export const playlistViewer = (session: Viewer) => {
  if (!session.signedIn) return undefined
  const selected = session.accounts.find(account => account.selected)
  return JSON.stringify([session.handle, selected?.authUser, selected?.brandPageId])
}

/** Detect a changed account even before the next Session result arrives. */
export const playlistAuthScope = () => JSON.stringify([readSignedIn(), readAuthSource(), readAuthUser(), readChannel()])

/** Only unabridged counts can confirm that all playlist entries were received. */
export const playlistCount = (text?: string | null) => {
  if (text && /^\s*no\s+videos?\s*$/iu.test(text)) return 0
  const count = text?.match(/^\D*?(\d{1,3}(?:[,.\s]\d{3})+|\d+)(?:\s+\D*)?$/u)
  return count ? Number(count[1]!.replace(/\D/g, '')) : undefined
}
