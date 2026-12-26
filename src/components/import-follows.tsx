import type { TargetedEvent } from 'preact'

import { css } from '@emotion/react'
import { useRef, useState } from 'preact/hooks'

import { groupStore } from '../groups/store'
import { follow } from '../subscriptions/follows'
import { readSubscriptions } from '../subscriptions/import'
import { formatCount } from './format'
import { focusHeaderSearch } from './mobile-search'
import { Search } from './symbols'
import { pillStyle } from './ui/choice-styles'
import { Dialog } from './ui/dialog'
import { showToast } from './ui/toast'

const EXPORT_URL = 'https://takeout.google.com/settings/takeout/custom/youtube'

const CHOOSE_FILE = 'Choose a Google Takeout ZIP or a subscriptions CSV.'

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
    max-width: 100%;
    height: auto;
    min-height: var(--action-height, 3.6rem);
    white-space: normal;
    text-align: center;
  }

  .import-actions > button {
    background: var(--action-fill);
    color: var(--action-ink);
  }

  .import-actions > button:hover:not(:disabled) {
    background: color-mix(in srgb, var(--action-fill) 90%, var(--bg-inverse));
  }
`

/** Import a Google Takeout archive or the CSV exported from All subscriptions. */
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
    if (channels.length === 0) return showToast(`No channels found. ${CHOOSE_FILE}`)
    setOpen(false)
    const followed = new Set(groupStore.getFollows().map(({ id }) => id))
    const added = channels.filter(({ id }) => !followed.has(id))
    if (added.length > 0) follow(added, true)
    else showToast(`Already following ${formatCount(channels.length, 'channel')}`)
  }

  return (
    <>
      <button type='button' className={className} onClick={() => setOpen(true)}>Import subscriptions</button>
      {open && (
        <Dialog title='Import subscriptions' onClose={() => setOpen(false)}>
          <div css={style}>
            <p>{CHOOSE_FILE}</p>
            <div className='import-actions'>
              <a href={EXPORT_URL} target='_blank' rel='noopener noreferrer'>Open Google Takeout</a>
              <button type='button' onClick={() => input.current?.click()}>Choose file</button>
            </div>
            <input ref={input} type='file' accept='.zip,.csv,application/zip,text/csv' aria-label='Google Takeout ZIP or subscriptions CSV' hidden onChange={(event: TargetedEvent<HTMLInputElement>) => void onFile(event)} />
          </div>
        </Dialog>
      )}
    </>
  )
}

export const FindOrImportChannels = () => (
  <>
    <button type='button' className='sign-in' onClick={focusHeaderSearch}>
      <Search size={20} aria-hidden='true' />
      Find channels
    </button>
    <ImportFollows className='sign-in' />
  </>
)
