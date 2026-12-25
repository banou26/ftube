import type { TargetedEvent } from 'preact'

import { css } from '@emotion/react'
import { createPortal } from 'preact/compat'
import { useRef, useState } from 'preact/hooks'

import { groupStore } from '../groups/store'
import { follow } from '../subscriptions/follows'
import { readSubscriptions } from '../subscriptions/import'
import { formatCount } from './format'
import { pillStyle } from './ui/choice-styles'
import { Dialog } from './ui/dialog'
import { showToast } from './ui/toast'

const EXPORT_URL = 'https://takeout.google.com/settings/takeout/custom/youtube'

const style = css`
  p {
    margin: 0;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .import-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.8rem;
    margin-top: 2.4rem;
  }

  .import-actions > * {
    ${pillStyle}
    display: inline-flex;
    align-items: center;
    text-decoration: none;
  }

  .import-actions > button {
    background: var(--action-fill);
    color: var(--action-ink);
  }

  .import-actions > button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--action-fill) 90%, var(--bg-inverse));
  }
`

/** Follows the channels in a person's export from YouTube. */
export const ImportFollows = ({ className }: { className?: string }) => {
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const onFile = async (event: TargetedEvent<HTMLInputElement>) => {
    const picker = event.currentTarget
    const [file] = picker.files ?? []
    if (!file) return
    const channels = await readSubscriptions(file)
    // so that picking the same file again is a change too
    picker.value = ''
    if (channels.length === 0) return showToast('No channels in this file. Choose the ZIP file from Google Takeout.')
    setOpen(false)
    const followed = new Set(groupStore.getFollows().map(({ id }) => id))
    const added = channels.filter(({ id }) => !followed.has(id))
    if (added.length > 0) follow(added, true)
    else showToast(`Already following ${formatCount(channels.length, 'channel')}`)
  }

  return (
    <>
      <button type='button' className={className} onClick={() => setOpen(true)}>Import from YouTube</button>
      {open && createPortal(
        <Dialog title='Import from YouTube' onClose={() => setOpen(false)}>
          <div css={style}>
            <p>Export your subscriptions from Google Takeout, then choose the ZIP file.</p>
            <div className='import-actions'>
              <a href={EXPORT_URL} target='_blank' rel='noopener noreferrer'>Open Google Takeout</a>
              <button type='button' onClick={() => input.current?.click()}>Choose file</button>
            </div>
            <input ref={input} type='file' accept='.zip,.csv,application/zip,text/csv' aria-label='Export from Google Takeout' hidden onChange={(event: TargetedEvent<HTMLInputElement>) => void onFile(event)} />
          </div>
        </Dialog>,
        document.body,
      )}
    </>
  )
}
