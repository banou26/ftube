import type { ComponentChildren, ComponentType } from 'preact'

import { css } from '@emotion/react'
import { Fragment } from 'preact'
import { useEffect, useErrorBoundary, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { useKeptVideos } from '../../offline/store'
import { reloadPage } from '../../warm-code'
import { RouteLoadError } from '../lazy-route'
import { OpenOriginalOnceButton } from '../open-original-once'
import { pillStyle } from './choice-styles'

const style = css`
  max-width: 56rem;
  margin: 4.8rem auto;
  padding: 2.4rem;
  border-radius: 1.2rem;
  background: var(--bg-subtle);
  text-align: center;

  p {
    margin: 0 0 1.6rem;
    font-size: 1.4rem;
    color: var(--text-primary);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: center;
    gap: 1rem;
  }

  .actions > button {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .actions > a {
    ${pillStyle}
    text-decoration: none;
  }
`

export const OFFLINE_LINE = 'You\'re offline. Check your connection.'

export const FAILED_LINE = 'Something went wrong.'

// a try made the moment the browser comes back online can fail while the connection settles (a real drop, 2026-11-11:
// a search's try at 'online' failed, and Try again 30 s later loaded it), so a line that shows again this soon after
// 'online' tries again by itself
const SETTLE_MS = 30_000
const SETTLE_RETRY_MS = 3_000

let backOnlineAt = -Infinity
addEventListener('online', () => {
  backOnlineAt = Date.now()
})

/**
 * Runs `retry` by itself when the browser comes back online, as youtube.com does for a page it could not load, and every
 * 3 s while that try fails in the 30 s after it. For a failure line: call it from the component that shows the line, so
 * it runs only while the line shows, and that component mounts again each time a try fails.
 */
export const useRetryWhenOnline = (retry: () => void, enabled = true) => {
  const latest = useRef(retry)
  latest.current = retry
  // one listener for the line's life: one swapped by a render that an earlier 'online' listener caused is skipped for
  // that event (a watch page's comments missed their retry that way), and a layout effect, because a plain one waits
  // for a paint and misses a connection that comes back as the line shows
  useLayoutEffect(() => {
    if (!enabled) return
    const onOnline = () => latest.current()
    addEventListener('online', onOnline)
    return () => removeEventListener('online', onOnline)
  }, [enabled])

  useEffect(() => {
    if (!enabled || !navigator.onLine || Date.now() - backOnlineAt > SETTLE_MS) return
    const timer = setTimeout(() => latest.current(), SETTLE_RETRY_MS)
    return () => clearTimeout(timer)
  }, [enabled])
}

/**
 * A failed page or failed data: `line` and a Try again button that calls `retry`, or a Reload button with `reload`.
 * With `whenOnline`, `retry` also runs by itself as useRetryWhenOnline says. The offline line leads to the kept videos.
 */
export const Failure = ({ line, retry, whenOnline = false, reload = false }: { line: string, retry: () => void, whenOnline?: boolean, reload?: boolean }) => {
  useRetryWhenOnline(retry, whenOnline)
  const hasKept = useKeptVideos().length > 0

  return (
    <div css={style} role='alert'>
      <p>{line}</p>
      <div className='actions'>
        {reload
          ? <button type='button' onClick={() => void reloadPage()}>Reload</button>
          : <button type='button' onClick={retry}>Try again</button>}
        {hasKept && line === OFFLINE_LINE ? <Link href='/downloads'>Downloads</Link> : undefined}
        <OpenOriginalOnceButton />
      </div>
    </div>
  )
}

// any answer from the app's own address, even an error, means the connection is back
const appAnswers = () => fetch('/', { method: 'HEAD', cache: 'no-store' }).then(() => true, () => false)

/** `Place` goes around the line, for content that has a place of its own in the page, as the player has. */
export const ErrorBoundary = ({ children, Place = Fragment }: { children: ComponentChildren, Place?: ComponentType<{ children?: ComponentChildren }> }) => {
  const failedBefore = useRef(false)
  // Firefox and WebKit never download a module again once it failed in this document, so once a retry has failed with
  // the connection back, only a reload can load the page
  const [stuck, setStuck] = useState(false)
  const [error, reset] = useErrorBoundary((caught) => {
    console.error('yt-client: the page failed', caught)
    if (!(caught instanceof RouteLoadError)) return
    if (failedBefore.current) void appAnswers().then(setStuck)
    failedBefore.current = true
  })

  if (!error) return <>{children}</>

  const loadFailed = error instanceof RouteLoadError
  return <Place><Failure line={loadFailed && !navigator.onLine ? OFFLINE_LINE : FAILED_LINE} retry={reset} whenOnline={loadFailed} reload={loadFailed && stuck} /></Place>
}

export default ErrorBoundary
