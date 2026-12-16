import type { PlaylistViewQuery } from '../generated/graphql'

import { isFtubeHostname } from '../origins'
import { playlistCount } from '../player/playlist-data'

type Item = PlaylistViewQuery['playlist']['items'][number]

export type PlaylistRow = Item & { key: string, index: number }
export type PlaylistOrder = 'playlist' | 'relevance' | 'reverse' | 'title' | 'longest' | 'shortest'

/** Assign identity and the one-based Watch index before any filtering, sorting or pending edits. */
export const playlistRows = (pages: readonly { items: readonly Item[] }[]): PlaylistRow[] => {
  const seen = new Set<string>()
  const rows: PlaylistRow[] = []
  for (const [page, { items }] of pages.entries()) {
    for (const [offset, item] of items.entries()) {
      const index = item.index && item.index > 0 ? item.index : undefined
      // Anonymous reads can lack both identifiers. Preserve each occurrence in that case.
      const key = item.setVideoId ? `slot:${item.setVideoId}`
        : index ? `index:${index}:${item.video.id}` : `row:${page}:${offset}`
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({ ...item, key, index: index ?? rows.length + 1 })
    }
  }
  return rows
}

const searchable = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')

const durationOf = ({ video }: PlaylistRow) => {
  const seconds = video.durationSeconds
  if (video.isLive || video.isUpcoming || !seconds || !Number.isFinite(seconds) || seconds < 1) return undefined
  return Math.floor(seconds)
}

/** Compute against the unfiltered list. A continuation, missing entry, or unknown length makes this a subtotal. */
export const playlistRuntime = (rows: readonly PlaylistRow[], countText: string | null | undefined, hasMore: boolean) => {
  let seconds = 0
  let timed = 0
  for (const row of rows) {
    const duration = durationOf(row)
    if (duration === undefined) continue
    seconds += duration
    timed++
  }
  const expected = playlistCount(countText)
  const complete = !hasMore && (!countText || expected === rows.length) && rows.every((row, i) => row.index === i + 1)
  return { seconds, timed, complete, total: complete && timed === rows.length }
}

/** Match every word across title and creator. Equally relevant entries keep the original playlist order. */
export const searchPlaylist = (rows: readonly PlaylistRow[], query: string, order: PlaylistOrder) => {
  const phrase = searchable(query)
  const words = phrase.split(' ')
  const ranked = rows.flatMap(row => {
    if (!phrase) return [{ row, rank: 0 }]
    const title = searchable(row.video.title)
    const channel = searchable(row.video.channel?.name ?? '')
    if (!words.every(word => title.includes(word) || channel.includes(word))) return []
    const rank = title === phrase ? 0 : title.startsWith(phrase) ? 1 : title.includes(phrase) ? 2
      : words.every(word => title.includes(word)) ? 3 : 4
    return [{ row, rank }]
  })
  if (order === 'relevance' && phrase) ranked.sort((a, b) => a.rank - b.rank)
  if (order === 'reverse') ranked.reverse()
  if (order === 'title') ranked.sort((a, b) => a.row.video.title.localeCompare(b.row.video.title))
  if (order === 'longest' || order === 'shortest') {
    ranked.sort((a, b) => {
      const first = durationOf(a.row)
      const second = durationOf(b.row)
      if (first === undefined || second === undefined) return Number(first === undefined) - Number(second === undefined)
      return order === 'longest' ? second - first : first - second
    })
  }
  return ranked.map(entry => entry.row)
}

const VIDEO_ID = /^[\w-]{11}$/

/** Accept an exact video ID or a recognized video URL. A pasted playlist URL cannot add a whole playlist. */
export const playlistVideoId = (input: string) => {
  const value = input.trim()
  if (VIDEO_ID.test(value)) return value
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return
    const host = url.hostname.replace(/^www\./, '')
    if (host === 'youtu.be') return url.pathname.match(/^\/([\w-]{11})\/?$/)?.[1]
    if (!isFtubeHostname(host) && !['youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)) return
    const id = url.pathname === '/watch' ? url.searchParams.get('v')
      : url.pathname.match(/^\/(?:shorts|live|embed|watch)\/([\w-]{11})\/?$/)?.[1]
    return id && VIDEO_ID.test(id) ? id : undefined
  } catch {
    return undefined
  }
}
