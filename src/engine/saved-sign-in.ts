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

const now = () => new Date().toISOString()

/** Whether to look here for the sign-in of another device, until somebody signs in or out on this one. */
export const looksForSavedSignIn = () => {
  if (!getSettings().youtubeSignIn || playsAsNobody() || readSignedIn()) return false
  const last = readFollow()
  return last !== 'off' && !(last && now().startsWith(last))
}

/** Notes a look, so that the next one waits for another day or another hour. */
export const lookedForSavedSignIn = (every: 'day' | 'hour') => storeFollow(now().slice(0, every === 'day' ? 10 : 13))
