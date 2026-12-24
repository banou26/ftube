import { getSettings, updateSettings } from '../settings'
import { keepSignIn } from './agent-host'
import { playsAsNobody, readFollow, readSignedIn, storeFollow } from './signed-in'

/**
 * YouTube answered as the person who is signed in: FKN may keep that on their FKN account, and FTube's synced settings tell
 * their other devices that there is a sign-in to look for.
 */
export const noteWorkingSignIn = () => {
  if (keepSignIn() && !getSettings().youtubeSignIn) updateSettings({ youtubeSignIn: true })
}

const today = () => new Date().toISOString().slice(0, 10)

/** Whether to look here for the sign-in of another device: once a day, until somebody signs in or out on this one. */
export const looksForSavedSignIn = () => {
  if (!getSettings().youtubeSignIn || playsAsNobody() || readSignedIn()) return false
  const last = readFollow()
  return last !== 'off' && last !== today()
}

export const lookedForSavedSignIn = () => storeFollow(today())
