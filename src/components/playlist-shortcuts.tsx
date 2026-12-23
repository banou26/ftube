import type { SavePlaylistsQuery } from '../generated/graphql'

import { useState } from 'preact/hooks'
import { useQuery } from 'urql'
import { Link, useLocation, useSearch } from 'wouter'

import { usesOwnPlaylists } from '../engine/signed-in'
import { SavePlaylistsDocument } from '../generated/graphql'
import { usePlaylistChanges } from '../playlists/store'
import { LIKED_VIDEOS_ID, playlistHrefFor, WATCH_LATER_ID } from './playlist'
import { useInfiniteFeed } from './use-infinite-feed'

type Page = SavePlaylistsQuery['playlists']

/** Mount only for an explicit request. The guide and destination picker omit the two pinned lists. */
export const useNamedPlaylists = () => {
  const [pages, setPages] = useState<Page[]>([])
  const cursor = pages.at(-1)?.cursor ?? undefined
  const [{ data, operation, fetching, error }, retry] = useQuery({
    query: SavePlaylistsDocument, variables: { cursor }, requestPolicy: 'network-only',
  })
  usePlaylistChanges(usesOwnPlaylists(), () => retry({ requestPolicy: 'network-only' }))
  const page = (operation?.variables.cursor ?? undefined) === cursor ? data?.playlists : undefined
  const { items } = useInfiniteFeed<Page['items'][number]>({ pages: page ? [...pages, page] : pages, key: item => item.id })
  const lists = items.filter(item => item.id && item.title.trim() && item.id !== WATCH_LATER_ID && item.id !== LIKED_VIDEOS_ID)
  const repeated = Boolean(page?.cursor && pages.some(previous => previous.cursor === page.cursor))
  const more = () => {
    if (!fetching && !error && page?.cursor && !repeated) setPages([...pages, page])
  }
  return {
    lists, fetching,
    failed: Boolean(error || repeated),
    retry: () => retry({ requestPolicy: 'network-only' }),
    more: page?.cursor && !repeated ? more : undefined,
  }
}

const PAGE_SIZE = 7

/** Expand locally before requesting the next library page, keeping long lists out of the initial guide. */
export const PlaylistShortcuts = () => {
  const [path] = useLocation()
  const search = useSearch()
  const active = path === '/playlist' ? new URLSearchParams(search).get('list') : null
  const [limit, setLimit] = useState(PAGE_SIZE)
  const { lists, fetching, failed, retry, more } = useNamedPlaylists()
  const expand = () => {
    if (lists.length <= limit) more?.()
    setLimit(limit + PAGE_SIZE)
  }
  return (
    <>
      {lists.slice(0, limit).map(list => (
        <Link
          key={list.id}
          href={playlistHrefFor(list.id)}
          className={active === list.id ? 'item active' : 'item'}
          aria-current={active === list.id ? 'page' : undefined}
        >
          <span className='label'>{list.title}</span>
        </Link>
      ))}
      {fetching
        ? <p className='no-shortcuts' role='status'>Loading playlists…</p>
        : failed
          ? <button type='button' className='item' onClick={retry}>Retry playlists</button>
          : lists.length > limit || more
            ? <button type='button' className='item' onClick={expand}>Show more playlists</button>
            : !lists.length && <p className='no-shortcuts' role='status'>No saved playlists</p>}
    </>
  )
}
