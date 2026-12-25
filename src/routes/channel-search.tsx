import type { TargetedEvent } from 'preact'
import type { ChannelTab, ChannelViewQuery } from '../generated/graphql'
import type { ChannelPlaylist, ChannelPost, ChannelVideo, SearchKind } from './channel-matches'

import { css } from '@emotion/react'
import { useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { FeedViewButtons } from '../components/feed-view-controls'
import { PlaylistCard } from '../components/playlist-card'
import { PostCard } from '../components/post-card'
import { chipStyle, pillStyle } from '../components/ui/choice-styles'
import { VideoCard } from '../components/video-card'
import { FeedGrid } from '../components/video-grid'
import { useFeedViewSettings } from '../feeds/settings'
import { ChannelViewDocument, CommunityPostsDocument } from '../generated/graphql'
import { useSetting } from '../settings'
import { channelMatches, SEARCH_KINDS } from './channel-matches'

const style = css`
  min-width: 0;

  .search-bar, .search-types, .search-more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }
  .search-bar { padding: 1.6rem 0; }
  .search-types button { ${chipStyle} }
  .search-more { margin-top: 2.4rem; }
  .search-more button, select { ${pillStyle} }
  select { max-width: 100%; }
  mark {
    background: color-mix(in srgb, var(--brand) 20%, var(--bg-base));
    color: var(--text-primary);
    border-radius: 0.2rem;
  }
  .post { min-width: 0; overflow-wrap: anywhere; }
  .post-footer { flex-wrap: wrap; }
  .post .post-images { grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr)); }
  .post .post-video { --compact-thumb-width: min(44%, 21rem); }
  .list .card { width: min(36rem, 100%); }
  .search-message { color: var(--text-secondary); margin: 1.6rem 0; font-size: 1.4rem; }
  @media (max-width: 480px) {
    .search-types { gap: 0.4rem; }
    .search-types button { padding-inline: 0.8rem; font-size: 1.3rem; }
  }
`

type Page<T> = { items: readonly T[], cursor?: string | null }

/** Additional channel feeds start with one page each. A viewer can search each next page independently. */
const usePages = <T,>() => {
  const [state, set] = useState<{ items: readonly T[], cursor?: string, seen: string[] }>({ items: [], seen: [] })
  return {
    cursor: state.cursor,
    append: (page?: Page<T>) => {
      const items = page ? [...state.items, ...page.items] : state.items
      const cursor = page?.cursor
      const more = cursor && !state.seen.includes(cursor)
        ? () => set({ items, cursor, seen: [...state.seen, cursor] })
        : undefined
      return { items, more }
    },
  }
}

const useTabMatches = <T,>(id: string, tab: 'VIDEOS' | 'PLAYLISTS', query: string, enabled: boolean, pick: (page: ChannelViewQuery['channel']['videos']) => readonly T[]) => {
  const pages = usePages<T>()
  const [{ data, fetching, operation, error }, retry] = useQuery({
    query: ChannelViewDocument, variables: { id, tab, query, cursor: pages.cursor }, pause: !enabled,
  })
  const current = enabled && operation?.variables.id === id && operation.variables.cursor === pages.cursor && data?.channel.tab === tab
    ? data.channel.videos : undefined
  const result = pages.append(current && { items: pick(current), cursor: current.cursor })
  return { ...result, fetching: enabled && fetching, retry: enabled && error ? () => retry({ requestPolicy: 'network-only' }) : undefined }
}

const usePostMatches = (channelId: string, enabled: boolean) => {
  const pages = usePages<ChannelPost>()
  const [{ data, fetching, operation, error }, retry] = useQuery({
    query: CommunityPostsDocument, variables: { channelId, cursor: pages.cursor }, pause: !enabled,
  })
  const current = enabled && operation?.variables.channelId === channelId && operation.variables.cursor === pages.cursor
    ? data?.communityPosts : undefined
  return { ...pages.append(current), fetching: enabled && fetching, retry: enabled && error ? () => retry({ requestPolicy: 'network-only' }) : undefined }
}

type Source = { label: string, more?: () => void, retry?: () => void, fetching: boolean }

export const ChannelSearchResults = ({ channel, query, available, native, playlists, main }: {
  channel: ChannelViewQuery['channel']['channel']
  query: string
  available: readonly ChannelTab[]
  native: readonly ChannelVideo[]
  playlists: readonly ChannelPlaylist[]
  main: Source
}) => {
  const [kind, setKind] = useState<SearchKind>('All')
  const [newest, setNewest] = useState(false)
  const settings = useFeedViewSettings()
  const hideShorts = useSetting('hideShorts')
  const layout = settings.layouts.channel
  const cardStyle = settings.cardStyles[layout]
  const canSearch = available.includes('SEARCH')
  const extra = useTabMatches(channel.id, 'VIDEOS', query, !canSearch && available.includes('VIDEOS'), page => page.items)
  const lists = useTabMatches(channel.id, 'PLAYLISTS', query, available.includes('PLAYLISTS'), page => page.playlists)
  const posts = usePostMatches(channel.id, available.includes('COMMUNITY'))
  const items = channelMatches({ videos: native, playlists }, { videos: extra.items, playlists: lists.items }, posts.items, {
    channel, query, kind, newest, settings, hideShorts,
  })
  const sources: Source[] = [
    ...(canSearch && kind !== 'Posts' ? [main] : []),
    ...(kind === 'All' || kind === 'Videos' ? [{ label: 'videos', ...extra }] : []),
    ...(kind === 'All' || kind === 'Posts' ? [{ label: 'posts', ...posts }] : []),
    ...(kind === 'All' || kind === 'Playlists' ? [{ label: 'playlists', ...lists }] : []),
  ]
  const pending = sources.some(source => source.fetching)
  const partial = sources.some(source => source.more || source.retry)
  return (
    <section css={style} aria-label='Channel search results'>
      <div className='search-bar'>
        <div className='search-types' role='group' aria-label='Result type'>
          {SEARCH_KINDS.map(name => (
            <button key={name} type='button' aria-pressed={name === kind} onClick={() => setKind(name)}>{name}</button>
          ))}
        </div>
        <select aria-label='Sort channel results' value={newest ? 'latest' : 'relevance'}
          onChange={(event: TargetedEvent<HTMLSelectElement>) => setNewest(event.currentTarget.value === 'latest')}>
          <option value='relevance'>Relevance</option>
          <option value='latest'>Newest loaded</option>
        </select>
        <FeedViewButtons surface='channel' />
      </div>
      <FeedGrid layout={layout} cardStyle={cardStyle} variant='channel'>
        {items.map(match => {
          if (match.kind === 'Videos') {
            const video = match.video
            return <VideoCard key={`video:${video.id}`} video={video} variant='channel' layout={layout}
              highlight={query} showDuration={settings.showDuration} thumbnailPosition={cardStyle.thumbPosition}
              showDescription={cardStyle.descriptionLines > 0} descriptionLines={cardStyle.descriptionLines} />
          }
          if (match.kind === 'Playlists') {
            return <PlaylistCard key={`playlist:${match.playlist.id}`} {...match.playlist} highlight={query} />
          }
          return <PostCard key={`post:${match.post.id}`} post={match.post} highlight={query} />
        })}
      </FeedGrid>
      {pending
        ? <p role='status' className='search-message'>Searching this channel…</p>
        : !items.length && <p role='status' className='search-message'>{partial ? 'No matches in the items checked.' : 'No matches on this channel.'}</p>}
      {partial && (
        <div className='search-more'>
          {sources.map(source => source.retry || source.more ? (
            <button type='button' key={source.label} disabled={source.fetching} onClick={source.retry ?? source.more}>
              {source.retry ? 'Retry' : 'Search more'} {source.label}
            </button>
          ) : null)}
        </div>
      )}
    </section>
  )
}
