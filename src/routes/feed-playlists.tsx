import type { LibraryPlaylistsQuery } from '../generated/graphql'

import { css } from '@emotion/react'
import { useState } from 'preact/hooks'
import { useQuery } from 'urql'

import { Like, Playlists, WatchLater } from '../components/symbols'
import { useDocumentTitle } from '../app'
import { DataFailure } from '../components/data-failure'
import { GroupSyncBanner } from '../components/group-sync-banner'
import { LIKED_VIDEOS_ID, WATCH_LATER_ID } from '../components/playlist'
import { PlaylistCard } from '../components/playlist-card'
import { SignedOutPrompt } from '../components/signed-out-prompt'
import { FeedSentinel, useInfiniteFeed } from '../components/use-infinite-feed'
import { gql } from '../generated'
import { playlistPolicy, playlistViewer } from '../player/playlist-data'
import { usePlaylistChanges } from '../playlists/store'
import { useSession } from '../session'

// no `updatedText` and no `privacy`: this feed cannot fill them, and Playlist is keyed by id in graphcache, so the nulls would overwrite what a /playlist read had stored
const LIBRARY_PLAYLISTS_QUERY = gql(`
  query LibraryPlaylists($cursor: String) {
    playlists(cursor: $cursor) {
      items {
        id
        title
        thumbnail
        videoCountText
        channel { id name }
        mixVideoId
        mixNames
      }
      cursor
    }
  }
`)

type LibraryPage = LibraryPlaylistsQuery['playlists']
type LibraryPlaylist = LibraryPage['items'][number]

const PINNED = [
  { id: WATCH_LATER_ID, title: 'Watch later', Icon: WatchLater },
  { id: LIKED_VIDEOS_ID, title: 'Liked videos', Icon: Like }
]

const FIRST_PAGE_SKELETONS = 12
const NEXT_PAGE_SKELETONS = 4

const style = css`
  padding: 2.4rem 1.6rem;

  .heading {
    margin: 0 0 2.4rem;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(25.6rem, 1fr));
    column-gap: 1.6rem;
    row-gap: 2.4rem;
  }

  .notice {
    padding: 2.4rem 0;
    font-size: 1.4rem;
    color: var(--text-secondary);
    text-align: center;
  }

  .prompt {
    max-width: 56rem;
    margin: 4.8rem auto 0;
    padding: 2.4rem;
    border-radius: 1.2rem;
    background: var(--bg-subtle);
    text-align: center;
  }

  .prompt h2 {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  @media (max-width: 500px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`

const cardSkeletonStyle = css`
  min-width: 0;
  animation: playlist-card-pulse 1.6s ease-in-out infinite;

  .cover {
    aspect-ratio: 16 / 9;
    border-radius: 1.2rem;
    background: var(--bg-elevated);
  }

  .bar {
    height: 1.6rem;
    border-radius: 0.4rem;
    background: var(--bg-elevated);
    margin-top: 1.2rem;
  }

  .bar.short {
    width: 60%;
    margin-top: 0.8rem;
  }

  @keyframes playlist-card-pulse {
    0%,
    100% {
      opacity: 1;
    }

    50% {
      opacity: 0.55;
    }
  }
`

const PlaylistCardSkeleton = () => (
  <div css={cardSkeletonStyle} aria-hidden='true'>
    <div className='cover' />
    <div className='bar' />
    <div className='bar short' />
  </div>
)

const PlaylistsFeedPage = () => {
  useDocumentTitle('Playlists')
  const session = useSession()
  const { ready, signedIn } = session
  const viewer = playlistViewer(session)
  const [loaded, setLoaded] = useState<LibraryPage[]>([])
  const [{ data, error, fetching }, reexecute] = useQuery({
    query: LIBRARY_PLAYLISTS_QUERY,
    variables: { cursor: loaded[loaded.length - 1]?.cursor },
    pause: !viewer,
    requestPolicy: playlistPolicy(),
  })
  usePlaylistChanges(ready && !signedIn, reexecute)
  const pinned = signedIn ? PINNED : PINNED.filter(({ id }) => id === WATCH_LATER_ID)

  const page = data?.playlists
  const { items, cursor } = useInfiniteFeed({
    pages: page ? [...loaded, page] : loaded,
    // annotated rather than inferred: an unannotated parameter lands on unknown here instead of tripping noImplicitAny
    key: (playlist: LibraryPlaylist) => playlist.id
  })
  const playlists = items.filter(playlist => !PINNED.some(pinned => pinned.id === playlist.id))

  const onMore = () => {
    if (!page?.cursor || fetching || error) return
    setLoaded(previous => previous[previous.length - 1] === page ? previous : [...previous, page])
  }

  if (!ready) {
    return (
      <main css={style}>
        <h1 className='heading'>Playlists</h1>
        <div className='grid'>
          {Array.from({ length: FIRST_PAGE_SKELETONS }, (_, index) => <PlaylistCardSkeleton key={index} />)}
        </div>
      </main>
    )
  }

  if (!viewer) {
    return (
      <main css={style}>
        <SignedOutPrompt
          icon={Playlists}
          title='Enjoy your playlists'
          subtitle="Sign in to access playlists that you've created or saved"
        />
      </main>
    )
  }

  return (
    <main css={style}>
      <h1 className='heading'>Playlists</h1>
      {!signedIn && <GroupSyncBanner showWhenSynced={false} />}
      {/* the pinned cards are known ids rather than results, so no fetch state can remove them */}
      <div className='grid'>
        {pinned.map(({ id, title, Icon }) => {
          const listed = items.find(playlist => playlist.id === id)
          return (
            <PlaylistCard
              key={id}
              id={id}
              title={title}
              thumbnail={listed?.thumbnail}
              videoCountText={listed?.videoCountText}
              fallbackIcon={Icon}
            />
          )
        })}
        {playlists.map(playlist => (
          <PlaylistCard
            key={playlist.id}
            id={playlist.id}
            title={playlist.title}
            thumbnail={playlist.thumbnail}
            videoCountText={playlist.videoCountText}
            channelName={playlist.channel?.name}
            mixVideoId={playlist.mixVideoId}
            mixNames={playlist.mixNames}
          />
        ))}
        {fetching
          ? Array.from(
            { length: playlists.length === 0 ? FIRST_PAGE_SKELETONS : NEXT_PAGE_SKELETONS },
            (_, index) => <PlaylistCardSkeleton key={`skeleton-${index}`} />,
          )
          : undefined}
      </div>
      {data && !fetching && !error && playlists.length === 0
        ? (
          <div className='prompt'>
            <h2>No playlists yet</h2>
          </div>
        )
        : undefined}
      {fetching && playlists.length > 0 ? <p className='notice'>Loading more…</p> : undefined}
      {error && !fetching ? <DataFailure error={error} reexecute={reexecute} /> : undefined}
      <FeedSentinel onVisible={onMore} disabled={fetching || Boolean(error) || !cursor} />
    </main>
  )
}

export default PlaylistsFeedPage
