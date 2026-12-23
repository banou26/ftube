import type { TypedDocumentNode } from '@graphql-typed-document-node/core'
import type { GroupChannel } from '../groups/store'
import type { LastUploads } from '../groups/last-uploads'

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useClient } from 'urql'

import { gql } from '../generated'
import { inTurns } from '../groups/uploads'

type Question<Video> = {
  query: TypedDocumentNode<{ videos: Video[] }, { channelId: string }>
  /** What each channel answered last, and when. Other pages write their own texts over these videos in the client's cache. */
  answered: Map<string, { videos: Video[], at: number }>
}

const question = <Video,>(query: Question<Video>['query']): Question<Video> => ({ query, answered: new Map() })

// the feed has no live state or avatar, and Video is keyed by id: selecting those would write nulls over other views
const FEED = question(gql(`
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
`))

const DURATIONS = question(gql(`
  query ChannelDurations($channelId: ID!) {
    videos: channelDurations(channelId: $channelId) {
      id
      durationSeconds
    }
  }
`))

// the source starts ten reads a second, and a call that waits 90 seconds ends the engine, with the video it plays
const ASKED_AT_ONCE = 10

// a feed keeps its address for ten minutes (channel-feed.ts), and the relay its answer
const FRESH_MS = 10 * 60_000

// each time answers are shown the videos on the page move, so they wait for each other, twice as long every time
const FIRST_WAIT_MS = 100
const LONGEST_WAIT_MS = 5_000

type Answers<Video> = Record<string, { videos?: Video[] }>

/**
 * What each channel answered, by channel: its answer since the page loaded or that of `last`, until the next one. An answer
 * without videos failed. `ask` asks channels that have not answered within FRESH_MS, those nothing is known of ahead. Only
 * with `counting` does each answer draw the page, for the number alone.
 */
const useAnswers = <Video extends { id: string, publishedAt?: string | null }>(
  { query, answered }: Question<Video>,
  last: Answers<Video> = {},
  counting = false,
) => {
  const client = useClient()
  const [answers, setAnswers] = useState<Answers<Video>>(() => ({ ...last, ...Object.fromEntries(answered) }))
  const [, setHeard] = useState(0)
  const [asked] = useState(() => new Set([...answered].flatMap(([channelId, { at }]) => Date.now() - at < FRESH_MS ? [channelId] : [])))
  const wanted = useRef<string[]>([])
  const asking = useRef(0)
  const unshown = useRef<Record<string, { videos: Video[] } | undefined>>({})
  const wait = useRef(FIRST_WAIT_MS)
  const showing = useRef<ReturnType<typeof setTimeout>>(undefined)

  const next = () => wanted.current.find(channelId => !asked.has(channelId))

  const show = () => {
    clearTimeout(showing.current)
    showing.current = undefined
    wait.current = Math.min(wait.current * 2, LONGEST_WAIT_MS)
    const fresh = Object.entries(unshown.current)
    unshown.current = {}
    setAnswers(current => ({ ...current, ...Object.fromEntries(fresh.map(([channelId, data]) => [channelId, data ?? current[channelId] ?? {}])) }))
  }

  const askNext = async () => {
    asking.current += 1
    for (let channelId = next(); channelId; channelId = next()) {
      asked.add(channelId)
      const { data } = await client.query(query, { channelId }, { requestPolicy: 'network-only' }).toPromise()
      if (data) answered.set(channelId, { videos: data.videos, at: Date.now() })
      unshown.current[channelId] = data
      if (counting) setHeard(count => count + 1)
      showing.current ??= setTimeout(show, wait.current)
    }
    asking.current -= 1
    if (asking.current === 0) show()
  }

  const ask = (channelIds: readonly string[]) => {
    const known = channelIds.filter(channelId => answers[channelId]?.videos)
    const newest = (channelId: string) => answers[channelId]!.videos![0]?.publishedAt ?? ''
    const askedAt = (channelId: string) => answered.get(channelId)?.at ?? 0
    const start = Math.floor(Math.random() * known.length)
    wanted.current = [
      ...channelIds.filter(channelId => !answers[channelId]?.videos),
      // a short visit comes to the first few alone, so one with the newest video and one that was long not asked take turns
      ...inTurns([
        [...known].sort((a, b) => Number(newest(a) < newest(b)) - Number(newest(b) < newest(a))),
        [...known.slice(start), ...known.slice(0, start)]
          .sort((a, b) => askedAt(a) - askedAt(b) || Number(newest(a) !== '') - Number(newest(b) !== '')),
      ]),
    ]
    if (asking.current === 0) wait.current = FIRST_WAIT_MS
    while (asking.current < ASKED_AT_ONCE && next()) void askNext()
  }

  useEffect(() => () => {
    wanted.current = []
    clearTimeout(showing.current)
  }, [])

  return { answers, ask, isHeard: (channelId: string) => channelId in answers || channelId in unshown.current }
}

/**
 * The uploads of `channels`, a list for each, those of the last visit until a channel answers. With them, how many
 * channels have answered, which are still to, and which failed to. For a page that shows the number, `counting`.
 */
export const useUploads = (channels: readonly GroupChannel[], last: LastUploads, counting = false) => {
  const { answers, ask, isHeard } = useAnswers(FEED, last, counting)
  const uploads = useMemo(() => channels.map(channel => (answers[channel.id]?.videos ?? []).map(video => ({ ...video, channel }))), [channels, answers])
  const channelIds = channels.map(({ id }) => id)

  useEffect(() => ask(channelIds), [channelIds.join()])

  return {
    uploads,
    answered: channelIds.filter(isHeard).length,
    videosOf: ({ id }: GroupChannel) => answers[id]?.videos,
    isWaiting: ({ id }: GroupChannel) => !answers[id],
    failed: channels.filter(({ id }) => answers[id] && !answers[id].videos),
  }
}

export type ChannelUpload = ReturnType<typeof useUploads>['uploads'][number][number]

/** How long videos are, as `last` or their channels say. `ask` asks the channels of those among `videos` that it is not known of. */
export const useDurations = (last: LastUploads) => {
  const known = useMemo(() => new Map(Object.values(last).flatMap(({ videos }) => videos.map(video => [video.id, video.durationSeconds]))), [last])
  const { answers: durations, ask } = useAnswers(DURATIONS)
  const durationOf = ({ id, channel }: ChannelUpload) =>
    durations[channel.id]?.videos?.find(video => video.id === id)?.durationSeconds ?? known.get(id) ?? undefined
  return {
    durations,
    durationOf,
    isWaiting: (video: ChannelUpload) => !durationOf(video) && !durations[video.channel.id],
    ask: (videos: readonly ChannelUpload[]) => ask([...new Set(videos.filter(video => !durationOf(video)).map(({ channel }) => channel.id))]),
  }
}

/** What is known of `channels`, for the next visit to start with. A channel without an answer is left out. */
export const lastUploadsOf = (
  channels: readonly GroupChannel[],
  { videosOf }: Pick<ReturnType<typeof useUploads>, 'videosOf'>,
  durationOf: ReturnType<typeof useDurations>['durationOf'],
): LastUploads => Object.fromEntries(channels.flatMap((channel) => {
  const videos = videosOf(channel)
  return videos ? [[channel.id, { videos: videos.map(video => ({ ...video, durationSeconds: durationOf({ ...video, channel }) })) }]] : []
}))
