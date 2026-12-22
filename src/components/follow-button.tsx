import type { ComponentChildren } from 'preact'
import type { ChannelLike } from '../groups/store'

import { follow, useFollows } from '../subscriptions/follows'

/** Follow, while signed out of YouTube, and otherwise its `children`, a Subscribe button. */
export const FollowButton = ({ channel, className, tabIndex, disabled = !channel, children }: {
  channel?: ChannelLike | null
  className: string
  tabIndex?: number
  disabled?: boolean
  children?: ComponentChildren
}) => {
  const follows = useFollows()
  if (!follows) return <>{children}</>
  const followed = follows.some(({ id }) => id === channel?.id)
  return (
    <button
      type='button'
      className={followed ? `${className} subscribed` : className}
      aria-pressed={followed}
      disabled={disabled}
      tabIndex={tabIndex}
      onClick={() => { if (channel) follow([channel], !followed) }}
    >
      {followed ? 'Following' : 'Follow'}
    </button>
  )
}
