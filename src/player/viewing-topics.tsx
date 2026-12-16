import type { VNode } from 'preact'
import type { FrameDetails } from './player-frame'

import { css } from '@emotion/react'
import { useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { DataFailure } from '../components/data-failure'
import { isDismissedVideo, useDismissed } from '../components/dismissed-videos'
import { ChevronLeft, ChevronRight, Grid } from '../components/symbols'
import { Menu, MenuItem } from '../components/ui/menu'
import { matchesGlobalFeedRules } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { HashtagPageDocument, RelatedVideosDocument } from '../generated/graphql'
import { useSetting } from '../settings'

const style = css`
  display: flex;
  align-items: center;
  justify-content: center;
  position: sticky;
  top: 0;
  z-index: 1;
  width: min(100%, 35rem);
  margin: 0 auto 1.4rem;
  padding: 0.2rem;
  border-radius: 2.4rem;
  color: var(--text-primary);
  background: var(--bg-chip);

  &.overlay {
    width: min(calc(100% - 3.2rem), 35rem);
    color: white;
    background: rgb(20 20 20 / 94%);
  }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.8rem;
    min-width: 4rem;
    height: 4rem;
    padding: 0;
    border: none;
    border-radius: 2rem;
    background: transparent;
    color: inherit;
    cursor: pointer;
    font-size: 1.4rem;
    font-weight: 500;
  }
  button:hover, button[aria-expanded='true'] { background: var(--bg-hover); }
  &.overlay button:hover, &.overlay button[aria-expanded='true'] { background: rgb(255 255 255 / 15%); }
  .topic-picker { min-width: 0; flex: 1; }
  .topic-picker button { width: 100%; padding: 0 0.8rem; }
  .topic-picker svg { flex: none; }
  .topic-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`

const panel = css`
  &.anchored { width: max-content; }
  min-width: min(26rem, calc(100vw - 2.4rem));
  max-width: min(35rem, calc(100vw - 2.4rem));
  overscroll-behavior: contain;
  .label { white-space: normal; overflow-wrap: anywhere; }
`

const message = css`
  text-align: center;
  margin: 1.6rem;
  font-size: 1.4rem;
`

type RenderVideos = (videos: FrameDetails['videos']) => VNode
type Topic = { id: string, label: string, publicTag?: boolean }

// A signed-out video can have recommendations but no filter continuations. Public feeds are
// independent of the video, so keep Suggestions as the initial choice and load a tag only on request.
const publicTopics: Topic[] = [
  { id: '', label: 'Suggestions' },
  ...[
    'Entertainment', 'Science', 'Technology', 'Sports', 'Fitness', 'Vlogs', 'Travel', 'Food',
    'Health', 'Fashion', 'Art', 'Design', 'Music', 'History', 'Gaming', 'Programming', 'DIY',
    'Gardening', 'Photography', 'Beauty', 'Finance', 'Home Decor',
  ].map(label => ({ id: label.toLowerCase().replaceAll(' ', ''), label, publicTag: true })),
]

/** Mounted for one explicit choice. Changing topics drops the previous subscription, even on a slow response. */
const Matches = ({ topic, videoId, children }: { topic: Topic, videoId: string, children: RenderVideos }) => {
  const { id, publicTag } = topic
  const [related, retryRelated] = useQuery({
    query: RelatedVideosDocument, variables: { cursor: id }, pause: !!publicTag,
  })
  const [tag, retryTag] = useQuery({
    query: HashtagPageDocument, variables: { tag: id, tab: 'ALL' }, pause: !publicTag,
  })
  const { error, fetching } = publicTag ? tag : related
  const page = publicTag
    ? tag.data?.hashtag.tag === id ? tag.data.hashtag : undefined
    : related.operation?.variables.cursor === id ? related.data?.relatedVideos : undefined
  const settings = useFeedViewSettings()
  const hideShorts = useSetting('hideShorts')
  const dismissed = useDismissed()
  if (error && !fetching) return <DataFailure error={error} reexecute={publicTag ? retryTag : retryRelated} />
  if (!page) return <p role='status' css={message}>Loading videos…</p>
  const seen = new Set([videoId])
  const videos = page.items.filter(video => {
    if (seen.has(video.id) || isDismissedVideo(dismissed, video)) return false
    seen.add(video.id)
    return matchesGlobalFeedRules(video, settings, hideShorts, { ignoreWatched: true })
  })
  return videos.length ? children(videos) : <p role='status' css={message}>No videos for this topic.</p>
}

const numbered = (label: string, index: number) => `Topic ${String(index + 1).padStart(2, '0')} · ${label}`

/** A local selection in an open fullscreen list. It never changes the playing video, queue or autoplay source. */
export const ViewingTopics = ({ details, overlay, children }: {
  details: FrameDetails
  overlay?: boolean
  children: RenderVideos
}) => {
  const [selected, select] = useState('')
  const seen = new Set<string>()
  if (!details.topics) return children(details.videos)
  const filters = details.topics.filter(({ id, label }) => {
    if (!label.trim() || seen.has(id)) return false
    seen.add(id)
    return true
  })
  if (!seen.has('')) filters.unshift({ id: '', label: 'All', selected: true })
  const topics: Topic[] = filters.length < 2 ? publicTopics : filters
  const match = topics.findIndex(topic => topic.id === selected)
  const index = match < 0 ? topics.findIndex(topic => topic.id === '') : match
  const current = topics[index]!
  const label = numbered(current.label, index)
  const step = (delta: number) => select(topics[(index + topics.length + delta) % topics.length]!.id)
  return (
    <>
      <div css={style} className={overlay ? 'overlay' : undefined} role='group' aria-label='Video topics'>
        <button type='button' aria-label='Previous topic' title='Previous topic' onClick={() => step(-1)}><ChevronLeft size={22} /></button>
        <Menu
          label='Choose a topic' class='topic-picker' align='start' panelCss={panel}
          trigger={
            <button type='button' aria-label={`Choose a topic, ${label}`} title={label}>
              <Grid size={18} /><span className='topic-label' aria-live='polite'>{label}</span>
            </button>
          }
        >
          {topics.map((topic, i) => (
            <MenuItem
              key={topic.id} role='menuitemradio' label={numbered(topic.label, i)}
              initialFocus={i === index} checked={i === index} onSelect={() => select(topic.id)}
            />
          ))}
        </Menu>
        <button type='button' aria-label='Next topic' title='Next topic' onClick={() => step(1)}><ChevronRight size={22} /></button>
      </div>
      {current.id
        ? <Matches key={current.id} topic={current} videoId={details.videoId}>{children}</Matches>
        : children(details.videos)}
    </>
  )
}
