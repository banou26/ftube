import type { PlaylistRow } from './playlist-view'

import { css } from '@emotion/react'
import { ListPlus } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useClient } from 'urql'

import { formatCount } from '../components/format'
import { WATCH_LATER_ID } from '../components/playlist'
import { useNamedPlaylists } from '../components/playlist-shortcuts'
import { Close, Delete, Playlists, WatchLater } from '../components/symbols'
import { pillStyle } from '../components/ui/choice-styles'
import { Dialog, openDialogFromButton } from '../components/ui/dialog'
import { showToast } from '../components/ui/toast'
import { useParty } from '../party/use-party'
import { appendQueueEntry, getQueue, removeFromQueueById } from '../player/queue'
import { getPlayerSession, openPlayer } from '../player/session'
import { fullLine } from '../playlists/store'
import { signIn } from '../sign-in'
import { showUndoableToast } from '../undo'
import { copyPlaylistRows, PlaylistAccountError, removePlaylistRows } from './playlist-bulk'
import { playlistEditor } from './playlist-edits'

const checkbox = css`
  display: flex;
  flex: none;
  justify-content: center;
  align-items: center;
  min-height: 4rem;
  min-width: 3.6rem;
  cursor: pointer;
  gap: 0.8rem;
  font-size: 1.4rem;
  color: var(--text-primary);

  input {
    appearance: none;
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    margin: 0;
    border: 2px solid var(--text-secondary);
    border-radius: 50%;
    color: var(--action-ink);
    cursor: pointer;
  }

  input:is(:checked, :indeterminate) {
    border-color: var(--action-fill);
    background: var(--action-fill);
  }
  input:checked::before {
    content: '';
    width: 0.45rem;
    height: 0.9rem;
    border: solid currentColor;
    border-width: 0 2px 2px 0;
    transform: translateY(-1px) rotate(45deg);
  }
  input:indeterminate::before { content: ''; width: 1rem; height: 2px; background: currentColor; }
  input:disabled { opacity: 0.55; }
  input:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: 2px; }
  @media (forced-colors: active) { input { appearance: auto; } }
`

const barStyle = css`
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
  margin-bottom: 0.8rem;
  padding: 0.4rem 0.4rem 0.4rem 1.2rem;

  &[data-active] {
    position: sticky;
    top: var(--header-bottom);
    z-index: 5;
    background: var(--bg-base);
    box-shadow: 0 1px var(--border-subtle);
  }

  button {
    ${pillStyle}
    padding-inline: 1.2rem;
  }
  button:disabled { opacity: 0.55; cursor: default; }
  .clear-selection { padding: 0; width: 3.6rem; background: transparent; margin-right: auto; }
  .pending { font-size: 1.3rem; color: var(--text-secondary); }

  @media (max-width: 600px) {
    button { padding-inline: 1rem; font-size: 1.3rem; }
    .clear-selection + button { margin-left: auto; }
  }
`

const dialogStyle = css`
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.8rem;
  font-size: 1.4rem;

  button { ${pillStyle} }
  .confirm { background: var(--action-fill); color: var(--action-ink); }
  .confirm:hover { background: var(--action-fill); opacity: 0.9; }

  &.targets { flex-direction: column; align-items: stretch; }
  &.targets button {
    white-space: normal;
    min-height: 4rem;
    height: auto;
    justify-content: flex-start;
    background: transparent;
    border-radius: 0.8rem;
    padding: 1rem;
    text-align: left;
    overflow-wrap: anywhere;
  }
  &.targets svg { flex: none; }
`

const ChoosePlaylist = ({ source, choose, close }: {
  source: string
  choose: (id: string, title: string) => void
  close: () => void
}) => {
  const { lists, more, failed, fetching, retry } = useNamedPlaylists()
  const targets = lists.filter(item => item.id !== source)
  return (
    <Dialog title='Add to playlist' onClose={close}>
      <div css={dialogStyle} className='targets'>
        {targets.map(({ id, title }) => (
          <button type='button' key={id} onClick={() => choose(id, title)}><Playlists size={20} />{title}</button>
        ))}
        {fetching ? <p role='status'>Loading playlists…</p>
          : failed ? <button type='button' onClick={retry}>Retry playlists</button>
            : more ? <button type='button' onClick={more}>Show more playlists</button>
              : !targets.length && <p role='status'>No other playlists</p>}
      </div>
    </Dialog>
  )
}

const queueSelection = (selected: PlaylistRow[]) => {
  const added = selected.filter(row => appendQueueEntry(row.video))
  const first = added[0]?.video
  if (!first) {
    showToast('Already in queue')
    return
  }
  if (!getPlayerSession().videoId) openPlayer({ videoId: first.id, title: first.title, poster: first.thumbnail ?? undefined })
  const skipped = selected.length - added.length
  showUndoableToast(`Added ${formatCount(added.length, 'video')} to queue${skipped ? ` • ${skipped} already queued` : ''}`, {
    label: 'Add to queue',
    undo: () => {
      for (const { video } of added) {
        if (getQueue().items.includes(video)) removeFromQueueById(video.id)
      }
    },
    undoneMessage: 'Removed from queue',
  })
}

/** Selection belongs to a playlist, viewer and filter. Later pages never inherit a checked master control. */
export const usePlaylistSelection = ({ listId, title, viewer, scope, editable, visible, filter, disabled, refresh }: {
  listId: string
  title?: string
  viewer?: string
  scope: string
  editable: boolean
  visible: PlaylistRow[]
  filter: string
  disabled: boolean
  refresh: () => void
}) => {
  const client = useClient()
  const master = useRef<HTMLInputElement>(null)
  const [checked, setChecked] = useState<Set<string>>(() => new Set())
  const [dialog, setDialog] = useState<'remove' | 'target'>()
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const close = useCallback(() => setDialog(undefined), [])
  const clear = useCallback(() => {
    setChecked(new Set())
    close()
  }, [close])
  useLayoutEffect(clear, [filter, clear])

  const selected = visible.filter(row => checked.has(row.key))
  const count = selected.length
  const all = count > 0 && count === visible.length
  const mixed = count > 0 && !all
  const locked = pending || disabled
  const room = useParty()
  // the queue of a guest waits for the party to end
  const guest = room.status === 'active' && !room.isLeader
  useLayoutEffect(() => {
    if (master.current) master.current.indeterminate = mixed
  }, [mixed])

  const toggle = (key: string) => setChecked(previous => {
    const next = new Set(previous)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })

  const edit = async (destination?: { id: string, title: string }) => {
    if (!viewer || busy.current || disabled || !count) return
    busy.current = true
    setPending(true)
    close()
    const editor = playlistEditor(client, viewer, scope)
    try {
      if (destination) {
        const { planned, added } = await copyPlaylistRows(editor, destination.id, selected)
        const failed = planned.filter(row => !added.includes(row))
        setChecked(new Set(failed.map(row => row.key)))
        if (!planned.length) showToast(`Already saved to ${destination.title}`)
        else if (failed.length) showToast(`Added ${added.length} of ${planned.length} to ${destination.title}`)
        else showToast(`Added ${formatCount(added.length, 'video')} to ${destination.title}`)
        return
      }
      const { removed, uncertain, undo } = await removePlaylistRows(editor, listId, selected)
      refresh()
      const changed = new Set(removed.map(row => row.key))
      setChecked(new Set(selected.filter(row => !changed.has(row.key)).map(row => row.key)))
      if (!undo) {
        showToast('No matching playlist entries were removed')
        return
      }
      const message = uncertain ? 'Could not confirm all removals'
        : removed.length === count ? `Removed ${formatCount(count, 'video')} from playlist`
          : `Removed ${removed.length} of ${count} selected videos`
      let restoredMessage = 'Restored to playlist'
      showUndoableToast(message, {
        label: 'Remove from playlist',
        undo: async () => {
          const { requested, restored, misplaced } = await undo()
          refresh()
          restoredMessage = !requested ? 'The playlist already contains these videos'
            : restored < requested ? `Restored ${restored} of ${requested} videos`
              : misplaced ? `Restored ${formatCount(restored, 'video')}. Some positions could not be restored.`
                : `Restored ${formatCount(restored, 'video')} to playlist`
        },
        undoneMessage: () => restoredMessage,
      })
    } catch (error) {
      showToast(fullLine(error) ?? (error instanceof PlaylistAccountError ? 'Could not verify the signed-in channel' : 'Could not confirm the playlist change'))
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const bar = visible.length > 0 && (
    <div css={barStyle} role='group' aria-label='Playlist selection' data-active={count ? 'true' : undefined}>
      <label css={checkbox}>
        <input
          ref={master}
          type='checkbox'
          aria-label='Select all shown videos'
          disabled={locked}
          checked={all}
          onChange={() => setChecked(new Set(all ? [] : visible.map(row => row.key)))}
        />
        {count ? `${count} selected` : 'Select all shown'}
      </label>
      {count > 0 && (
        <>
          <button type='button' className='clear-selection' aria-label='Clear selection' disabled={locked} onClick={clear}>
            <Close size={20} />
          </button>
          {editable && (
            <button type='button' disabled={locked || selected.some(row => !row.setVideoId)} onClick={openDialogFromButton(() => setDialog('remove'))}>
              <Delete size={18} />Remove from playlist
            </button>
          )}
          {!guest && (
            <button type='button' disabled={locked} onClick={() => {
              queueSelection(selected)
              clear()
            }}>
              <ListPlus size={18} />Add to queue
            </button>
          )}
          <button type='button' disabled={locked} onClick={viewer ? openDialogFromButton(() => setDialog('target')) : signIn}>
            <Playlists size={18} />Add to playlist
          </button>
          {listId !== WATCH_LATER_ID && (
            <button
              type='button'
              disabled={locked}
              onClick={() => viewer ? void edit({ id: WATCH_LATER_ID, title: 'Watch later' }) : signIn()}
            >
              <WatchLater size={18} />Watch later
            </button>
          )}
          {pending && <span className='pending' role='status'>Updating playlist…</span>}
        </>
      )}
      {dialog && viewer && createPortal(
        dialog === 'target'
          ? <ChoosePlaylist source={listId} choose={(id: string, title: string) => void edit({ id, title })} close={close} />
          : (
            <Dialog title={`Remove ${formatCount(count, 'video')} from ${title || 'this playlist'}?`} onClose={close}>
              <div css={dialogStyle}>
                <button type='button' onClick={close}>Cancel</button>
                <button type='button' className='confirm' onClick={() => void edit()}>Remove</button>
              </div>
            </Dialog>
          ),
        document.body,
      )}
    </div>
  )
  const checkboxFor = (row: PlaylistRow) => (
    <label css={checkbox}>
      <input
        type='checkbox'
        aria-label={`Select ${row.index}. ${row.video.title}`}
        checked={checked.has(row.key)}
        disabled={locked}
        onChange={() => toggle(row.key)}
      />
    </label>
  )
  return { bar, checkboxFor, pending }
}
