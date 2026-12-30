import type { ComponentChildren } from 'preact'

import { css } from '@emotion/react'
import { createContext } from 'preact'
import { useContext, useErrorBoundary, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { lineAnswers, lineWasGone } from '../../engine/line'
import { useKeptVideos } from '../../offline/store'
import { onlyReloadHelps, reloadPage } from '../../warm-code'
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

const ASK_EVERY_MS = 3_000

const InPlayer = createContext(false)

/**
 * Runs `retry` by itself once the line is back that was why something failed, as youtube.com does for a page it could not load.
 * The browser does not notice every line that goes, as behind a router without internet, and a try made the moment it says that
 * it is back online can fail while the connection settles. So FTube's own address is asked, every 3 s and at that moment.
 * For a failure line: call it from the component that shows the line, so it runs only while the line shows, and that component
 * mounts again each time a try fails. Returns whether the line is known to be gone.
 */
export const useRetryWhenOnline = (retry: () => void, enabled = true) => {
  const [gone, setGone] = useState(false)
  const latest = useRef(retry)
  latest.current = retry
  // one listener for the line's life: one swapped by a render that an earlier 'online' listener caused is skipped for
  // that event (a watch page's comments missed their retry that way), and a layout effect, because a plain one waits
  // for a paint and misses a connection that comes back as the line shows
  useLayoutEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let turn = 0
    let blame = lineWasGone()
    const look = async (again: boolean) => {
      clearTimeout(timer)
      turn += 1
      const own = turn
      const answers = await lineAnswers()
      if (own !== turn) return
      setGone(!answers)
      blame ||= !answers
      if (!answers || !again) timer = setTimeout(look, ASK_EVERY_MS, true)
      else if (blame) latest.current()
    }
    const onOnline = () => {
      blame = true
      void look(true)
    }
    addEventListener('online', onOnline)
    void look(false)
    return () => {
      turn = -1
      clearTimeout(timer)
      removeEventListener('online', onOnline)
      setGone(false)
    }
  }, [enabled])
  return enabled && gone
}

/**
 * A failed page or failed data: `line` and a Try again button that calls `retry`, or a Reload button with `reload`.
 * With `whenOnline`, `retry` also runs by itself as useRetryWhenOnline says. The offline line leads to the kept videos.
 */
export const Failure = ({ line, retry, whenOnline = false, reload = false }: { line: string, retry: () => void, whenOnline?: boolean, reload?: boolean }) => {
  const inPlayer = useContext(InPlayer)
  const gone = useRetryWhenOnline(retry, whenOnline)
  const hasKept = useKeptVideos().length > 0
  const said = gone ? OFFLINE_LINE : line

  return (
    <div css={style} role='alert'>
      <p>{said}</p>
      <div className='actions'>
        {reload
          ? <button type='button' onClick={() => void reloadPage()}>Reload</button>
          : <button type='button' onClick={retry}>Try again</button>}
        {hasKept && said === OFFLINE_LINE ? <Link href='/downloads'>Downloads</Link> : undefined}
        {!inPlayer && <OpenOriginalOnceButton />}
      </div>
    </div>
  )
}

type ErrorBoundaryProps = { children: ComponentChildren, place?: (line: ComponentChildren) => ComponentChildren }

/** `place` puts something around the line, for content that has a place of its own in the page, as the player has. */
export const ErrorBoundary = ({ children, place = line => line }: ErrorBoundaryProps) => {
  const failedBefore = useRef(false)
  const [stuck, setStuck] = useState(false)
  const [error, reset] = useErrorBoundary((caught) => {
    console.error('yt-client: the page failed', caught)
    if (!(caught instanceof RouteLoadError)) return
    if (failedBefore.current) void onlyReloadHelps().then(setStuck)
    failedBefore.current = true
  })

  if (!error) return <>{children}</>

  const loadFailed = error instanceof RouteLoadError
  return <>{place(<Failure line={loadFailed && !navigator.onLine ? OFFLINE_LINE : FAILED_LINE} retry={reset} whenOnline={loadFailed} reload={loadFailed && stuck} />)}</>
}

/** A docked player or package embed can fail anywhere. Keep its errors in FTube without changing the surrounding page. */
export const PlayerErrorBoundary = (props: ErrorBoundaryProps) => (
  <InPlayer.Provider value={true}><ErrorBoundary {...props} /></InPlayer.Provider>
)

export default ErrorBoundary
