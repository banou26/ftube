import type { TargetedMouseEvent } from 'preact'
import type { ClipRange } from './clips'

import { css } from '@emotion/react'
import { X } from 'lucide-react'
import { useEffect, useState } from 'preact/hooks'

import { browserStorage } from '../account/kept'
import { showToast } from '../components/ui/toast'
import { isAgentFailing, onAgentState } from '../engine/agent-host'
import { loadedLib } from '../engine/platform'
import { FTUBE_ORIGIN, partyOrigin } from '../origins'
import { party } from '../party'
import { inviteLink } from '../party/path'
import { shortsLink, watchLink } from './links'
import { copyShareLink } from './quick-share'

// how long an app that lets its window open Safari takes for it
const LEAVES_MS = 1_500

/** Only an iPhone or iPad has this, and a browser there has service workers: without them it is a window inside another app. */
const IN_APP = 'standalone' in navigator

/** What a player says where `endsEarly`, before the video ends and once it has. */
export const ENDS_EARLY = `Videos stop within a minute in this ${IN_APP ? 'app' : 'browser'}`

/**
 * Whether YouTube gives no more than the first minute of a video here, which is not so for a live stream: FKN answers its check
 * with a service worker. The window of an iPhone's app has none, nor have Mullvad Browser and Tor Browser, and Chrome gives FKN's
 * page none where no site may keep anything (measured 2026-12-26). Where only this one may not, FKN's page starts.
 * In a frame it is for the page around it to say so.
 */
export const endsEarly = () =>
  window.parent === window
  && (!navigator.serviceWorker || (!browserStorage() && isAgentFailing()))
  && typeof WebAssembly !== 'undefined'
  && !loadedLib()?.isExtensionExposed()

/** The address that leads elsewhere to what plays here: the party's with its invite, or the video's at its moment. */
export const linkHere = (videoId: string, isShort: boolean, at: { list?: string, clip?: ClipRange, t?: number } = {}) => {
  const invite = party.invite()
  if (invite) return inviteLink(partyOrigin(window.location), invite, videoId)
  return isShort ? shortsLink(FTUBE_ORIGIN, videoId) : watchLink(FTUBE_ORIGIN, videoId, at)
}

let staysHere = !IN_APP

/** Takes the video, by the address that `link` gives, to where it plays on: from an iPhone's app to Safari, elsewhere by hand. */
export const Elsewhere = ({ link, className }: { link: () => string, className: string }) => {
  const [copies, setCopies] = useState(staysHere)
  if (copies) {
    return (
      <button
        type='button'
        className={className}
        onClick={async (event: TargetedMouseEvent<HTMLButtonElement>) => {
          event.stopPropagation()
          showToast(await copyShareLink(link(), event.currentTarget) ? 'Link copied to clipboard' : 'Could not copy the link')
        }}
      >
        Copy link
      </button>
    )
  }
  return (
    <a
      css={anchor}
      className={className}
      href={`x-safari-${link()}`}
      onClick={(event: TargetedMouseEvent<HTMLAnchorElement>) => {
        event.stopPropagation()
        event.currentTarget.href = `x-safari-${link()}`
        // an app that does not let its window open Safari does nothing at all at the press
        setTimeout(() => {
          staysHere = document.visibilityState === 'visible'
          setCopies(staysHere)
        }, LEAVES_MS)
      }}
    >
      Open in Safari
    </a>
  )
}

const anchor = css`
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  text-decoration: none;
`

/* where the sound's prompt stands, or below it */
const style = css`
  --top: 1.2rem;
  position: absolute;
  z-index: 3;
  top: var(--top);
  left: 1.2rem;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  max-width: calc(100% - 2.4rem);
  box-sizing: border-box;
  padding: 0.3rem;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 1.9rem;
  background: rgba(15, 15, 15, 0.86);
  color: #ffffff;
  font: 500 1.25rem/1.6rem 'Roboto', Arial, sans-serif;
  cursor: auto;

  *:fullscreen & {
    --top: 6rem;
  }

  &.shorts {
    --top: 7.2rem;
  }

  @media (max-width: 600px) {
    &.shorts {
      --top: 6.4rem;
    }
  }

  &.below {
    top: calc(var(--top) + 4.4rem);
  }

  > span {
    padding-left: 0.9rem;
    text-wrap: balance;
  }

  .elsewhere {
    flex: none;
    height: 3rem;
    padding: 0 1rem;
    border: none;
    border-radius: 999px;
    background: #ffffff;
    color: #0f0f0f;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .close {
    flex: none;
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  .elsewhere:focus-visible,
  .close:focus-visible {
    outline: 2px solid var(--accent, #3ea6ff);
    outline-offset: 2px;
  }
`

let closed = false

/** Says so over a video of more than a minute, where it `endsEarly`, until it is closed once. */
export const EndsEarly = ({ link, className }: { link: () => string, className?: string }) => {
  const [shown, setShown] = useState(!closed)
  const [early, setEarly] = useState(endsEarly)
  useEffect(() => onAgentState(() => setEarly(endsEarly())), [])
  if (!shown || !early) return null
  return (
    <div css={style} className={className} role='status' onClick={(event: MouseEvent) => event.stopPropagation()}>
      <span>{ENDS_EARLY}</span>
      <Elsewhere link={link} className='elsewhere' />
      <button
        type='button'
        className='close'
        aria-label='Close'
        title='Close'
        onClick={() => {
          closed = true
          setShown(false)
        }}
      >
        <X size={15} strokeWidth={2} aria-hidden='true' />
      </button>
    </div>
  )
}
