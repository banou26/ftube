import type { Access } from './index'

/**
 * Where live activity shows: whether friends see it on Social, and how Discord stands. Social tells this only to an app
 * allowed live activity, and not every version of it does. Its 0.1.4 client passes it on, but has no types for it yet.
 */
export const placesOf = (access: Access | undefined) => {
  const { shownToFriends, integrations } = (access ?? {}) as { shownToFriends?: boolean, integrations?: { discord?: string } }
  return { friends: shownToFriends, discord: integrations?.discord }
}

/** Whether anybody can see what is shared. */
export const isSeen = (access: Access) => {
  const { friends, discord } = placesOf(access)
  return friends !== false || discord === 'connected'
}
