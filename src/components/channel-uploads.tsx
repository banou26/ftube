import type { ComponentChildren } from 'preact'
import type { GroupChannel } from '../groups/store'
import type { UploadSort } from '../groups/uploads'

import { css } from '@emotion/react'
import { useEffect, useMemo, useState } from 'preact/hooks'

import { matchesFeedViewFilter } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { groupStore } from '../groups/store'
import { mergeUploads } from '../groups/uploads'
import { useSession } from '../session'
import { useSetting } from '../settings'
import { FeedSettingsPanel } from './feed-settings-panel'
import { FeedFilterChips, FeedViewButtons } from './feed-view-controls'
import { formatAgo } from './format'
import GroupSyncBanner from './group-sync-banner'
import { ProgressBar } from './ui/progress-bar'
import { FeedSentinel } from './use-infinite-feed'
import { lastUploadsOf, useDurations, useUploads } from './use-uploads'
import { VideoGrid } from './video-grid'

const PAGE_SIZE = 60

const FAILED_NAMES_SHOWN = 3

const SORTS: { value: UploadSort, label: string }[] = [
  { value: 'latest', label: 'Latest' },
  { value: 'popular', label: 'Popular' },
]

const style = css`
  .sorts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    margin: 2.4rem 0;
  }

  .sort {
    height: 3.2rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .sort:hover {
    background: var(--bg-chip-hover);
  }

  .sort.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .notice {
    margin: 0 0 2.4rem;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }
`

const failedLine = (names: string[]) => {
  const shown = names.slice(0, FAILED_NAMES_SHOWN).join(', ')
  const rest = names.length - FAILED_NAMES_SHOWN
  return `Could not load ${shown}${rest > 0 ? ` and ${rest} more` : ''}`
}

/**
 * The newest uploads of `channels` in one grid, with its sort and view controls. `children` go above the grid. With
 * `keep` the grid starts with the uploads of the last visit, and leaves its own for the next.
 */
export const ChannelUploads = ({ channels, keep = false, children }: { channels: readonly GroupChannel[], keep?: boolean, children?: ComponentChildren }) => {
  const { signedIn } = useSession()
  const [sort, setSort] = useState<UploadSort>('latest')
  const [shown, setShown] = useState(PAGE_SIZE)
  const [panelOpen, setPanelOpen] = useState(false)
  const hideShorts = useSetting('hideShorts')
  const settings = useFeedViewSettings()
  const layout = settings.layouts.other
  const cardStyle = settings.cardStyles[layout]

  const [last] = useState(() => keep ? groupStore.lastUploads('subscriptions') : {})
  const feeds = useUploads(channels, last, true)
  const loading = channels.some(feeds.isWaiting)
  const uploads = useMemo(() => mergeUploads(feeds.uploads, sort)
    .filter(video => matchesFeedViewFilter(video, settings, hideShorts, undefined, { ignoreDuration: true })), [feeds.uploads, sort, settings, hideShorts])
  const page = uploads.slice(0, shown)
  const { durations, durationOf, isWaiting, ask } = useDurations(last)
  const videos = page.map(video => ({
    ...video,
    publishedText: formatAgo(video.publishedAt),
    durationSeconds: durationOf(video),
  })).filter(video => matchesFeedViewFilter(video, settings, hideShorts))
  // a duration filter hides a video until its duration is known
  const waiting = videos.length < page.length && page.some(isWaiting)

  // after the feeds, which change the page as they land, and for the channels on it alone: a list can hold hundreds
  useEffect(() => {
    if (!loading) ask(page)
  })

  useEffect(() => {
    if (keep) groupStore.keepLastUploads('subscriptions', [lastUploadsOf(channels, feeds, durationOf)])
  }, [keep, feeds.uploads, durations])

  return (
    <div css={style}>
      <div className='sorts' role='group' aria-label='Sort by'>
        {SORTS.map(option => (
          <button
            key={option.value}
            type='button'
            className={option.value === sort ? 'sort active' : 'sort'}
            aria-pressed={option.value === sort}
            onClick={() => setSort(option.value)}
          >
            {option.label}
          </button>
        ))}
        <FeedFilterChips />
        <FeedViewButtons
          surface='other'
          panelOpen={panelOpen}
          onTogglePanel={() => setPanelOpen(open => !open)}
        />
      </div>
      {loading && <ProgressBar label='Loading channels' value={feeds.answered} max={channels.length} />}
      <GroupSyncBanner showWhenSynced={false} />
      {feeds.failed.length > 0 ? <p className='notice'>{failedLine(feeds.failed.map(({ name }) => name))}</p> : undefined}
      {children}
      <VideoGrid
        videos={videos}
        fetching={waiting || (loading && uploads.length <= shown)}
        inlinePreview={signedIn}
        layout={layout}
        cardStyle={cardStyle}
        showDuration={settings.showDuration}
        showDescription={cardStyle.descriptionLines > 0}
        descriptionLines={cardStyle.descriptionLines}
      />
      {/* a new one for each page: one that stays in view, as filters hide most of a page, is not told again */}
      <FeedSentinel key={shown} onVisible={() => setShown(count => count + PAGE_SIZE)} disabled={waiting || uploads.length <= shown} />
      <FeedSettingsPanel surface='other' open={panelOpen} onClose={() => setPanelOpen(false)} />
    </div>
  )
}
