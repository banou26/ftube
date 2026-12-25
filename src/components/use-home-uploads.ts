import type { Places } from '../feeds/home-uploads'
import type { GroupChannel } from '../groups/store'
import type { ChannelUpload } from './use-uploads'
import type { VideoCardData } from './video-card'

import { useEffect, useMemo, useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { usesAccount } from '../engine/signed-in'
import { isWatchedVideo, parseRelativeAgeMs } from '../feeds/filter'
import { mixUploads } from '../feeds/home-uploads'
import { gql } from '../generated'
import { groupStore, uniqueById } from '../groups/store'
import { inTurns, mergeUploads } from '../groups/uploads'
import { useSession } from '../session'
import { formatAgo } from './format'
import { lastUploadsOf, useDurations, useUploads } from './use-uploads'

// a channel's feed says nothing of what was watched, and of a signed-in viewer only YouTube knows it
const WATCHED_QUERY = gql(`
  query WatchedLately {
    history {
      sections {
        items {
          id
          progressPercent
        }
      }
    }
  }
`)

type Upload = ChannelUpload & Pick<VideoCardData, 'publishedText' | 'progressPercent'>

const PAGE_SIZE = 60

/** So long places wait for new uploads where old ones are known. One channel can take far longer to answer. */
const PATIENCE_MS = 5_000

/** The places on the Home that was open last, by view, for going back to it. */
let lastPlaces = new Map<string, Places>()
/** The uploads on each Home that was refreshed since the page loaded. The next one shows others first. */
const shownBefore = new Set<string>()

const ageOf = ({ isLive, publishedText, publishedAt }: VideoCardData & { publishedAt?: string | null }) =>
  isLive ? 0 : parseRelativeAgeMs(publishedText, publishedAt) ?? 0

/**
 * The videos of Home's grid: YouTube's with uploads of the groups among them, where an undefined is one on its way. Once
 * YouTube has no more, the uploads go on by themselves. A `pressed` group shows all it has, the newest first: it is then
 * `alone`, without a need for more of YouTube's pages, and `waiting` while some of it is still to come. `more` shows the
 * next of what is known, and `shown` changes with each time.
 */
export const useHomeUploads = ({ groups, view, pressed, recommended, isEarly, ended, settings, passes, removed, fresh, refreshed }: {
  /** Those on Home, and the followed channels as one more. */
  groups: readonly { id: string, channels: readonly GroupChannel[] }[]
  /** Names what Home shows, since each view has places of its own. Empty for All. */
  view: string
  pressed: boolean
  recommended: readonly VideoCardData[]
  /** YouTube's first page is on its way. What there is until then is from before a refresh. */
  isEarly: boolean
  /** YouTube has no more videos, or a while none that Home shows. */
  ended: boolean
  /** What `passes` goes by: the same object until one of Home's settings changes. */
  settings: object
  /** Whether Home's filters let a video through, or would with `anyLength`, for one whose length is not known yet. */
  passes: (video: VideoCardData, anyLength: boolean) => boolean
  /** Whether a video, or its channel, was taken off Home by hand. */
  removed: (video: VideoCardData) => boolean
  /** Home is read anew, as a link to it or a refresh does. */
  fresh: boolean
  refreshed: boolean
}) => {
  const [places] = useState(() => {
    if (refreshed) for (const id of [...lastPlaces.values()].flat()) if (id) shownBefore.add(id)
    if (fresh) lastPlaces = new Map()
    return lastPlaces
  })
  const [last] = useState(() => groupStore.lastUploads('home'))
  const { ready } = useSession()
  const [shown, setShown] = useState(PAGE_SIZE)
  // what follows YouTube's last video stays while "Load more" looks for others, until a filter changes, which may have hidden them
  const endedViews = useMemo(() => new Set<string>(), [settings])
  // a channel of each group in turn, so that none waits for all of another's
  const channels = useMemo(() => uniqueById(inTurns(groups.map(group => group.channels))), [groups])
  const feeds = useUploads(channels, last)
  const { durations, durationOf, isWaiting: isLengthWaiting, ask: askLengths } = useDurations(last)
  const [history] = useQuery({
    query: WATCHED_QUERY,
    requestPolicy: fresh ? 'network-only' : 'cache-first',
    pause: channels.length === 0 || !usesAccount(),
  })

  const uploads = useMemo(() => {
    const progress = new Map(history.data?.history.sections.flatMap(({ items }) => items.map(({ id, progressPercent }) => [id, progressPercent])))
    const byChannel = new Map(channels.map(({ id }, index) => [id, feeds.uploads[index]!]))
    return groups.map(group => mergeUploads(group.channels.map(({ id }) => byChannel.get(id)!), 'latest')
      .map((video): Upload => ({ ...video, publishedText: formatAgo(video.publishedAt), progressPercent: progress.get(video.id) })))
  }, [groups, channels, feeds.uploads, history.data])
  const own = useMemo(() => new Set<unknown>(uploads.flat()), [uploads])
  const isOwn = (video: unknown): video is Upload => own.has(video)

  // a length filter lets one through until its length is known
  const isIn = (video: Upload) => passes({ ...video, durationSeconds: durationOf(video) }, isLengthWaiting(video))
  const waits = channels.some(feeds.isWaiting)
  const [isPatient, setPatient] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setPatient(false), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [])

  const mix = () => {
    const key = [view, ...groups.map(({ id }) => id)].join()
    // places are given once: not before YouTube's own videos are there, nor before it is known what was watched
    const mayGive = !isEarly && !history.fetching && !history.stale
    if (ended) endedViews.add(key)
    const mixed = mixUploads({
      recommended,
      groups: uploads,
      channels: channels.length,
      waiting: !mayGive || waits,
      patient: waits && isPatient,
      places: places.get(key) ?? [],
      rest: endedViews.has(key) ? shown : 0,
      // also one that was watched or removed since: the others stand still, and Undo brings it back there
      holds: isIn,
      takes: video => mayGive && !isWatchedVideo(video) && !removed(video) && isIn(video),
      wasShown: ({ id }) => shownBefore.has(id),
    })
    places.set(key, mixed.places)
    return mixed
  }

  const kept = pressed ? mergeUploads(uploads, 'latest').filter(video => !removed(video) && passes(video, true)) : []
  const byAge = () => {
    const theirs = new Set(recommended.map(({ id }) => id))
    const all = [...recommended, ...kept.filter(({ id }) => !theirs.has(id))]
      .map(video => ({ video, age: ageOf(video) })).sort((a, b) => a.age - b.age).map(({ video }) => video)
    return { videos: all.slice(0, shown), more: all.length > shown }
  }
  const alone = pressed && (waits || kept.length > shown || kept.some(isIn))
  const { videos, more }: { videos: (VideoCardData | Upload | undefined)[], more: boolean } = alone ? byAge() : mix()

  // a list by age changes until every channel has answered
  useEffect(() => {
    if (!alone || !waits) askLengths(videos.filter(isOwn))
  })

  // the followed channels are among the groups only once the session is known, and what is left out here is forgotten
  useEffect(() => {
    if (!view && ready) groupStore.keepLastUploads('home', groups.map(group => lastUploadsOf(group.channels, feeds, durationOf)))
  }, [view, ready, groups, feeds.uploads, durations])

  const cards = videos.flatMap((video): (VideoCardData | undefined)[] => {
    if (!isOwn(video)) return [video]
    if (removed(video) || !isIn(video)) return []
    const card = { ...video, durationSeconds: durationOf(video) }
    return [passes(card, false) ? card : undefined]
  })
  return {
    videos: cards,
    alone,
    /** Whether the groups have videos at all, also ones that the filters hide. */
    hasUploads: own.size > 0,
    waiting: alone && waits && cards.length < shown,
    shown,
    more: more ? () => setShown(count => count + PAGE_SIZE) : undefined,
  }
}
