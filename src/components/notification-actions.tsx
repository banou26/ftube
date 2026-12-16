import type { TargetedMouseEvent } from 'preact'

import { useLayoutEffect, useState } from 'preact/hooks'
import { useClient } from 'urql'

import { watchLaterMembership } from '../player/watch-later'
import { Check, Share, WatchLater } from './symbols'
import { showToast } from './ui/toast'
import { watchLaterStore } from './watch-later-data'

/** Inbox actions share the Watch later store without taking over the player's completion listener. */
export const NotificationActions = ({ videoId, viewer, share }: {
  videoId: string
  viewer: string
  share: (button: HTMLButtonElement) => void
}) => {
  const store = watchLaterStore(useClient(), viewer)!
  const [snapshot, setSnapshot] = useState(store.get)
  useLayoutEffect(() => store.subscribe(setSnapshot), [store])
  const saved = snapshot.list && watchLaterMembership(snapshot.list, videoId).saved
  const label = saved ? 'Saved to Watch later' : snapshot.failed ? 'Retry Watch later' : 'Save to Watch later'

  const save = async (button: HTMLButtonElement) => {
    if (saved || store.get().busy || !store.current()) return
    // Opening the bell alone must not fetch the viewer's entire playlist.
    await store.refresh(false)
    if (!store.current() || !button.isConnected) return
    const { list, failed } = store.get()
    if (failed || !list?.editable) {
      showToast('Could not check Watch later')
      return
    }
    if (watchLaterMembership(list, videoId).saved) {
      showToast('Already saved to Watch later')
      return
    }
    await store.toggle(videoId)
  }

  return (
    <div className='notification-actions'>
      <button
        type='button'
        tabIndex={-1}
        role='menuitem'
        title={label}
        aria-label={label}
        aria-disabled={saved || snapshot.busy || undefined}
        aria-busy={snapshot.busy}
        onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => void save(event.currentTarget)}
      >
        {saved ? <Check size={18} /> : <WatchLater size={18} />}
        {saved ? 'Saved' : 'Watch later'}
      </button>
      <button
        type='button'
        tabIndex={-1}
        role='menuitem'
        onClick={(event: TargetedMouseEvent<HTMLButtonElement>) => share(event.currentTarget)}
      >
        <Share size={18} />Share
      </button>
    </div>
  )
}
