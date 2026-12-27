import type { Access } from './index'

export const placesOf = (access: Access | undefined) => ({
  friends: access?.ready ? access.shownToFriends : undefined,
  discord: access?.ready ? access.integrations?.discord : undefined,
})

/** Whether anybody can see what is shared. */
export const isSeen = (access: Access) => {
  const { friends, discord } = placesOf(access)
  return friends !== false || discord === 'connected'
}
