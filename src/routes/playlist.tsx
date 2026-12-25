import type { TargetedEvent } from 'preact'

import type { LibraryKind } from '../feeds/library'
import type { PlaylistViewQuery } from '../generated/graphql'
import type { PlaylistOrder } from './playlist-view'

import { css } from '@emotion/react'
import { CircleUserRound, ListPlus, ListVideo, Pencil, Shuffle, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useClient, useMutation, useQuery } from 'urql'
import { Link, useLocation, useSearch } from 'wouter'

import { useDocumentTitle } from '../app'
import { CreatorLink } from '../components/creator-link'
import { DataFailure, lineFor } from '../components/data-failure'
import { OpenOriginalOnceButton } from '../components/open-original-once'
import { FeedViewButtons } from '../components/feed-view-controls'
import { formatCount, formatDuration } from '../components/format'
import { LibraryTypeFilter } from '../components/library-filters'
import { linkifyRuns } from '../components/linkify'
import { LIKED_VIDEOS_ID, playlistHrefFor, WATCH_LATER_ID } from '../components/playlist'
import { setQueueShuffle } from '../components/playlist-panel'
import { RichText } from '../components/rich-text'
import { Delete, Downloads, Play, Search, Share } from '../components/symbols'
import { openDialogFromButton } from '../components/ui/dialog'
import { showToast } from '../components/ui/toast'
import { FeedSentinel } from '../components/use-infinite-feed'
import { VideoCard, VideoCardSkeleton, watchHrefFor } from '../components/video-card'
import { VideoCardCompact, VideoCardCompactSkeleton } from '../components/video-card-compact'
import { matchesLibraryKind } from '../feeds/library'
import { useFeedViewSettings } from '../feeds/settings'
import { gql } from '../generated'
import { DeleteCreatedPlaylistDocument } from '../generated/graphql'
import { FTUBE_ORIGIN } from '../origins'
import { playlistAuthScope, playlistViewer } from '../player/playlist-data'
import { useOwnPlaylist } from '../playlists/page'
import { isOwnPlaylist, playlistStore } from '../playlists/store'
import { useSession } from '../session'
import { useSetting } from '../settings'
import { signIn } from '../sign-in'
import { PLAYLIST_UNAVAILABLE } from '../sources/types'
import { showUndoableToast } from '../undo'
import { AddVideoDialog, DeletePlaylistDialog, DownloadVideoDialog, RenamePlaylistDialog } from './playlist-dialogs'
import { PlaylistAccountError } from './playlist-bulk'
import { verifyPlaylistViewer } from './playlist-edits'
import { usePlaylistSelection } from './playlist-selection'
import { playlistRows, playlistRuntime, searchPlaylist } from './playlist-view'

const PLAYLIST_VIEW_QUERY = gql(`
  query PlaylistView($id: ID!, $cursor: String) {
    playlist(id: $id, cursor: $cursor) {
      playlist {
        id
        title
        description
        thumbnail
        videoCountText
        viewCountText
        updatedText
        privacy
        isEditable
        canDelete
        canReorder
        bylineText
        hiddenVideosText
        channel { id name avatar }
      }
      items {
        setVideoId
        index
        video {
          id
          title
          thumbnail
          thumbnailSrcset
          durationSeconds
          isMusic
          viewCount
          viewCountIcon
          publishedText
          metaDelimiter
          isLive
          isShort
          isUpcoming
          isMembersOnly
          badges
          channel { id name isVerified isVerifiedArtist }
          byline { text isVerified isVerifiedArtist }
        }
      }
      cursor
    }
  }
`)

// only identity is selected back: the write cannot recompute a localized count, so `videoCountText` would overwrite the cached one (src/worker/schema.gql)
const REMOVE_FROM_PLAYLIST = gql(`
  mutation RemoveFromPlaylist($playlistId: ID!, $setVideoIds: [ID!]!) {
    removeFromPlaylist(playlistId: $playlistId, setVideoIds: $setVideoIds) {
      id
    }
  }
`)

const RESTORE_TO_PLAYLIST = gql(`
  mutation RestoreToPlaylist($playlistId: ID!, $videoIds: [ID!]!) {
    addToPlaylist(playlistId: $playlistId, videoIds: $videoIds) {
      id
      addedSetVideoId
    }
  }
`)

const MOVE_PLAYLIST_ITEM = gql(`
  mutation MovePlaylistItem($playlistId: ID!, $setVideoId: ID!, $afterSetVideoId: ID) {
    movePlaylistItem(playlistId: $playlistId, setVideoId: $setVideoId, afterSetVideoId: $afterSetVideoId) {
      id
    }
  }
`)

const RENAME_PLAYLIST = gql(`
  mutation RenamePlaylist($id: ID!, $title: String!) {
    renamePlaylist(id: $id, title: $title) {
      id
      title
    }
  }
`)

type PlaylistViewPage = PlaylistViewQuery['playlist']

const SKELETON_ROWS = 8
/** How many rows of FTube's own playlist are drawn at once, as many as a page of YouTube's has. */
const DRAWN_ROWS = 100

const style = css`
  max-width: 140rem;
  margin: 0 auto;
  padding: 2.4rem 1.6rem;
  container: playlist / inline-size;

  .playlist-summary {
    position: relative;
    min-width: 0;
    padding: 2rem;
    border-radius: 1.2rem;
    background: var(--bg-subtle);
    overflow: hidden;
    isolation: isolate;
  }

  /* Dark cover-tinted hero surface in both themes so text, links and buttons
     keep AA+ contrast regardless of page theme or cover brightness. */
  .playlist-summary.ambient {
    background: #1a1a1a;
    --text-primary: #ffffff;
    --text-secondary: rgba(255, 255, 255, 0.78);
    --text-tertiary: rgba(255, 255, 255, 0.65);
    --accent: #8acbff;
    --bg-inverse: #ffffff;
    --bg-inverse-hover: rgba(255, 255, 255, 0.85);
    --text-inverse: #0f0f0f;
    --bg-chip: rgba(255, 255, 255, 0.16);
    --bg-chip-hover: rgba(255, 255, 255, 0.26);
    --bg-hover: rgba(255, 255, 255, 0.16);
  }

  .ambient-backdrop {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .ambient-backdrop img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: blur(40px) saturate(1.4);
    transform: scale(1.25);
  }

  .ambient-backdrop::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(
      180deg,
      rgba(15, 15, 15, 0.4) 0%,
      rgba(15, 15, 15, 0.72) 45%,
      rgba(15, 15, 15, 0.88) 100%
    );
  }

  .summary-content {
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-columns: clamp(20rem, 26%, 32rem) minmax(0, 1fr);
    align-items: center;
    column-gap: 2.4rem;
  }

  .summary-content > .cover { grid-row: 1 / span 2; }
  .identity { align-self: end; min-width: 0; }
  .summary-content > .details { align-self: start; min-width: 0; }


  .cover {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 1.2rem;
    overflow: hidden;
    background: var(--bg-elevated);
  }

  .playlist-summary.ambient .cover {
    box-shadow: 0 0.4rem 2.4rem rgba(0, 0, 0, 0.28);
  }

  .cover img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .cover-fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    color: var(--text-tertiary);
  }

  .heading {
    margin: 0;
    font-size: 2.4rem;
    font-weight: 700;
    line-height: 3rem;
    color: var(--text-primary);
    overflow-wrap: anywhere;
  }

  .owner {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    width: fit-content;
    max-width: 100%;
    margin-top: 0.6rem;
    font-size: 1.4rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .owner-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .avatar {
    flex: none;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .avatar img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .avatar.fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.2rem;
  }

  .stats {
    margin-top: 0.4rem;
    font-size: 1.2rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
  }

  .description-wrap {
    max-width: 68ch;
    margin-top: 0.8rem;
  }

  .description {
    font-size: 1.2rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .description.clamped {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    max-height: 3.6rem;
    overflow: hidden;
  }

  .description-toggle {
    display: inline-block;
    margin-top: 0.4rem;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
    cursor: pointer;
  }

  .description-toggle:hover {
    text-decoration: underline;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    margin-top: 1.2rem;
  }

  .pill {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-inverse);
    color: var(--text-inverse);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .pill:hover {
    background: var(--bg-inverse-hover);
  }

  .pill.secondary {
    background: var(--bg-chip);
    color: var(--text-primary);
  }

  .pill.secondary:hover {
    background: var(--bg-chip-hover);
  }

  .round {
    flex: none;
    width: 3.6rem;
    height: 3.6rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: var(--bg-chip);
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .round:hover {
    background: var(--bg-chip-hover);
  }

  .summary-skeleton {
    animation: playlist-summary-pulse 1.6s ease-in-out infinite;
  }

  .summary-skeleton .cover {
    background: var(--bg-chip);
  }

  .skel-bar,
  .skel-avatar,
  .skel-pill,
  .skel-round {
    background: var(--bg-chip);
  }

  .skel-bar {
    height: 1.4rem;
    border-radius: 0.4rem;
  }

  .skel-title {
    width: 78%;
    height: 3rem;
    border-radius: 0.6rem;
  }

  .skel-owner {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    margin-top: 1.2rem;
  }

  .skel-avatar {
    flex: none;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
  }

  .skel-owner-name {
    width: min(12rem, 70%);
  }

  .skel-stats {
    margin-top: 0.4rem;
    width: 56%;
    height: 1.8rem;
  }

  .skel-desc {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    margin-top: 1.2rem;
  }

  .skel-desc-short {
    width: 68%;
  }

  .skel-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    margin-top: 1.6rem;
  }

  .skel-pill {
    width: 9rem;
    height: 3.6rem;
    border-radius: 1.8rem;
  }

  .skel-round {
    flex: none;
    width: 3.6rem;
    height: 3.6rem;
    border-radius: 50%;
  }

  @keyframes playlist-summary-pulse {
    0%,
    100% {
      opacity: 1;
    }

    50% {
      opacity: 0.55;
    }
  }

  .playlist-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 1.2rem;
    margin: 2rem 0 1.6rem;
  }

  /* Reserve the responsive filter rows while the account is loading, without accepting temporary guest input. */
  .playlist-toolbar[aria-hidden='true'] { visibility: hidden; }
  .selection-skeleton { height: 5.6rem; }
  .row-skeleton::before { content: ''; flex: none; width: 3.6rem; }

  .playlist-search {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
    flex: 1 1 24rem;
    max-width: 40rem;
    padding-inline: 1.2rem;
    height: 3.8rem;
    color: var(--text-secondary);
    border: 1px solid var(--border-strong);
    border-radius: 2rem;
    background: var(--bg-input);
  }

  .playlist-search:focus-within { border-color: var(--accent-focus); }

  .playlist-search input {
    min-width: 0;
    flex: 1;
    height: 100%;
    border: 0;
    padding: 0;
    outline: none;
    color: var(--text-primary);
    background: transparent;
    font-size: 1.4rem;
  }

  .playlist-order {
    max-width: 100%;
    background: var(--bg-chip);
    color: var(--text-primary);
    padding: 0 1rem;
    height: 3.6rem;
    border: none;
    border-radius: 0.8rem;
    font: inherit;
    font-size: 1.4rem;
    cursor: pointer;
  }

  .coverage {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
    margin-bottom: 1.2rem;
    color: var(--text-secondary);
    font-size: 1.3rem;
  }

  .coverage button {
    border: 0;
    padding: 0.4rem;
    background: transparent;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }

  .rows.grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 26rem), 1fr));
    gap: 2rem 1.6rem;
    align-items: start;
  }

  .grid :is(.row, .row-skeleton) { flex-wrap: wrap; align-items: flex-start; }
  .grid .card { flex-basis: 100%; order: 1; }
  /* narrower cards than in the other grids: the views go below the names where one line does not hold both */
  .grid .subline { flex-wrap: wrap; row-gap: 0; }
  .grid .remove { margin-left: auto; opacity: 1; }

  .row,
  .row-skeleton {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
    padding: 0.4rem;
    border-radius: 0.8rem;
  }

  .row {
    transition: background 0.15s ease;
  }

  .row:hover {
    background: var(--bg-hover);
  }

  .row.playing {
    background: var(--bg-selected);
  }

  .number {
    flex: none;
    width: 2.4rem;
    text-align: center;
    font-size: 1.2rem;
    color: var(--text-tertiary);
  }

  .card {
    flex: 1;
    min-width: 0;
  }

  /* youtube.com's playlist rows keep their ⋮ up without a hover, where the other compact rows show it on hover */
  .card .more {
    opacity: 1;
  }

  .remove {
    flex: none;
    width: 2.4rem;
    height: 2.4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    opacity: 0;
    transition: background 0.15s ease, opacity 0.15s ease;
  }

  .row:hover .remove,
  .remove:focus-visible {
    opacity: 1;
  }

  .remove:hover {
    background: var(--bg-hover);
  }

  .remove:disabled {
    cursor: default;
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

  .sign-in {
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    height: 3.6rem;
    margin-top: 1.6rem;
    padding: 0 1.5rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--accent);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .sign-in:hover {
    background: var(--accent-hover);
    border-color: transparent;
  }

  @media (hover: none) {
    .row .remove { opacity: 1; }
  }

  @container playlist (max-width: 68rem) {
    .playlist-summary { padding: 1.2rem; }
    .summary-content { grid-template-columns: 34% minmax(0, 1fr); column-gap: 1.2rem; }
    .summary-content > .cover { grid-row: auto; border-radius: 0.8rem; }
    .identity { align-self: center; }
    .summary-content > .details { grid-column: 1 / -1; margin-top: 0.6rem; }
    .heading { font-size: 1.9rem; line-height: 2.4rem; }
    .actions { gap: 0.6rem; }
    .pill { padding-inline: 1rem; gap: 0.4rem; }
    .playlist-search { flex-basis: 100%; max-width: none; }
    .playlist-toolbar { gap: 0.8rem; }
    .rows { --compact-thumb-width: min(38%, 15rem); }
    .row, .row-skeleton { gap: 0.4rem; padding-inline: 0; }
    .number { width: 2rem; }
    .card .title { overflow-wrap: anywhere; }
    .card .meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }
`

const PlaylistDescription = ({ description }: { description: string }) => {
  const runs = useMemo(() => linkifyRuns(description), [description])
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (expanded || !element) return
    const check = () => setOverflowing(element.scrollHeight > element.clientHeight + 1)
    check()
    // a clamped box keeps its height when the web font swaps in and the lines rewrap
    void document.fonts.ready.then(check)
    const observer = new ResizeObserver(check)
    observer.observe(element)
    return () => observer.disconnect()
  }, [expanded, description])

  if (runs.length === 0) return null

  return (
    <div className='description-wrap'>
      <div ref={ref} className={expanded ? 'description' : 'description clamped'}>
        <RichText runs={runs} />
      </div>
      {expanded || overflowing
        ? (
          <button
            type='button'
            className='description-toggle'
            aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
          >
            {expanded ? 'Show less' : '...more'}
          </button>
        )
        : undefined}
    </div>
  )
}

const PlaylistSummarySkeleton = () => (
  <div className='summary-content summary-skeleton' aria-hidden='true'>
    <div className='cover' />
    <div className='identity'>
      <div className='skel-bar skel-title' />
      <div className='skel-owner'>
        <div className='skel-avatar' />
        <div className='skel-bar skel-owner-name' />
      </div>
    </div>
    <div className='details'>
      <div className='skel-bar skel-stats' />
      <div className='skel-desc'>
        <div className='skel-bar' />
        <div className='skel-bar skel-desc-short' />
      </div>
      <div className='skel-actions'>
        <div className='skel-pill' />
        <div className='skel-pill' />
        <div className='skel-round' />
      </div>
    </div>
  </div>
)

const PlaylistPage = () => {
  const session = useSession()
  const viewer = playlistViewer(session)
  const params = new URLSearchParams(useSearch())
  const listId = params.get('list') ?? ''
  // A channel switch must not inherit private pages, selections or pending edits from the previous viewer.
  return (
    <PlaylistContents
      key={JSON.stringify([listId, session.signedIn ? viewer : isOwnPlaylist(listId)])}
      listId={listId} params={params} viewer={viewer} signedIn={session.signedIn}
      ready={session.ready} pending={!session.ready && !session.retry}
    />
  )
}

const PlaylistContents = ({ listId, params, viewer, signedIn, ready, pending }: {
  listId: string
  params: URLSearchParams
  viewer?: string
  signedIn: boolean
  ready: boolean
  pending: boolean
}) => {
  const indexParam = params.get('index')
  const activeIndex = indexParam !== null && /^\d+$/.test(indexParam) ? Number(indexParam) : undefined
  const [, navigate] = useLocation()
  const [pages, setPages] = useState<PlaylistViewPage[]>([])
  const requested = pages.at(-1)?.cursor ?? undefined
  const own = isOwnPlaylist(listId)
  const kept = useOwnPlaylist(own ? listId : undefined)
  const [drawn, setDrawn] = useState(DRAWN_ROWS)
  const accountScoped = !own && (listId === WATCH_LATER_ID || listId === LIKED_VIDEOS_ID)
  const signedOutOfList = accountScoped && ready && !signedIn
  const [{ data, error, fetching, operation }, reexecute] = useQuery({
    query: PLAYLIST_VIEW_QUERY,
    variables: { id: listId, cursor: requested },
    requestPolicy: signedIn ? 'network-only' : 'cache-first',
    pause: own || listId.length === 0 || (accountScoped && (!ready || !signedIn)),
  })
  const [scope] = useState(playlistAuthScope)
  const [dialog, setDialog] = useState<'add' | 'download' | 'rename' | 'delete'>()
  const closeDialog = useCallback(() => setDialog(undefined), [])
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<LibraryKind>('all')
  const [order, setOrder] = useState<PlaylistOrder>()
  const [loadAll, setLoadAll] = useState(false)
  const layout = useFeedViewSettings().layouts.playlist
  const hideShorts = useSetting('hideShorts')
  const activeKind = hideShorts && kind === 'shorts' ? 'all' : kind
  const activeOrder = order ?? (query.trim() ? 'relevance' : 'playlist')
  const filtered = Boolean(query.trim()) || activeKind !== 'all' || activeOrder !== 'playlist'
  const client = useClient()
  const mountedRef = useRef(true)
  useEffect(() => () => {
    mountedRef.current = false
  }, [])
  const [, removeFromPlaylist] = useMutation(REMOVE_FROM_PLAYLIST)
  const [removed, setRemoved] = useState<Set<string>>(() => new Set())
  const [removing, setRemoving] = useState<string[]>([])

  const unavailable = own ? !kept && 'The playlist does not exist.'
    : error?.graphQLErrors.find(entry => entry.message.startsWith(PLAYLIST_UNAVAILABLE))?.message.slice(PLAYLIST_UNAVAILABLE.length)
  // Keep the previous rows while a continuation loads, but never process the same response a second time.
  const page: PlaylistViewPage | undefined = kept ?? (operation?.variables.id === listId && (operation.variables.cursor ?? undefined) === requested
    ? data?.playlist : undefined)
  const repeated = Boolean(page?.cursor && pages.some(previous => previous.cursor === page.cursor))
  const hasMore = Boolean(page ? page.cursor : requested)
  const playlist = page?.playlist ?? pages[0]?.playlist
  useDocumentTitle(playlist?.title ?? 'Playlist')

  const loadingInitial = !playlist && !unavailable && !error && (fetching || !data)
  const hasAmbient = Boolean(playlist?.thumbnail)
  const editable = Boolean(viewer && playlist?.isEditable && playlist.id === listId && listId !== LIKED_VIDEOS_ID)
  const rows = useMemo(() => {
    const entries = playlistRows(page && page !== pages.at(-1) ? [...pages, page] : pages)
    return entries.filter(item => !item.setVideoId || !removed.has(item.setVideoId))
  }, [page, pages, removed])
  const hidden = hasMore ? undefined : playlist?.hiddenVideosText
  // the count holds the hidden videos too
  const countText = hidden ? undefined : playlist?.videoCountText
  const runtime = useMemo(() => playlistRuntime(rows, countText, hasMore), [rows, countText, hasMore])
  const visible = useMemo(() => searchPlaylist(
    rows.filter(({ video }) => (!hideShorts || !video.isShort) && matchesLibraryKind(video, activeKind)),
    query,
    activeOrder,
  ), [rows, hideShorts, activeKind, query, activeOrder])
  const downloads = useMemo(() => visible.filter(({ video }) => !video.isLive && !video.isUpcoming), [visible])
  const first = rows[0]
  const firstHref = first ? watchHrefFor(first.video.id, { list: listId, index: first.index ?? undefined }) : undefined
  const playAll = params.get('play') === '1'
  useEffect(() => {
    if (!playAll || !firstHref || fetching || error) return
    setQueueShuffle(false)
    navigate(firstHref, { replace: true })
  }, [playAll, firstHref, fetching, error, navigate])

  const onMore = useCallback(() => {
    if (!page?.cursor || fetching || error || repeated) return
    setPages(previous => previous.at(-1) === page ? previous : [...previous, page])
  }, [page, fetching, error, repeated])

  // A search can hide every loaded row. Reading the remaining pages stays explicit and cancellable.
  useEffect(() => {
    if (!loadAll || fetching) return
    if (error || repeated || !hasMore || !filtered) setLoadAll(false)
    else onMore()
  }, [loadAll, fetching, error, repeated, hasMore, filtered, onMore])

  const refresh = () => {
    if (own || !mountedRef.current) return
    if (pages.length) setPages([])
    else reexecute({ requestPolicy: 'network-only' })
  }

  const selection = usePlaylistSelection({
    listId, title: playlist?.title, viewer, scope, editable, visible,
    filter: JSON.stringify([query, activeKind, hideShorts]),
    disabled: pending || removing.length > 0 || loadAll,
    refresh,
  })

  const onAdd = async (videoId: string) => {
    if (!editable || !viewer) throw new Error('Playlist is read-only')
    await verifyPlaylistViewer(client, viewer, scope)
    const result = await client.mutation(RESTORE_TO_PLAYLIST, { playlistId: listId, videoIds: [videoId] }).toPromise()
    if (result.error || result.data?.addToPlaylist.id !== listId || scope !== playlistAuthScope()) {
      throw result.error ?? new Error('Playlist update failed')
    }
    const slot = result.data.addToPlaylist.addedSetVideoId
    refresh()
    if (!slot) {
      showToast(own ? 'Already in this playlist' : 'Video added to playlist')
      return
    }
    showUndoableToast('Video added to playlist', {
      label: 'Add video',
      undo: async () => {
        await verifyPlaylistViewer(client, viewer, scope)
        const removed = await client.mutation(REMOVE_FROM_PLAYLIST, { playlistId: listId, setVideoIds: [slot] }).toPromise()
        if (removed.error || removed.data?.removeFromPlaylist.id !== listId) throw new Error('Removal failed')
        refresh()
      },
      undoneMessage: 'Removed from playlist',
    })
  }

  const onRemove = (setVideoId: string) => {
    if (own) {
      const undo = playlistStore.take(listId, [setVideoId])
      showUndoableToast('Removed from playlist', { label: 'Remove from playlist', undo, undoneMessage: 'Restored to playlist' })
      return
    }
    if (!editable || !viewer || removing.includes(setVideoId)) return
    const removedIndex = rows.findIndex(item => item.setVideoId === setVideoId)
    const targetVideoId = removedIndex === -1 ? undefined : rows[removedIndex]?.video.id
    const predecessorSetVideoId = removedIndex > 0 ? rows[removedIndex - 1]?.setVideoId : undefined
    const wasLast = removedIndex !== -1 && removedIndex === rows.length - 1 && !hasMore
    setRemoving(previous => [...previous, setVideoId])
    void verifyPlaylistViewer(client, viewer, scope).then(() => removeFromPlaylist({ playlistId: listId, setVideoIds: [setVideoId] })).then((result) => {
      if (mountedRef.current) setRemoving(previous => previous.filter(value => value !== setVideoId))
      if (result.error) {
        showToast(lineFor(result.error))
        return
      }
      if (scope !== playlistAuthScope() || result.data?.removeFromPlaylist.id !== listId) return
      if (mountedRef.current) setRemoved(previous => new Set(previous).add(setVideoId))
      if (targetVideoId) {
        showUndoableToast('Removed from playlist', {
          label: 'Remove from playlist',
          undo: async () => {
            // client.mutation bypasses hook unmount guards if the user navigates before pressing Undo.
            await verifyPlaylistViewer(client, viewer, scope)
            const added = await client.mutation(RESTORE_TO_PLAYLIST, { playlistId: listId, videoIds: [targetVideoId] }).toPromise()
            if (added.error) throw added.error
            const addedSetVideoId = added.data?.addToPlaylist.addedSetVideoId ?? undefined
            if (
              playlist?.canReorder !== false
              && !wasLast
              && addedSetVideoId
              && (removedIndex === 0 || predecessorSetVideoId !== undefined)
            ) {
              const moved = await client.mutation(MOVE_PLAYLIST_ITEM, {
                playlistId: listId,
                setVideoId: addedSetVideoId,
                ...(predecessorSetVideoId !== undefined ? { afterSetVideoId: predecessorSetVideoId } : {}),
              }).toPromise()
              if (moved.error) showToast(lineFor(moved.error))
            }
            if (!mountedRef.current) return
            setRemoved(previous => {
              const next = new Set(previous)
              next.delete(setVideoId)
              return next
            })
            refresh()
          },
          undoneMessage: 'Restored to playlist',
        })
      } else {
        showToast('Removed from playlist')
      }
    }).catch((error: unknown) => {
      if (mountedRef.current) setRemoving(previous => previous.filter(value => value !== setVideoId))
      showToast(error instanceof PlaylistAccountError ? 'Could not verify the signed-in channel' : 'Could not confirm the playlist change')
    })
  }

  const [, renamePlaylist] = useMutation(RENAME_PLAYLIST)
  const [, deletePlaylist] = useMutation(DeleteCreatedPlaylistDocument)
  const onRename = async (title: string) => {
    const { error } = await renamePlaylist({ id: listId, title })
    if (!error) return
    showToast(lineFor(error))
    throw error
  }
  const onDelete = async () => {
    closeDialog()
    const { error } = await deletePlaylist({ id: listId })
    if (error) return showToast(lineFor(error))
    showToast(`Deleted ${playlist?.title}`)
    if (mountedRef.current) navigate('/feed/playlists', { replace: true })
  }

  const onShare = () => {
    const clipboard = navigator.clipboard
    if (!clipboard) {
      showToast('Could not copy the link')
      return
    }
    void clipboard.writeText(`${FTUBE_ORIGIN}${playlistHrefFor(listId)}`).then(
      () => showToast('Link copied to clipboard'),
      () => showToast('Could not copy the link'),
    )
  }

  const onShuffle = () => {
    const pick = rows[Math.floor(Math.random() * rows.length)]
    if (!pick) return
    setQueueShuffle(true)
    navigate(watchHrefFor(pick.video.id, { list: listId, index: pick.index ?? undefined }))
  }

  if (listId.length === 0) {
    return (
      <main css={style}>
        <div className='prompt'>
          <h2>No playlist selected</h2>
        </div>
      </main>
    )
  }

  if (signedOutOfList) {
    const label = listId === WATCH_LATER_ID ? 'Watch later' : 'Liked videos'
    return (
      <main css={style}>
        <div className='prompt'>
          <h2>Sign in to see {label}</h2>
          <button type='button' className='sign-in' onClick={signIn}>
            <CircleUserRound size={24} strokeWidth={1.5} />
            Sign in
          </button>
        </div>
      </main>
    )
  }

  const duration = !rows.length ? undefined : !runtime.timed ? 'Duration unavailable'
    : runtime.total ? `${formatDuration(runtime.seconds)} total`
      : `${formatDuration(runtime.seconds)} from ${formatCount(runtime.timed, runtime.complete ? 'video' : 'loaded video')}`
  const count = playlist?.videoCountText || (rows.length ? formatCount(rows.length, hasMore ? 'loaded video' : 'video') : undefined)
  const stats = [count, hidden, duration, playlist?.viewCountText, playlist?.updatedText].filter(Boolean).join(' • ')
  const limited = !runtime.complete || visible.length !== rows.length

  return (
    <main css={style}>
      <section aria-label='Playlist summary' className={hasAmbient ? 'playlist-summary ambient' : 'playlist-summary'}>
        {playlist?.thumbnail && (
          <div className='ambient-backdrop' aria-hidden='true'>
            <img src={playlist.thumbnail} alt='' />
          </div>
        )}
        {loadingInitial
          ? <PlaylistSummarySkeleton />
          : (
            <div className='summary-content'>
              <div className='cover'>
                {playlist?.thumbnail
                  ? <img src={playlist.thumbnail} alt='' />
                  : <span className='cover-fallback'><ListVideo size={48} strokeWidth={1.5} /></span>}
              </div>
              <div className='identity'>
                <h1 className='heading'>{playlist?.title ?? 'Playlist'}</h1>
                {playlist?.channel && (
                  <CreatorLink channel={playlist.channel} className='owner'>
                    <span className={playlist.channel.avatar ? 'avatar' : 'avatar fallback'}>
                      {playlist.channel.avatar
                        ? <img loading='lazy' src={playlist.channel.avatar} alt='' />
                        : playlist.channel.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className='owner-name'>{playlist.channel.name}</span>
                  </CreatorLink>
                )}
                {!playlist?.channel && playlist?.bylineText && <div className='owner'>{playlist.bylineText}</div>}
              </div>
              <div className='details'>
                {stats && <div className='stats'>{stats}</div>}
                {playlist?.description && <PlaylistDescription description={playlist.description} />}
                <div className='actions'>
                  {firstHref && (
                    <Link href={firstHref} onClick={() => setQueueShuffle(false)} className='pill'>
                      <Play size={20} filled />
                      Play all
                    </Link>
                  )}
                  {rows.length > 1 && (
                    <button type='button' className='pill secondary' onClick={onShuffle}>
                      <Shuffle size={20} strokeWidth={1.5} />
                      Shuffle
                    </button>
                  )}
                  {/* nobody else has a playlist of FTube's own */}
                  {!own && (
                    <button type='button' className='round' aria-label='Share' title='Share' onClick={onShare}>
                      <Share size={20} />
                    </button>
                  )}
                  {editable && (
                    <button type='button' className='round' aria-label='Add video' title='Add video' disabled={selection.pending} onClick={openDialogFromButton(() => setDialog('add'))}>
                      <ListPlus size={20} />
                    </button>
                  )}
                  {!!downloads.length && (
                    <button
                      type='button'
                      className='round'
                      aria-label='Download a video'
                      title='Download a video'
                      onClick={openDialogFromButton(() => setDialog('download'))}
                    >
                      <Downloads size={20} />
                    </button>
                  )}
                  {editable && playlist?.canDelete && (
                    <>
                      <button type='button' className='round' aria-label='Rename playlist' title='Rename playlist' onClick={openDialogFromButton(() => setDialog('rename'))}>
                        <Pencil size={20} strokeWidth={1.5} />
                      </button>
                      <button type='button' className='round' aria-label='Delete playlist' title='Delete playlist' onClick={openDialogFromButton(() => setDialog('delete'))}>
                        <Delete size={20} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
      </section>
      {dialog === 'add' && editable && <AddVideoDialog onAdd={onAdd} onClose={closeDialog} />}
      {dialog === 'download' && <DownloadVideoDialog rows={downloads} onClose={closeDialog} />}
      {dialog === 'rename' && playlist && <RenamePlaylistDialog title={playlist.title} onRename={onRename} onClose={closeDialog} />}
      {dialog === 'delete' && playlist && <DeletePlaylistDialog title={playlist.title} onDelete={() => void onDelete()} onClose={closeDialog} />}
      {unavailable && (
        <div className='prompt'>
          <p className='notice'>{unavailable}</p>
          {!own && <OpenOriginalOnceButton />}
        </div>
      )}
      {(loadingInitial || rows.length > 0 || hasMore) && (
        <div className='playlist-toolbar' aria-hidden={pending || loadingInitial || undefined} inert={pending || loadingInitial}>
          <label className='playlist-search'>
            <Search size={20} />
            <input
              type='search'
              aria-label='Search this playlist'
              placeholder='Search this playlist'
              value={query}
              onInput={(event: TargetedEvent<HTMLInputElement>) => {
                const next = event.currentTarget.value
                setQuery(next)
                if (!next.trim() && order === 'relevance') setOrder(undefined)
              }}
            />
          </label>
          <LibraryTypeFilter value={activeKind} onChange={setKind} hideShorts={hideShorts} />
          <select
            className='playlist-order'
            aria-label='Playlist order'
            value={activeOrder}
            onChange={(event: TargetedEvent<HTMLSelectElement>) => setOrder(event.currentTarget.value as PlaylistOrder)}
          >
            {query.trim() && <option value='relevance'>Relevance</option>}
            <option value='playlist'>Playlist order</option>
            <option value='reverse'>Reverse order</option>
            <option value='title'>Title</option>
            <option value='longest'>Longest first</option>
            <option value='shortest'>Shortest first</option>
          </select>
          <FeedViewButtons surface='playlist' />
        </div>
      )}
      {!loadingInitial && (limited || filtered) && (
        <div className='coverage'>
          <span role='status'>
            {filtered || visible.length !== rows.length ? `${visible.length} of ` : ''}
            {formatCount(rows.length, runtime.complete ? 'video' : 'loaded video')}
          </span>
          {filtered && (
            <button type='button' onClick={() => {
              setQuery('')
              setKind('all')
              setOrder(undefined)
              setLoadAll(false)
            }}>Clear filters</button>
          )}
          {filtered && hasMore && !repeated && !error && (
            <button type='button' onClick={() => setLoadAll(value => !value)}>
              {loadAll ? 'Stop loading' : 'Load remaining videos'}
            </button>
          )}
        </div>
      )}
      {loadingInitial ? <div className='selection-skeleton' aria-hidden='true' /> : selection.bar}
      <div className={layout === 'grid' ? 'rows grid' : 'rows'}>
        {(own ? visible.slice(0, drawn) : visible).map(item => {
          const context = { list: listId, index: item.index }
          const slot = item.setVideoId
          return (
            <div
              className={item.index === activeIndex ? 'row playing' : 'row'}
              key={item.key}
              aria-current={item.index === activeIndex ? 'true' : undefined}
            >
              {selection.checkboxFor(item)}
              <span className='number' aria-hidden='true'>{item.index}</span>
              <div className='card'>
                {layout === 'grid'
                  ? <VideoCard video={item.video} context={context} />
                  : <VideoCardCompact video={item.video} context={context} />}
              </div>
              {editable && slot && (
                <button
                  type='button'
                  className='remove'
                  aria-label={`Remove ${item.video.title} from this playlist`}
                  disabled={selection.pending || removing.includes(slot)}
                  onClick={() => onRemove(slot)}
                >
                  <X size={16} strokeWidth={1.5} />
                </button>
              )}
            </div>
          )
        })}
        {loadingInitial && Array.from({ length: SKELETON_ROWS }, (_, index) => (
          <div className='row-skeleton' key={index} aria-hidden='true'>
            <span className='number' />
            <div className='card'>{layout === 'grid' ? <VideoCardSkeleton /> : <VideoCardCompactSkeleton />}</div>
          </div>
        ))}
      </div>
      {playlist && !fetching && !error && !visible.length && !hasMore && (
        <div className='prompt'>
          <h2>{rows.length ? 'No matching videos' : 'Nothing in this playlist'}</h2>
        </div>
      )}
      {fetching && rows.length > 0 && <p className='notice'>Loading more…</p>}
      {repeated && !fetching && <p className='notice' role='alert'>Could not load the next page.</p>}
      {error && !unavailable && !fetching && <DataFailure error={error} reexecute={reexecute} />}
      <FeedSentinel
        key={own ? drawn : undefined}
        onVisible={own ? () => setDrawn(drawn + DRAWN_ROWS) : onMore}
        disabled={own ? drawn >= visible.length : filtered || fetching || Boolean(error) || repeated || !hasMore}
      />
    </main>
  )
}

export default PlaylistPage
