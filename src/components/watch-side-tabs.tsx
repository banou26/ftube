import type { TargetedKeyboardEvent } from 'preact'

import { css } from '@emotion/react'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'

import { tabStyle } from './ui/choice-styles'

export type WatchTab = 'suggestions' | 'transcript' | 'chat'
export type Conversation = 'live' | 'replay'

const style = css`
  display: flex;
  gap: 1.6rem;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
  box-shadow: inset 0 -1px var(--border-subtle);

  button {
    ${tabStyle}
    height: var(--watch-tab-height, 4rem);
    font-size: 1.3rem;
    white-space: nowrap;
  }
`

export const WatchSideTabs = ({ active, onChange, conversation, transcript, chapters, panel }: {
  active: WatchTab
  onChange: (tab: WatchTab) => void
  conversation?: Conversation
  transcript?: boolean
  chapters?: boolean
  panel: string
}) => {
  const tabs: [WatchTab, string][] = [['suggestions', 'Suggestions']]
  if (transcript || chapters) tabs.push(['transcript', chapters ? 'Chapters' : 'Transcript'])
  if (conversation) tabs.push(['chat', conversation === 'live' ? 'Live chat' : 'Chat replay'])
  const key = (event: TargetedKeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
      : event.key === 'ArrowLeft' ? (index || tabs.length) - 1
        : event.key === 'ArrowRight' ? (index + 1) % tabs.length : undefined
    if (next === undefined) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
    onChange(tabs[next]![0])
  }

  return (
    <div css={style} role='tablist' aria-label='Watch panels'>
      {tabs.map(([tab, label], index) => (
        <button
          key={tab}
          type='button'
          id={`${panel}-${tab}`}
          role='tab'
          aria-controls={panel}
          aria-selected={active === tab}
          tabIndex={active === tab ? 0 : -1}
          onClick={() => onChange(tab)}
          onKeyDown={(event: TargetedKeyboardEvent<HTMLButtonElement>) => key(event, index)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

type Destination = { node: HTMLDivElement, close: () => void }
const targets = new Map<string, (destination?: Destination) => void>()

/** The persistent frame can outlive a Watch route. Redirect only the matching route's existing chat portal. */
export const useFullscreenChat = (videoId: string) => {
  const [destination, setDestination] = useState<Destination>()
  useLayoutEffect(() => {
    const receive = (target?: Destination) => setDestination(target)
    targets.set(videoId, receive)
    return () => { if (targets.get(videoId) === receive) targets.delete(videoId) }
  }, [videoId])
  return destination
}

/** When fullscreen playback has advanced beyond the page behind it, the frame owns its new conversation. */
export const useConversationSlot = (videoId: string, enabled: boolean, close: () => void) => {
  const ref = useRef<HTMLDivElement>(null)
  const onClose = useRef(close)
  onClose.current = close
  const [standalone, setStandalone] = useState(false)
  useLayoutEffect(() => {
    if (!enabled || !ref.current) return
    const receive = targets.get(videoId)
    setStandalone(!receive)
    if (!receive) return
    receive({ node: ref.current, close: () => onClose.current() })
    return () => receive()
  }, [enabled, videoId])
  return { ref, standalone }
}
