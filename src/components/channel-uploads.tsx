import type { TypedDocumentNode } from '@graphql-typed-document-node/core'
import type { ComponentChildren } from 'preact'
import type { GroupChannel } from '../groups/store'
import type { UploadSort } from '../groups/uploads'

import { css } from '@emotion/react'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useClient } from 'urql'

import { matchesFeedViewFilter } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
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

// each time answers are shown the videos on the page move, so they wait for each other, twice as long every time
const FIRST_WAIT_MS = 100
const LONGEST_WAIT_MS = 5_000

type Answers<Video> = Record<string, { videos?: Video[] }>

/**
 * What `query` answers for each channel, by channel, and how many channels have an answer. The cached answers or `last`
 * come first, then every channel is asked again: those without an answer ahead, then those with the newest video. An
 * answer without videos failed.
 */
const useAnswers = <Video extends { id: string, publishedAt?: string | null }>(
  query: TypedDocumentNode<{ videos: Video[] }, { channelId: string }>,
  channelIds: string[],
  last: Answers<Video> = {},
) => {
  const client = useClient()
  const [answers, setAnswers] = useState(() => Object.fromEntries(channelIds.flatMap((channelId) => {
    const data: Answers<Video>[string] | undefined = client.readQuery(query, { channelId }, { requestPolicy: 'cache-only' })?.data ?? last[channelId]
    return data ? [[channelId, data]] : []
  })))
  const [, setHeard] = useState(0)
  const wanted = useRef<string[]>([])
  const asked = useRef(new Set<string>())
  const asking = useRef(0)
  const unshown = useRef<Record<string, { videos: Video[] } | undefined>>({})
  const wait = useRef(FIRST_WAIT_MS)
  const showing = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    const newest = (channelId: string) => channelId in answers ? answers[channelId]?.videos?.[0]?.publishedAt ?? '' : 'unknown'
    wanted.current = [...channelIds].sort((a, b) => Number(newest(a) < newest(b)) - Number(newest(b) < newest(a)))
    const next = () => wanted.current.find(channelId => !asked.current.has(channelId))
    const show = () => {
      clearTimeout(showing.current)
      showing.current = undefined
      wait.current = Math.min(wait.current * 2, LONGEST_WAIT_MS)
      const fresh = Object.entries(unshown.current)
      unshown.current = {}
      setAnswers(current => ({ ...current, ...Object.fromEntries(fresh.map(([channelId, data]) => [channelId, data ?? current[channelId] ?? {}])) }))
    }
    const ask = async () => {
      asking.current += 1
      for (let channelId = next(); channelId; channelId = next()) {
        asked.current.add(channelId)
        const { data } = await client.query(query, { channelId }, { requestPolicy: 'network-only' }).toPromise()
        unshown.current[channelId] = data
        setHeard(count => count + 1)
        showing.current ??= setTimeout(show, wait.current)
      }
      asking.current -= 1
      if (asking.current === 0) show()
    }
    if (asking.current === 0) wait.current = FIRST_WAIT_MS
    while (asking.current < ASKED_AT_ONCE && next()) void ask()
  }, [channelIds.join(',')])

  useEffect(() => () => {
    wanted.current = []
    clearTimeout(showing.current)
  }, [])

  return [answers, channelIds.filter(id => id in answers || id in unshown.current).length] as const
}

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

  const [last] = useState(() => keep ? groupStore.lastUploads() : {})
  const lastDurations = useMemo(() => new Map(Object.values(last).flatMap(({ videos }) => videos.map(video => [video.id, video.durationSeconds]))), [last])
  const [feeds, answered] = useAnswers(CHANNEL_FEED_QUERY, channels.map(({ id }) => id), last)
  const loading = channels.some(({ id }) => !feeds[id])
  const uploads = useMemo(() => mergeUploads(channels.map(channel => (feeds[channel.id]?.videos ?? []).map(video => ({ ...video, channel }))), sort)
    .filter(video => matchesFeedViewFilter(video, settings, hideShorts, undefined, { ignoreDuration: true })), [channels, feeds, sort, settings, hideShorts])
  const page = uploads.slice(0, shown)
  // after the feeds, which change the page as they land, and for the channels on it alone: a list can hold hundreds
  const [durations] = useAnswers(CHANNEL_DURATIONS_QUERY, loading ? [] : [...new Set(page.filter(({ id }) => !lastDurations.get(id)).map(({ channel }) => channel.id))])
  const durationOf = (channelId: string, videoId: string) =>
    durations[channelId]?.videos?.find(({ id }) => id === videoId)?.durationSeconds ?? lastDurations.get(videoId)
  const videos = page.map(video => ({
    ...video,
    publishedText: formatAgo(video.publishedAt),
    durationSeconds: durationOf(video.channel.id, video.id),
  })).filter(video => matchesFeedViewFilter(video, settings, hideShorts))
  // a duration filter hides a video until its duration is known
  const waiting = videos.length < page.length && page.some(({ id, channel }) => !lastDurations.get(id) && !durations[channel.id])
  const failed = channels.filter(({ id }) => feeds[id] && !feeds[id].videos)

  useEffect(() => {
    if (!keep) return
    groupStore.keepLastUploads(Object.fromEntries(channels.flatMap(({ id: channelId }) => {
      const uploads = feeds[channelId]?.videos
      return uploads ? [[channelId, { videos: uploads.map(video => ({ ...video, durationSeconds: durationOf(channelId, video.id) ?? undefined })) }]] : []
    })))
  }, [keep, feeds, durations])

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
