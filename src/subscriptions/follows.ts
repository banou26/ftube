import type { ChannelLike, Follow } from '../groups/store'

import { formatCount } from '../components/format'
import { groupStore, useKeptFollows } from '../groups/store'
import { getMountedEmbedState } from '../player/embed-package'
import { isEmbedPath } from '../player/embed-params'
import { useSession } from '../session'
import { showUndoableToast } from '../undo'

/**
 * The channels followed in FTube itself, which stand in for YouTube's subscriptions while signed out of YouTube.
 * Undefined while signed in, before FTube knows, and in an embed, whose storage is apart for each site that shows it.
 */
export const useFollows = (): Follow[] | undefined => {
  const { ready, signedIn } = useSession()
  const follows = useKeptFollows()
  const embedded = isEmbedPath(location.pathname) || getMountedEmbedState().active
  return ready && !signedIn && !embedded ? follows : undefined
}

export const byName = <Channel extends { name: string }>(channels: readonly Channel[]) =>
  [...channels].sort((a, b) => a.name.localeCompare(b.name))

/** Follows `channels`, or no longer, with a toast that takes it back. */
export const follow = (channels: readonly ChannelLike[], followed: boolean) => {
  const set = (on: boolean) => groupStore.setFollows(channels, on)
  const count = channels.length > 1 ? ` ${formatCount(channels.length, 'channel')}` : ''
  const [done, undone] = followed ? [`Following${count}`, 'Unfollowed'] : ['Unfollowed', 'Following']
  set(followed)
  showUndoableToast(done, { label: followed ? 'Follow' : 'Unfollow', undo: () => set(!followed), undoneMessage: undone })
}
