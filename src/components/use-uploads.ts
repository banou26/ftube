import type { TypedDocumentNode } from '@graphql-typed-document-node/core'
import type { VideosNowQuery } from '../generated/graphql'
import type { GroupChannel } from '../groups/store'
import type { LastUploads, Upload } from '../groups/last-uploads'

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

const EVERY_KIND = question<Upload>(gql(`
  query ChannelFeedOfEveryKind($channelId: ID!) {
    videos: channelUploads(channelId: $channelId, includeDurations: false, everyKind: true) {
      id
      title
      description
      thumbnail
      viewCount
      publishedAt
      isShort
    }
  }
`))

const NOW = gql(`
  query VideosNow($ids: [ID!]!) {
    videos: videosNow(ids: $ids) {
      id
      durationSeconds
      viewCount
      publishedText
      isLive
      isUpcoming
      channel { id avatar }
    }
  }
`)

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
 * without videos failed. `ask` asks channels that have not answered within FRESH_MS, those nothing is known of ahead, and
 * `isDone` once all have. Only with `counting` does each answer draw the page, for the number alone. `onShow` is called
 * before answers are shown.
 */
const useAnswers = <Video extends { id: string, publishedAt?: string | null }>(
  { query, answered }: Question<Video>,
  last: Answers<Video>,
  { counting = false, onShow }: { counting?: boolean, onShow?: () => void } = {},
) => {
  const client = useClient()
  const [answers, setAnswers] = useState<Answers<Video>>(() => ({ ...last, ...Object.fromEntries(answered) }))
  const [, setCount] = useState(0)
  const [isDone, setDone] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [asked] = useState(() => new Set([...answered].flatMap(([channelId, { at }]) => Date.now() - at < FRESH_MS ? [channelId] : [])))
  const [heard] = useState(() => new Set(asked))
  const wanted = useRef<string[]>([])
  const asking = useRef(0)
  const unshown = useRef<Record<string, { videos: Video[] } | undefined>>({})
  const wait = useRef(FIRST_WAIT_MS)
  const showing = useRef<ReturnType<typeof setTimeout>>(undefined)

  const next = () => wanted.current.find(channelId => !asked.has(channelId))

  const show = () => {
    onShow?.()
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
      heard.add(channelId)
      if (counting) setCount(count => count + 1)
      showing.current ??= setTimeout(show, wait.current)
    }
    asking.current -= 1
    if (asking.current > 0) return
    show()
    setDone(true)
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
    setDone(asking.current === 0 && !next())
    while (asking.current < ASKED_AT_ONCE && next()) void askNext()
  }

  const retry = () => {
    const missing = wanted.current.filter(id => answers[id] && !answers[id].videos)
    if (!missing.length) return
    for (const id of missing) {
      asked.delete(id)
      heard.delete(id)
    }
    setDone(false)
    setAttempt(value => value + 1)
  }

  useEffect(() => () => {
    wanted.current = []
    clearTimeout(showing.current)
  }, [])

  return { answers, ask, isDone, retry, attempt, isHeard: (channelId: string) => heard.has(channelId) }
}

const failedAmong = (channels: readonly GroupChannel[], answers: Answers<unknown>) => channels.filter(({ id }) => answers[id] && !answers[id].videos)

/**
 * The long videos of `channels`, a list for each, those of the last visit until a channel answers. With them, how many
 * channels have answered, which are still to, and which failed to. For a page that shows the number, `counting`.
 */
export const useUploads = (channels: readonly GroupChannel[], last: LastUploads, counting = false) => {
  const { answers, ask, isDone, retry, attempt, isHeard } = useAnswers(FEED, last, { counting })
  const uploads = useMemo(() => channels.map(channel => (answers[channel.id]?.videos ?? []).map(video => ({ ...video, channel }))), [channels, answers])
  const channelIds = channels.map(({ id }) => id)

  useEffect(() => ask(channelIds), [channelIds.join(), attempt])

  return {
    uploads,
    answered: channelIds.filter(isHeard).length,
    videosOf: ({ id }: GroupChannel) => answers[id]?.videos,
    isDone,
    retry,
    isWaiting: ({ id }: GroupChannel) => !answers[id],
    failed: failedAmong(channels, answers),
  }
}

export type ChannelUpload = Upload & { channel: GroupChannel }

const only = (last: LastUploads, isIn: (video: Upload) => boolean | null | undefined): LastUploads =>
  Object.fromEntries(Object.entries(last).map(([channelId, { videos }]) => [channelId, { videos: videos.filter(isIn) }]))

/**
 * The same with the streams and Shorts of `channels`, which are asked for once all long videos are there. `onJoin` is
 * called before any of them are shown.
 */
export const useEveryUpload = (channels: readonly GroupChannel[], last: LastUploads, onJoin: () => void) => {
  const long = useUploads(channels, only(last, video => !video.isShort && !video.isStream), true)
  const others = useAnswers(EVERY_KIND, only(last, video => video.isShort || video.isStream), { counting: true, onShow: onJoin })
  const channelIds = channels.map(({ id }) => id)

  useEffect(() => {
    if (long.isDone) others.ask(channelIds)
  }, [long.isDone, channelIds.join(), others.attempt])

  const videos = useMemo(() => new Map(channels.map((channel) => {
    const own: Upload[] = long.videosOf(channel) ?? []
    const known = new Set(own.map(({ id }) => id))
    const joined = (others.answers[channel.id]?.videos ?? [])
      .filter(({ id }) => !known.has(id))
      // the feed of every kind tells a Short, and not a stream, which is what the feed of long videos lacks
      .map((video): Upload => ({ ...video, isStream: video.isStream ?? (!video.isShort && FEED.answered.has(channel.id)) }))
    return [channel.id, [...own, ...joined]]
  })), [channels, long.uploads, others.answers])

  return {
    long,
    uploads: useMemo(() => channels.map(channel => videos.get(channel.id)!.map((video): ChannelUpload => ({ ...video, channel }))), [videos]),
    answered: long.answered + channelIds.filter(others.isHeard).length,
    videosOf: (channel: GroupChannel) => long.videosOf(channel) && videos.get(channel.id),
    isDone: long.isDone && others.isDone,
    retry: () => {
      long.retry()
      others.retry()
    },
    isWaiting: (channel: GroupChannel) => long.isWaiting(channel) || !others.answers[channel.id],
    failed: [...new Set([...long.failed, ...failedAmong(channels, others.answers)])],
  }
}

/** What YouTube said of videos since the page loaded, by id. */
const told = new Map<string, VideosNowQuery['videos'][number]>()

// the rows that YouTube gives of a list at once (2026-12-26)
const ASKED_IN_ONE = 100

/**
 * What YouTube says of videos at the moment: how long they are, where `last` does not know, and which are live or to come.
 * `ask` asks once for those among `videos` whose length is not known, or whose channel has no picture, and with them for as
 * many of `spare` as there is room for. `onShow` is called before an answer is shown.
 */
export const useVideosNow = (last: LastUploads, onShow?: () => void) => {
  const client = useClient()
  const lengths = useMemo(() => new Map(Object.values(last).flatMap(({ videos }) => videos.map(video => [video.id, video.durationSeconds]))), [last])
  const [answers, setAnswers] = useState(() => new Map<string, VideosNowQuery['videos'][number] | undefined>(told))
  const [asked] = useState(() => new Set<string>())
  const isAsking = useRef(false)

  const durationOf = ({ id }: ChannelUpload) => answers.get(id)?.durationSeconds ?? lengths.get(id) ?? undefined

  const isUnknown = (video: ChannelUpload) => !asked.has(video.id) && !(durationOf(video) && video.channel.avatar)

  const ask = async (videos: readonly ChannelUpload[], spare: readonly ChannelUpload[] = []) => {
    if (isAsking.current || !videos.some(isUnknown)) return
    isAsking.current = true
    const ids = [...new Set([...videos, ...spare].filter(isUnknown).map(({ id }) => id))].slice(0, ASKED_IN_ONE)
    for (const id of ids) asked.add(id)
    const { data } = await client.query(NOW, { ids }, { requestPolicy: 'network-only' }).toPromise()
    isAsking.current = false
    for (const video of data?.videos ?? []) told.set(video.id, video)
    onShow?.()
    setAnswers(current => new Map([...current, ...ids.map(id => [id, told.get(id)] as const)]))
  }

  return {
    answers,
    durationOf,
    isWaiting: (video: ChannelUpload) => !durationOf(video) && !answers.has(video.id),
    ask,
  }
}

/** What is known of `channels`, for the next visit to start with. A channel without an answer is left out. */
export const lastUploadsOf = (
  channels: readonly GroupChannel[],
  { videosOf }: { videosOf: (channel: GroupChannel) => readonly Upload[] | undefined },
  durationOf: ReturnType<typeof useVideosNow>['durationOf'],
): LastUploads => Object.fromEntries(channels.flatMap((channel) => {
  const videos = videosOf(channel)
  return videos ? [[channel.id, { videos: videos.map(video => ({ ...video, durationSeconds: durationOf({ ...video, channel }) })) }]] : []
}))
