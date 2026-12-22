import type { TypedDocumentNode } from '@graphql-typed-document-node/core'
import type { ComponentChildren } from 'preact'
import type { GroupChannel } from '../groups/store'
import type { UploadSort } from '../groups/uploads'

import { css } from '@emotion/react'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useClient } from 'urql'

import { matchesFeedViewFilter } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { mergeUploads } from '../groups/uploads'
import { useSession } from '../session'
import { useSetting } from '../settings'
import { FeedSettingsPanel } from './feed-settings-panel'
import { FeedFilterChips, FeedViewButtons } from './feed-view-controls'
import { formatAgo } from './format'
import GroupSyncBanner from './group-sync-banner'
import { ProgressBar } from './ui/progress-bar'
import { FeedSentinel } from './use-infinite-feed'
import { VideoGrid } from './video-grid'

// the feed has no live state or avatar, and Video is keyed by id: selecting those would write nulls over other views
const CHANNEL_FEED_QUERY = gql(`
  query ChannelFeed($channelId: ID!) {
    videos: channelUploads(channelId: $channelId, includeDurations: false) {
      id
      title
      description
      thumbnail
      viewCount
      publishedAt
    }
  }
`)

const CHANNEL_DURATIONS_QUERY = gql(`
  query ChannelDurations($channelId: ID!) {
    videos: channelDurations(channelId: $channelId) {
      id
      durationSeconds
    }
  }
`)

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

// the source starts ten reads a second, and a call that waits 90 seconds ends the engine, with the video it plays
const ASKED_AT_ONCE = 10

/**
 * What `query` answers for each channel, by channel: the cached answers at first, then every channel is asked again,
 * those without an answer ahead. An answer without videos failed.
 */
const useAnswers = <Video,>(query: TypedDocumentNode<{ videos: Video[] }, { channelId: string }>, channelIds: string[]) => {
  const client = useClient()
  const [answers, setAnswers] = useState<Record<string, { videos?: Video[] }>>(() => Object.fromEntries(channelIds.flatMap((channelId) => {
    const data = client.readQuery(query, { channelId }, { requestPolicy: 'cache-only' })?.data
    return data ? [[channelId, data]] : []
  })))
  const wanted = useRef<string[]>([])
  const asked = useRef(new Set<string>())
  const asking = useRef(0)

  useEffect(() => {
    wanted.current = [...channelIds].sort((a, b) => Number(a in answers) - Number(b in answers))
    const next = () => wanted.current.find(channelId => !asked.current.has(channelId))
    const ask = async () => {
      asking.current += 1
      for (let channelId = next(); channelId; channelId = next()) {
        asked.current.add(channelId)
        const { data } = await client.query(query, { channelId }, { requestPolicy: 'network-only' }).toPromise()
        setAnswers(current => ({ ...current, [channelId]: data ?? current[channelId] ?? {} }))
      }
      asking.current -= 1
    }
    while (asking.current < ASKED_AT_ONCE && next()) void ask()
  }, [channelIds.join(',')])

  useEffect(() => () => {
    wanted.current = []
  }, [])

  return answers
}

const failedLine = (names: string[]) => {
  const shown = names.slice(0, FAILED_NAMES_SHOWN).join(', ')
  const rest = names.length - FAILED_NAMES_SHOWN
  return `Could not load ${shown}${rest > 0 ? ` and ${rest} more` : ''}`
}

/** The newest uploads of `channels` in one grid, with its sort and view controls. `children` go above the grid. */
export const ChannelUploads = ({ channels, children }: { channels: readonly GroupChannel[], children?: ComponentChildren }) => {
  const { signedIn } = useSession()
  const [sort, setSort] = useState<UploadSort>('latest')
  const [shown, setShown] = useState(PAGE_SIZE)
  const [panelOpen, setPanelOpen] = useState(false)
  const hideShorts = useSetting('hideShorts')
  const settings = useFeedViewSettings()
  const layout = settings.layouts.other
  const cardStyle = settings.cardStyles[layout]

  const feeds = useAnswers(CHANNEL_FEED_QUERY, channels.map(({ id }) => id))
  const answered = channels.filter(({ id }) => feeds[id]).length
  const loading = answered < channels.length
  const uploads = mergeUploads(channels.map(channel => (feeds[channel.id]?.videos ?? []).map(video => ({ ...video, channel }))), sort)
    .filter(video => matchesFeedViewFilter(video, settings, hideShorts, undefined, { ignoreDuration: true }))
  const page = uploads.slice(0, shown)
  // after the feeds, which change the page as they land, and for the channels on it alone: a list can hold hundreds
  const durations = useAnswers(CHANNEL_DURATIONS_QUERY, loading ? [] : [...new Set(page.map(({ channel }) => channel.id))])
  const videos = page.map(video => ({
    ...video,
    publishedText: formatAgo(video.publishedAt),
    durationSeconds: durations[video.channel.id]?.videos?.find(({ id }) => id === video.id)?.durationSeconds,
  })).filter(video => matchesFeedViewFilter(video, settings, hideShorts))
  // a duration filter hides a video until its duration is known
  const waiting = videos.length < page.length && page.some(({ channel }) => !durations[channel.id])
  const failed = channels.filter(({ id }) => feeds[id] && !feeds[id].videos)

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
      {loading && <ProgressBar label='Loading channels' value={answered} max={channels.length} />}
      <GroupSyncBanner showWhenSynced={false} />
      {failed.length > 0 ? <p className='notice'>{failedLine(failed.map(({ name }) => name))}</p> : undefined}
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
