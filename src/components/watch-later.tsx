import { css } from '@emotion/react'
import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { useClient } from 'urql'
import { useSearch } from 'wouter'

import { getPlayerSession, isNativePipActive } from '../player/session'
import { registerWatchLater, watchLaterMembership } from '../player/watch-later'
import { isOwnPlaylist, usePlaylistChanges } from '../playlists/store'
import { useSession } from '../session'
import { getSettings } from '../settings'
import { askToSignIn } from '../sign-in'
import { WATCH_LATER_ID } from './playlist'
import { Check, WatchLater } from './symbols'
import { watchLaterStore, watchLaterViewer } from './watch-later-data'

const style = css`
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  min-width: var(--action-height, 3.6rem);
  height: var(--action-height, 3.6rem);
  border: 0;
  border-radius: 999px;
  font-size: 1.4rem;
  font-weight: 500;
  white-space: nowrap;
  background: var(--bg-chip);
  color: var(--text-primary);
  cursor: pointer;

  &:hover:not(:disabled, [aria-busy='true']) { background: var(--bg-chip-hover); }
  &:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: 2px; }
  &:disabled { cursor: default; }
  &[aria-busy='true'] { cursor: progress; opacity: 0.65; }
  &[aria-pressed='true'] { background: var(--bg-inverse); color: var(--text-inverse); }
  &[aria-pressed='true']:hover:not([aria-busy='true']) { background: var(--bg-inverse-hover); }
  @media (min-width: 601px) {
    &:has(span) { padding-inline: 1.4rem; }
  }
  @media (max-width: 600px) {
    span { display: none; }
  }
`

type Props = { videoId: string, compact?: boolean }
type Store = NonNullable<ReturnType<typeof watchLaterStore>>

const LoadedButton = ({ store, videoId, compact }: Props & { store: Store }) => {
  const [state, setState] = useState(store.get)
  const params = new URLSearchParams(useSearch())
  const list = params.get('list')
  const rawIndex = params.get('index')
  const index = list === WATCH_LATER_ID && rawIndex !== null && /^[1-9]\d*$/.test(rawIndex) ? Number(rawIndex) : undefined
  const entry = state.list && watchLaterMembership(state.list, videoId, index)
  const busy = state.busy || (!state.list && !state.failed)
  const retry = state.failed || (entry?.saved && !entry.slot) || state.list?.editable === false
  const label = retry ? 'Retry Watch later' : entry?.saved ? 'Remove from Watch later' : 'Save to Watch later'

  useLayoutEffect(() => {
    const unsubscribe = store.subscribe(setState)
    setState(store.get())
    void store.refresh(false)
    return unsubscribe
  }, [store, videoId])

  usePlaylistChanges(isOwnPlaylist(WATCH_LATER_ID), () => void store.refresh())

  useEffect(() => {
    const recover = () => { if (store.get().failed) void store.refresh() }
    window.addEventListener('online', recover)
    return () => window.removeEventListener('online', recover)
  }, [store])

  useLayoutEffect(() => registerWatchLater(videoId, () => {
    const session = getPlayerSession()
    if (!getSettings().removeWatchedLater || !store.current() || !session.claimed || isNativePipActive()) return
    if (session.videoId !== videoId || session.kind !== 'video' || session.clip || session.clipSuspended) return
    if (list !== null && list !== WATCH_LATER_ID) return
    if ((session.list ?? null) !== list || (index !== undefined && session.index !== index - 1)) return
    const url = new URL(window.location.href)
    if (url.pathname !== '/watch' || url.searchParams.get('v') !== videoId || url.searchParams.get('list') !== list) return
    if (url.searchParams.get('index') !== rawIndex) return
    void store.toggle(videoId, index, true)
  }), [store, videoId, list, rawIndex, index])

  return (
    <button
      type='button'
      className='watch-later'
      css={style}
      aria-label={label}
      title={label}
      aria-pressed={entry?.saved}
      aria-busy={busy}
      // `disabled` would take the keyboard's focus away
      aria-disabled={busy}
      onClick={() => { if (!busy) void (retry ? store.refresh(true, true) : store.toggle(videoId, index)) }}
    >
      {entry?.saved ? <Check size={20} /> : <WatchLater size={20} />}
      {entry?.saved && !compact && <span>Watch later</span>}
    </button>
  )
}

/** Direct Watch action. With no viewer it asks for the sign-in, without reading or writing a private playlist. */
export const WatchLaterButton = ({ videoId, compact }: Props) => {
  const client = useClient()
  const session = useSession()
  const viewer = watchLaterViewer(session)
  const store = session.ready ? watchLaterStore(client, viewer) : undefined
  return store && videoId
    ? <LoadedButton key={viewer} videoId={videoId} compact={compact} store={store} />
    : (
      <button
        type='button'
        className='watch-later'
        css={style}
        aria-label='Save to Watch later'
        title='Save to Watch later'
        disabled={!session.ready || !videoId}
        onClick={() => askToSignIn('Saving')}
      >
        <WatchLater size={20} />
      </button>
    )
}
