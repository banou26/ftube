import type { ComponentChildren } from 'preact'
import type { GroupChannel } from '../groups/store'
import type { UploadSort } from '../groups/uploads'
import type { SubscriptionType } from '../subscriptions/timeline'
import type { ChannelUpload } from './use-uploads'

import { css } from '@emotion/react'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'

import { matchesFeedViewFilter } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { groupStore } from '../groups/store'
import { inFront, mergeUploads } from '../groups/uploads'
import { useSetting } from '../settings'
import { FeedSettingsPanel } from './feed-settings-panel'
import { ContentTypeButtons, FeedFilterChips, FeedViewButtons } from './feed-view-controls'
import { formatAgo } from './format'
import GroupSyncBanner from './group-sync-banner'
import { MessageCard } from './message-card'
import { chipStyle, pillStyle } from './ui/choice-styles'
import { useRetryWhenOnline } from './ui/error-boundary'
import { ProgressBar } from './ui/progress-bar'
import { FeedSentinel } from './use-infinite-feed'
import { lastUploadsOf, useEveryUpload, useVideosNow } from './use-uploads'
import { VideoGrid } from './video-grid'

const PAGE_SIZE = 60

const FAILED_NAMES_SHOWN = 3

const SORTS: { value: UploadSort, label: string }[] = [
  { value: 'latest', label: 'Latest' },
  { value: 'popular', label: 'Popular' },
]

const TYPES: SubscriptionType[] = ['All', 'Videos', 'Live', 'Shorts']

const style = css`
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem 1.6rem;
    margin: 2.4rem 0;
  }

  .sorts {
    display: flex;
    gap: 0.8rem;
  }

  .sorts button { ${chipStyle} }

  .notice {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.8rem 1.2rem;
    margin: 0 0 2.4rem;
    font-size: 1.4rem;
    color: var(--text-secondary);
    overflow-wrap: anywhere;
  }

  .notice button { ${pillStyle} }
`

const failedLine = (names: string[]) => {
  const shown = names.slice(0, FAILED_NAMES_SHOWN).join(', ')
  const rest = names.length - FAILED_NAMES_SHOWN
  return `Could not load everything from ${shown}${rest > 0 ? ` and ${rest} more` : ''}`
}

/** So long after the long videos are there, streams and Shorts still come in anywhere. */
const COMES_UP_MS = 1_000

const typeOf = ({ isShort, isStream }: ChannelUpload): SubscriptionType => isShort ? 'Shorts' : isStream ? 'Live' : 'Videos'

const NOUNS: Partial<Record<SubscriptionType, string>> = { Live: 'live streams', Shorts: 'Shorts' }

/**
 * The newest uploads of `channels` in one grid, with its sort and view controls, or a line that there are none from
 * `whose`. `children` go above the grid. With `keep` the grid starts with the uploads of the last visit, and leaves its
 * own for the next.
 */
export const ChannelUploads = ({ channels, whose, keep = false, children }: {
  channels: readonly GroupChannel[]
  whose: string
  keep?: boolean
  children?: ComponentChildren
}) => {
  const [sort, setSort] = useState<UploadSort>('latest')
  const [format, setFormat] = useState<SubscriptionType>('All')
  const [shown, setShown] = useState(PAGE_SIZE)
  const [panelOpen, setPanelOpen] = useState(false)
  const hideShorts = useSetting('hideShorts')
  const type = hideShorts && format === 'Shorts' ? 'All' : format
  const settings = useFeedViewSettings()
  const layout = settings.layouts.other
  const cardStyle = settings.cardStyles[layout]

  // the cards that were on the screen as others joined, which go below them once the page is there to be read
  const root = useRef<HTMLDivElement>(null)
  const held = useRef<readonly string[]>([])
  const cameUpAt = useRef(Infinity)
  const hold = () => {
    if (Date.now() - cameUpAt.current < COMES_UP_MS) return
    held.current = [...root.current?.querySelectorAll<HTMLElement>('[data-kb-card-key]') ?? []]
      .filter(card => card.getBoundingClientRect().top < innerHeight)
      .map(card => card.dataset.kbCardKey!.replace('video:', ''))
  }

  const [last] = useState(() => keep ? groupStore.lastUploads('subscriptions') : {})
  const feeds = useEveryUpload(channels, last, hold)
  // Finish both passes before retrying. A reconnect can arrive while other channels are still in flight.
  const [retryPending, setRetryPending] = useState(false)
  // Keep the reconnect listener mounted through a retry, so a second failure does not start another automatic try.
  useRetryWhenOnline(() => setRetryPending(true), feeds.failed.length > 0)
  useEffect(() => {
    if (!retryPending || !feeds.isDone) return
    setRetryPending(false)
    feeds.retry()
  }, [retryPending, feeds.isDone])

  const { answers, durationOf, isWaiting, ask } = useVideosNow(last, hold)
  const loading = channels.some(feeds.isWaiting)
  const isAskedFor = (video: ChannelUpload) => type === 'All' || type === typeOf(video)
  const uploads = useMemo(() => inFront(held.current, mergeUploads(feeds.uploads, sort)
    .filter(video => isAskedFor(video)
      && matchesFeedViewFilter(video, settings, hideShorts, undefined, { ignoreDuration: true }))), [feeds.uploads, answers, sort, type, settings, hideShorts])
  const page = uploads.slice(0, shown)
  const cardOf = (video: ChannelUpload) => {
    const now = answers.get(video.id)
    if (now?.isLive || now?.isUpcoming) return { ...video, ...now, channel: video.channel }
    const durationSeconds = durationOf(video)
    const ago = formatAgo(video.publishedAt)
    return { ...video, durationSeconds, publishedText: ago && video.isStream && durationSeconds ? `Streamed ${ago}` : ago }
  }
  // a stream that nobody watched is one to come, once YouTube has said so, or one that left nothing to watch
  const isThere = ({ isStream, viewCount, durationSeconds }: ReturnType<typeof cardOf>) => !isStream || viewCount !== '0' || Boolean(durationSeconds)
  const videos = page.map(cardOf).filter(video => isThere(video) && matchesFeedViewFilter(video, settings, hideShorts))
  // a duration filter hides a video until its duration is known
  const waiting = videos.length < page.length && page.some(isWaiting)
  const isEmpty = videos.length === 0 && feeds.isDone && !waiting && channels.length > feeds.failed.length

  useEffect(() => {
    if (feeds.long.isDone) cameUpAt.current = Date.now()
  }, [feeds.long.isDone])

  // after the feeds, which change the page as they land, and for the videos on it alone: a list can hold hundreds
  useEffect(() => {
    if (!channels.some(feeds.long.isWaiting)) void ask(page)
  })

  useEffect(() => {
    if (!keep) return
    const videosOf = (channel: GroupChannel) => feeds.videosOf(channel)?.filter(({ isShort }) => !(hideShorts && isShort))
    groupStore.keepLastUploads('subscriptions', [lastUploadsOf(channels, { videosOf }, durationOf)])
  }, [keep, feeds.uploads, answers, hideShorts])

  const rearrange = (change: () => void) => {
    held.current = []
    change()
  }

  return (
    <div css={style} ref={root}>
      <div className='controls'>
        <ContentTypeButtons types={TYPES} type={type} hideShorts={hideShorts} onChange={(value: SubscriptionType) => rearrange(() => setFormat(value))} />
        <div className='sorts' role='group' aria-label='Sort by'>
          {SORTS.map(option => (
            <button
              key={option.value}
              type='button'
              aria-pressed={option.value === sort}
              onClick={() => rearrange(() => setSort(option.value))}
            >
              {option.label}
            </button>
          ))}
        </div>
        <FeedFilterChips />
        <FeedViewButtons
          surface='other'
          panelOpen={panelOpen}
          onTogglePanel={() => setPanelOpen(open => !open)}
        />
      </div>
      {feeds.answered < channels.length * 2 && <ProgressBar label='Loading channels' value={feeds.answered} max={channels.length * 2} />}
      <GroupSyncBanner showWhenSynced={false} />
      {feeds.failed.length > 0 && feeds.isDone && !retryPending && (
        <div className='notice' role='alert'>
          <span>{failedLine(feeds.failed.map(({ name }) => name))}</span>
          <button type='button' onClick={() => setRetryPending(true)}>Retry</button>
        </div>
      )}
      {children}
      <VideoGrid
        videos={videos}
        fetching={waiting || (loading && uploads.length <= shown) || (videos.length === 0 && channels.length > 0 && !feeds.isDone)}
        layout={layout}
        cardStyle={cardStyle}
        showDuration={settings.showDuration}
        showDescription={cardStyle.descriptionLines > 0}
        descriptionLines={cardStyle.descriptionLines}
      />
      {isEmpty && (
        <MessageCard title={feeds.uploads.some(own => own.some(video => isAskedFor(video) && isThere(cardOf(video))))
          ? 'Filters hide everything on this page.'
          : `No ${NOUNS[type] ?? 'videos'} from ${whose}`} />
      )}
      {/* a new one for each page: one that stays in view, as filters hide most of a page, is not told again */}
      <FeedSentinel key={shown} onVisible={() => setShown(count => count + PAGE_SIZE)} disabled={waiting || uploads.length <= shown} />
      <FeedSettingsPanel surface='other' open={panelOpen} onClose={() => setPanelOpen(false)} />
    </div>
  )
}
