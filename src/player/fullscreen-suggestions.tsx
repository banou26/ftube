import type { FrameDetails } from './player-frame'
import type { WatchTab } from '../components/watch-side-tabs'

import { css } from '@emotion/react'
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'

import ChatReplay from '../components/chat-replay'
import LiveChat from '../components/live-chat'
import { Close } from '../components/symbols'
import { formatDuration } from '../components/format'
import { Thumbnail } from '../components/thumbnail'
import { useConversationSlot, WatchSideTabs } from '../components/watch-side-tabs'
import { openOnClick, upNextHref } from './end-screen'
import { ViewingTopics } from './viewing-topics'

const style = css`
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-menu);
  color: var(--text-primary);
  border-radius: 1.2rem;
  overflow: hidden;
  font-size: 1.4rem;

  .side-head {
    display: flex;
    align-items: center;
    flex: none;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 0.4rem 0.8rem 0 1.6rem;
    border-bottom: 1px solid var(--border-subtle);
  }
  .close-panel {
    display: grid;
    place-items: center;
    flex: none;
    border: 0;
    border-radius: 50%;
    width: 3.6rem;
    height: 3.6rem;
    background: transparent;
    cursor: pointer;
    color: inherit;
  }
  .close-panel:hover { background: var(--bg-hover); }
  .side-body, .chat-destination { min-height: 0; flex: 1; height: 100%; }
  .chat-destination > :is(.live-chat, .chat-replay) {
    height: 100%;
    max-height: none;
    margin: 0;
    border: 0;
    border-radius: 0;
  }
  .fs-picks {
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 1.4rem;
    scrollbar-width: thin;
  }
  h3 { font-size: 1.5rem; margin: 0 0 1.2rem; }
  section + section { margin-top: 2rem; }
  .fs-pick {
    display: grid;
    grid-template-columns: 42% minmax(0, 1fr);
    gap: 1rem;
    margin: 0 0 1.2rem;
    border-radius: 0.8rem;
    align-items: start;
    color: inherit;
  }
  .fs-pick:hover { background: var(--bg-hover); }
  .picture { position: relative; aspect-ratio: 16 / 9; background: var(--bg-chip); }
  .picture, img { width: 100%; object-fit: cover; border-radius: 0.8rem; }
  img { height: 100%; }
  .duration {
    background: var(--bg-badge);
    color: var(--text-on-media);
    position: absolute;
    bottom: 0.3rem;
    right: 0.3rem;
    padding: 0.2rem 0.4rem;
    font-size: 1.1rem;
    border-radius: 0.4rem;
  }
  strong {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    font-size: 1.35rem;
    font-weight: 500;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  small { display: block; font-size: 1.2rem; color: var(--text-secondary); margin-top: 0.5rem; }
`

export const FullscreenSuggestions = ({ details, onClose }: { details: FrameDetails, onClose: () => void }) => {
  const { conversation, channelId, videos, videoId } = details
  const [selected, setSelected] = useState<WatchTab>(conversation ? 'chat' : 'suggestions')
  const chat = selected === 'chat' && !!conversation
  const [opened, setOpened] = useState(chat)
  const id = useId()
  const closeRef = useRef<HTMLButtonElement>(null)
  const { ref, standalone } = useConversationSlot(videoId, opened && !!conversation, onClose)
  useLayoutEffect(() => {
    closeRef.current?.focus({ preventScroll: true })
  }, [])
  const same = (video: typeof videos[number]) => !!channelId && video.channel?.id === channelId
  const group = (label: string, items: typeof videos) => !items.length ? null : (
    <section aria-label={label}>
      <h3>{label}</h3>
      {items.map(video => (
        <a key={video.id} href={upNextHref(video)} className='fs-pick' onClick={openOnClick(video, details.onOpen)}>
          <span className='picture'>
            {video.thumbnail && <Thumbnail src={video.thumbnail} srcSet={video.thumbnailSrcset} sizes='130px' />}
            {(video.isLive || video.durationSeconds != null) && (
              <span className='duration'>{video.isLive ? 'LIVE' : formatDuration(video.durationSeconds)}</span>
            )}
          </span>
          <span><strong dir='auto'>{video.title}</strong><small>{video.channel?.name}</small></span>
        </a>
      ))}
    </section>
  )

  const current = chat ? 'chat' : 'suggestions'
  return (
    <aside css={style} aria-label='Watch panels'>
      <div className='side-head'>
        <WatchSideTabs
          active={current}
          panel={id}
          conversation={conversation}
          onChange={(tab: WatchTab) => {
            if (tab === 'chat') setOpened(true)
            setSelected(tab)
          }}
        />
        <button ref={closeRef} type='button' className='close-panel' aria-label='Close panel' onClick={onClose}>
          <Close size={20} />
        </button>
      </div>
      <div id={id} role='tabpanel' aria-labelledby={`${id}-${current}`} className='side-body'>
        <div ref={ref} className='chat-destination' hidden={!chat}>
          {standalone && conversation === 'live' && <LiveChat videoId={videoId} onHide={onClose} />}
          {standalone && conversation === 'replay' && <ChatReplay videoId={videoId} onClose={onClose} />}
        </div>
        <div className='fs-picks' hidden={chat}>
          <ViewingTopics details={details}>
            {(shown: FrameDetails['videos']) => (
              <>
                {group('More from this creator', shown.filter(same))}
                {group('Related videos', shown.filter(video => !same(video)))}
                {!shown.length && <p>No suggestions available.</p>}
              </>
            )}
          </ViewingTopics>
        </div>
      </div>
    </aside>
  )
}
