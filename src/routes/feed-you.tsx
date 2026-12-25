import type { ComponentChildren } from 'preact'

import type { VideoCardData } from '../components/video-card'
import type { FeedViewSettings } from '../feeds/settings'

import { css } from '@emotion/react'
import { Library } from 'lucide-react'
import { useQuery } from 'urql'
import { Link } from 'wouter'

import { useDocumentTitle, useMediaQuery } from '../app'
import { PHONE_VIEWPORT } from '../components/phone-navigation'
import { LIKED_VIDEOS_ID, playlistHrefFor, WATCH_LATER_ID } from '../components/playlist'
import { PlaylistCard } from '../components/playlist-card'
import { SignedOutPrompt } from '../components/signed-out-prompt'
import { VideoCard } from '../components/video-card'
import { matchesGlobalFeedRules } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { entryOf, useWatchedVideos } from '../history/watched'
import { playlistPolicy, playlistViewer } from '../player/playlist-data'
import { useOwnPlaylist } from '../playlists/page'
import { isOwnPlaylist, usePlaylistChanges } from '../playlists/store'
import { useSession } from '../session'
import { useSetting } from '../settings'

const YOU_HISTORY_QUERY = gql(`
  query YouHistory {
    history {
      sections {
        items {
          id
          title
          inlinePlayerParams
          thumbnail
          thumbnailSrcset
          animatedThumbnail
          durationSeconds
          viewCount
          publishedText
          isLive
          isShort
          progressPercent
          channel { id name avatar isVerified isVerifiedArtist }
          byline { text isVerified isVerifiedArtist }
          collaborators { id name avatar handle subscriberCountText isVerified isVerifiedArtist }
        }
      }
    }
  }
`)

// the same fields LibraryPlaylists selects: Playlist is keyed by id, so a field left null here would overwrite one a fuller read stored
const YOU_PLAYLISTS_QUERY = gql(`
  query YouPlaylists {
    playlists {
      items {
        id
        title
        thumbnail
        videoCountText
        channel { id name }
        mixVideoId
        mixNames
      }
    }
  }
`)

const YOU_PLAYLIST_QUERY = gql(`
  query YouPlaylist($id: ID!) {
    playlist(id: $id) {
      playlist { id }
      items {
        video {
          id
          title
          thumbnail
          thumbnailSrcset
          durationSeconds
          viewCount
          publishedText
          isLive
          isShort
          channel { id name isVerified isVerifiedArtist }
        }
      }
    }
  }
`)

const SHELF_SIZE = 12

const style = css`
  padding: 2.4rem 1.6rem;

  .shelf + .shelf {
    margin-top: 3.2rem;
  }

  .shelf-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.6rem;
    margin-bottom: 1.6rem;
  }

  .shelf-title {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .view-all {
    display: inline-flex;
    align-items: center;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .view-all:hover {
    background: var(--bg-hover);
  }

  .row {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(21rem, 1fr);
    grid-template-columns: repeat(auto-fill, minmax(21rem, 1fr));
    gap: 1.6rem;
    overflow-x: auto;
    margin: -0.8rem -0.8rem 0;
    padding: 0.8rem 0.8rem 1.6rem;
  }

  .empty {
    margin: 0;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }
`

const Shelf = (
  { title, href, empty, emptyText = 'No videos', children }: {
    title: string
    href: string
    empty: boolean
    emptyText?: string
    children: ComponentChildren
  },
) => (
  <section className='shelf' aria-label={title}>
    <div className='shelf-head'>
      <h2 className='shelf-title'>{title}</h2>
      <Link href={href} className='view-all' aria-label={`View all ${title.toLowerCase()}`}>View all</Link>
    </div>
    {empty ? <p className='empty'>{emptyText}</p> : <div className='row'>{children}</div>}
  </section>
)

const VideoShelf = ({ title, href, videos, fetching }: { title: string, href: string, videos: VideoCardData[], fetching: boolean }) => (
  <Shelf title={title} href={href} empty={!fetching && videos.length === 0}>
    {videos.slice(0, SHELF_SIZE).map(video => <VideoCard key={video.id} video={video} />)}
  </Shelf>
)

// no shelf for an empty answer: the playlist reader cannot read LockupView items yet, so a full list can come back empty and 'No videos' would be wrong
const PlaylistShelf = (
  { id, title, feedSettings, hideShorts }: { id: string, title: string, feedSettings: FeedViewSettings, hideShorts: boolean },
) => {
  const own = isOwnPlaylist(id)
  const kept = useOwnPlaylist(own ? id : undefined)
  const [{ data, fetching }] = useQuery({ query: YOU_PLAYLIST_QUERY, variables: { id }, pause: own })
  const items: readonly { video: VideoCardData }[] = (kept ?? data?.playlist)?.items ?? []
  const videos = items
    .map(item => item.video)
    .filter(video => matchesGlobalFeedRules(video, feedSettings, hideShorts, { ignoreWatched: true }))
  if (!fetching && videos.length === 0) return null
  return <VideoShelf title={title} href={playlistHrefFor(id)} videos={videos} fetching={fetching} />
}

const AccountHistory = () => {
  const hideShorts = useSetting('hideShorts')
  const feedSettings = useFeedViewSettings()
  const [{ data, fetching }] = useQuery({ query: YOU_HISTORY_QUERY })
  const videos = (data?.history.sections ?? [])
    .flatMap(section => section.items)
    .filter(video => matchesGlobalFeedRules(video, feedSettings, hideShorts, { ignoreWatched: true }))
  return <VideoShelf title='History' href='/feed/history' videos={videos} fetching={fetching} />
}

/** The library's playlists. FTube's own, while signed out of YouTube, get no shelf without any. */
const PlaylistShelves = ({ phone, signedIn }: { phone: boolean, signedIn: boolean }) => {
  const hideShorts = useSetting('hideShorts')
  const feedSettings = useFeedViewSettings()
  const [{ data, fetching }, reexecute] = useQuery({ query: YOU_PLAYLISTS_QUERY, requestPolicy: playlistPolicy() })
  usePlaylistChanges(!signedIn, reexecute)
  const playlists = (data?.playlists.items ?? [])
    .filter(playlist => playlist.id !== WATCH_LATER_ID && playlist.id !== LIKED_VIDEOS_ID)
    .slice(0, SHELF_SIZE)

  const directory = (signedIn || playlists.length > 0) && (
    <Shelf key='playlists' title='Playlists' href='/feed/playlists' empty={!fetching && playlists.length === 0} emptyText='No playlists'>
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
    </Shelf>
  )
  const saved = [
    <PlaylistShelf key={WATCH_LATER_ID} id={WATCH_LATER_ID} title='Watch later' feedSettings={feedSettings} hideShorts={hideShorts} />,
    signedIn && <PlaylistShelf key={LIKED_VIDEOS_ID} id={LIKED_VIDEOS_ID} title='Liked videos' feedSettings={feedSettings} hideShorts={hideShorts} />,
  ]
  return <>{phone ? [...saved, directory] : [directory, ...saved]}</>
}

/** What was watched in FTube itself. No shelf without any, as there is nothing to open. */
const OwnHistory = () => {
  const hideShorts = useSetting('hideShorts')
  const feedSettings = useFeedViewSettings()
  const videos = useWatchedVideos()
    .map(entryOf)
    .filter(video => matchesGlobalFeedRules(video, feedSettings, hideShorts, { ignoreWatched: true }))
  return videos.length > 0 ? <VideoShelf title='History' href='/feed/history' videos={videos} fetching={false} /> : null
}

const YouPage = () => {
  const phone = useMediaQuery(PHONE_VIEWPORT)
  useDocumentTitle(phone ? 'Library' : 'You')
  const session = useSession()
  const { ready, signedIn } = session

  return (
    <main css={style}>
      {ready
        ? (
          <>
            {signedIn ? <AccountHistory /> : <OwnHistory />}
            {playlistViewer(session) && <PlaylistShelves phone={phone} signedIn={signedIn} />}
            {!signedIn && (
              <SignedOutPrompt
                icon={Library}
                title='Enjoy your favorite videos'
                subtitle="Sign in to access videos that you've liked or saved on YouTube"
              />
            )}
          </>
        )
        : undefined}
    </main>
  )
}

export default YouPage
