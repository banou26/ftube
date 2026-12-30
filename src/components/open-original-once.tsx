import { css } from '@emotion/react'
import { useState } from 'preact/hooks'
import { useRoute } from 'wouter'

import { useMountedEmbedState } from '../player/embed-package'
import { usePlayerSession } from '../player/session'
import {
  describeOpenOriginalOutcome,
  detectYoutubeLinkSupport,
  returnToOriginalYoutubeUrl,
  useCanRegisterUrlHandler,
} from '../url-handlers'

const style = css`
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0.6rem;

  .open-original-once-btn {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 1;
    cursor: pointer;
    white-space: nowrap;
  }

  .open-original-once-btn:enabled:hover {
    background: var(--bg-chip-hover);
  }

  .open-original-once-btn:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .open-original-once-btn:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .open-original-once-status {
    font-size: 1.3rem;
    line-height: 1.4;
    color: var(--text-secondary);
    text-align: center;
    max-width: 44ch;
  }
`

/**
 * Offers one-time recovery back to the original YouTube URL when the FKN extension supports
 * `urlHandlers` in this document. Renders nothing otherwise so unsupported browsers keep the
 * exact existing error and 404 layouts.
 */
export const OpenOriginalOnceButton = ({ className }: { className?: string }) => {
  const supported = useCanRegisterUrlHandler()
  // A clip can fail before its watch page opens. A docked player or package embed can fail on any page.
  const [playback] = useRoute(/^\/(?:watch|watch_videos|shorts|v|live|clip|embed)(?:\/|$)|\/live\/?$/i)
  const { videoId } = usePlayerSession()
  const embed = useMountedEmbedState()
  const [busy, setBusy] = useState(false)
  const [noOriginal, setNoOriginal] = useState(false)
  const [status, setStatus] = useState('')

  if (!supported || playback || videoId || embed.active) return null

  const onClick = () => {
    if (busy || noOriginal) return
    // Must call openOriginalUrlOnce synchronously inside the user gesture before any await.
    const request = returnToOriginalYoutubeUrl()
    setBusy(true)
    setStatus('')
    void request.then(
      (result) => {
        if (result.status === 'opening') return
        if (result.status === 'no-original') setNoOriginal(true)
        setStatus(describeOpenOriginalOutcome(result, detectYoutubeLinkSupport()))
        setBusy(false)
      },
      () => {
        setStatus('Could not reach the FKN extension. Try again.')
        setBusy(false)
      },
    )
  }

  return (
    <div css={style} className={className} data-open-original-once='true'>
      <button
        type='button'
        className='open-original-once-btn'
        disabled={busy || noOriginal}
        onClick={onClick}
      >
        Open original once
      </button>
      {status && (
        <span className='open-original-once-status' role='status'>
          {status}
        </span>
      )}
    </div>
  )
}

export default OpenOriginalOnceButton
