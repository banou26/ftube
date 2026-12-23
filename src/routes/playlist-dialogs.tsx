import type { TargetedEvent } from 'preact'

import type { PlaylistRow } from './playlist-view'

import { css } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useRef, useState } from 'preact/hooks'

import { pillStyle } from '../components/ui/choice-styles'
import { Dialog } from '../components/ui/dialog'
import { openDownloadDialog } from '../downloads/store'
import { fullLine } from '../playlists/store'
import { playlistVideoId } from './playlist-view'

const style = css`
  display: grid;
  gap: 1.6rem;
  min-width: 0;
  font-size: 1.4rem;
  color: var(--text-primary);

  p { overflow-wrap: anywhere; }
  label { display: grid; gap: 0.8rem; min-width: 0; }
  input, select {
    width: 100%;
    min-width: 0;
    height: 4rem;
    padding-inline: 1.2rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: inherit;
    font: inherit;
  }

  button { ${pillStyle} justify-self: end; }
  button:disabled { opacity: 0.6; cursor: default; }
  [role='alert'] { color: var(--danger); }
`

/** Accept one video, with a separate submit gesture after the URL or ID is pasted. */
export const AddVideoDialog = ({ onAdd, onClose }: { onAdd: (videoId: string) => Promise<void>, onClose: () => void }) => {
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const submit = (event: Event) => {
    event.preventDefault()
    if (pending) return
    const id = playlistVideoId(input)
    if (!id) {
      setError('Enter a YouTube or FTube video link or video ID.')
      return
    }
    setPending(true)
    void onAdd(id).then(onClose, (error: unknown) => {
      setPending(false)
      setError(fullLine(error) ?? 'Could not confirm the change. Check the playlist before trying again.')
    })
  }
  return createPortal(
    <Dialog title='Add video' onClose={onClose}>
      <form css={style} onSubmit={submit}>
        <label>
          Video link or ID
          <input
            value={input}
            disabled={pending}
            onInput={(event: TargetedEvent<HTMLInputElement>) => {
              setInput(event.currentTarget.value)
              setError('')
            }}
          />
        </label>
        {error && <p role='alert'>{error}</p>}
        <button type='submit' disabled={!input.trim() || pending}>{pending ? 'Adding…' : 'Add video'}</button>
      </form>
    </Dialog>,
    document.body,
  )
}

/** Gives a playlist another name. */
export const RenamePlaylistDialog = ({ title, onRename, onClose }: {
  title: string
  onRename: (title: string) => Promise<void>
  onClose: () => void
}) => {
  const [input, setInput] = useState(title)
  const [pending, setPending] = useState(false)
  const name = input.trim()
  const submit = (event: Event) => {
    event.preventDefault()
    if (pending || !name) return
    setPending(true)
    void onRename(name).then(onClose, () => setPending(false))
  }
  return createPortal(
    <Dialog title='Rename playlist' onClose={onClose}>
      <form css={style} onSubmit={submit}>
        <label>
          Name
          <input
            value={input}
            maxLength={150}
            onInput={(event: TargetedEvent<HTMLInputElement>) => setInput(event.currentTarget.value)}
          />
        </label>
        <button type='submit' disabled={!name || name === title || pending}>Save</button>
      </form>
    </Dialog>,
    document.body,
  )
}

/** Asks before a playlist goes for good. */
export const DeletePlaylistDialog = ({ title, onDelete, onClose }: { title: string, onDelete: () => void, onClose: () => void }) =>
  createPortal(
    <Dialog title='Delete playlist?' onClose={onClose}>
      <div css={style}>
        <p>{title} will be deleted from all devices.</p>
        <button type='button' onClick={onDelete}>Delete</button>
      </div>
    </Dialog>,
    document.body,
  )

/** Hand one explicit selection to the existing format picker. Live and scheduled videos have no download action. */
export const DownloadVideoDialog = ({ rows, onClose }: { rows: readonly PlaylistRow[], onClose: () => void }) => {
  const select = useRef<HTMLSelectElement>(null)
  const download = () => {
    const row = rows.find(entry => entry.key === select.current?.value)
    if (!row) return
    const { video } = row
    onClose()
    openDownloadDialog({ videoId: video.id, title: video.title, thumbnail: video.thumbnail, channelName: video.channel?.name })
  }
  return createPortal(
    <Dialog title='Download a video' onClose={onClose}>
      <div css={style}>
        <label>
          Choose a loaded video
          <select ref={select}>
            {rows.map(row => <option key={row.key} value={row.key}>{row.index}. {row.video.title}</option>)}
          </select>
        </label>
        <button type='button' onClick={download} disabled={!rows.length}>Choose format</button>
      </div>
    </Dialog>,
    document.body,
  )
}
