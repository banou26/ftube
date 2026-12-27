import type { PostCardData } from '../components/post-card'
import type { VideoCardData } from '../components/video-card'
import type { RecommendationOrder } from '../feeds/recommendations'
import type { ChannelViewQuery } from '../generated/graphql'

/** Verified topic channel IDs. Technology uses the public hashtag because /tech belongs to one creator. */
export const EXPLORE_CHANNELS = {
  Music: 'UC-9-kyTW8ZkZNDHQJ6FgpwQ',
  Live: 'UC4R8DWoMoI7CAwX8_LjQHig',
  Gaming: 'UCOpNcN46UbXVtpKMrmU4Abg',
  News: 'UCYfdidRxbB8Qhf0Nx7ioOYw',
  Sports: 'UCEgdi0XIXXZ-qJOFPf4JSKw',
  Learning: 'UCtFRv9O2AHqOZjjynzrv-xg',
  'Fashion & Beauty': 'UCrpQ4p1Ql_hG8rKXIKM1MOQ',
} as const

export type Shelf = NonNullable<ChannelViewQuery['channel']['home']>['shelves'][number]
type Playlist = Shelf['playlists'][number]

/** A preview retains the real card type, including playlist charts and post-only News rows. */
export type ExploreCard = { video: VideoCardData } | { playlist: Playlist } | { post: PostCardData }

/** An available topic facet and the items supplied by its source. */
export type ExploreTab = { label: string, items: ExploreCard[] }

const unique = (items: ExploreCard[]) => {
  const seen = new Set<string>()
  return items.filter(item => {
    const id = 'video' in item ? item.video.id : 'post' in item ? item.post.id : item.playlist.id
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

// YouTube puts another sign between views and age on each topic's page, and here the topics stand in one row
const inOneForm = <Video extends object>(video: Video) => ({ ...video, viewCountIcon: undefined, metaDelimiter: undefined })

const videos = (shelf: Shelf): ExploreCard[] => [
  ...shelf.videos.map(video => ({ video: inOneForm(video) })),
  ...shelf.shorts.map(short => ({ video: { ...inOneForm(short), isShort: true } })),
]

const playlists = (shelf: Shelf): ExploreCard[] => shelf.playlists.map(playlist => ({ playlist }))

export const orderCards = (items: ExploreCard[], order?: RecommendationOrder) =>
  order ? order(items, card => 'video' in card ? card.video : undefined) : items

/** Pick from the entire category before capping the preview, so subsequent visits can reach later videos. */
export const categoryCards = (shelves: Shelf[], order?: RecommendationOrder) => orderCards(unique(shelves.flatMap(shelf => [
  ...videos(shelf),
  ...playlists(shelf),
  ...shelf.posts.map(post => ({ post })),
])), order).slice(0, 16)

/** Only expose New and Top Charts when YouTube returns those sections. */
export const musicTabs = (shelves: Shelf[]): ExploreTab[] => {
  const named = shelves.filter(shelf => /^new (this week|releases|music|& trending songs)$/i.test(shelf.title.trim()))
  // most countries have their new videos in a row with a title in their own language, the first one there with videos
  const releases = named.some(shelf => shelf.videos.length > 0) ? named
    : [...shelves.filter(shelf => shelf.videos.length > 0).slice(0, 1), ...named]
  const charts = shelves.filter(shelf => /^top charts$/i.test(shelf.title.trim()))
  return [
    { label: 'New', items: unique([...releases.flatMap(videos), ...releases.flatMap(playlists)]) },
    { label: 'Playlists', items: unique(shelves.flatMap(playlists)) },
    { label: 'Top Charts', items: categoryCards(charts) },
  ].filter(tab => tab.items.length > 0)
}

const trending = (shelf: Shelf) => /^(?:trending(?: (?:videos|now|shorts|movies|music|movie trailers))?|new & trending songs|artist on the rise trending)$/i.test(shelf.title.trim())

/** The retired global Trending feed returns Home. Mix only explicitly named topic trends, without inventing a ranking. */
export const trendingTabs = (sources: { Music: Shelf[], Gaming: Shelf[], Sports: Shelf[] }): ExploreTab[] => {
  const music = sources.Music.filter(trending)
  const gaming = sources.Gaming.filter(trending)
  const sports = sources.Sports.filter(trending)
  const rows = [music, gaming, sports].map(shelves => shelves.flatMap(videos))
  const now: ExploreCard[] = []
  const longest = Math.max(...rows.map(row => row.length))
  for (let i = 0; i < longest; i++) {
    for (const row of rows) {
      const item = row[i]
      if (item) now.push(item)
    }
  }
  const items = unique(now)
  const movies = [...music, ...gaming, ...sports].filter(shelf => /\bmovies?\b/i.test(shelf.title))
  return [
    { label: 'Now', items },
    { label: 'Music', items: unique(music.flatMap(videos)) },
    { label: 'Gaming', items: unique(gaming.flatMap(videos)) },
    { label: 'Movies', items: unique(movies.flatMap(videos)) },
    { label: 'Shorts', items: items.filter(item => 'video' in item && item.video.isShort) },
  ].filter(tab => tab.items.length > 0)
}
