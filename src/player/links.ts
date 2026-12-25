import type { ClipRange } from './clips'
import type { EmbedBackground, EmbedFit } from './embed-params'
import type { PlayerSession } from './session'

import { safeDecode } from '../components/format'
import { isFtubeHostname } from '../origins'
import { isOwnPlaylist } from '../playlists/store'
import { channelTabFor } from '../routes/channel-tabs'
import { parseClipParams, setClipParams } from './clips'
import { buildEmbedUrl, embedOrigin } from './embed-params'

/** The playlist a shared link names. Nobody else has one of FTube's own. */
const shared = (list?: string) => list && !isOwnPlaylist(list) ? list : undefined

/**
 * This app's link to a video to share, in youtube.com's /watch form: `list` keeps the playlist, `clip` writes `start` and
 * `end` parameters, and otherwise `t` is the start in whole seconds, left out at 0 as youtube.com's
 * "Copy video URL at current time" leaves it out.
 */
export const watchLink = (
  origin: string,
  videoId: string,
  { list, t, clip }: { list?: string, t?: number, clip?: ClipRange } = {},
) => {
  const params = new URLSearchParams({ v: videoId })
  const playlist = shared(list)
  if (playlist) params.set('list', playlist)
  if (clip && Number.isFinite(clip.start) && Number.isFinite(clip.end) && clip.start >= 0 && clip.start < clip.end) {
    setClipParams(params, clip)
  } else {
    const seconds = Math.floor(t ?? 0)
    if (seconds > 0) params.set('t', String(seconds))
  }
  return `${origin}/watch?${params}`
}

/**
 * The playlist a link is being followed from, so /watch opens the queue the
 * reader was already looking at instead of the video on its own.
 *
 * `index` is 1-based, matching PlaylistItem.index and upstream's own links. It
 * is optional even when `list` is set: the server resolves the position from
 * the video id, and a list that has shifted since the page was rendered would
 * otherwise open on the wrong row.
 */
export type WatchContext = { list?: string, index?: number, t?: number, clip?: ClipRange }

export const watchHrefFor = (videoId: string, context?: WatchContext) => {
  const params = new URLSearchParams({ v: videoId })
  if (context?.list !== undefined && context.list.length > 0) {
    params.set('list', context.list)
    if (context.index !== undefined && Number.isFinite(context.index)) {
      params.set('index', String(context.index))
    }
  }
  if (context?.t && context.t > 0) params.set('t', `${Math.floor(context.t)}s`)
  if (context?.clip) setClipParams(params, context.clip)
  return `/watch?${params}`
}

/** This app's path to a Short, which opens it in the Shorts player. */
export const shortsHrefFor = (videoId: string) => `/shorts/${encodeURIComponent(videoId)}`

/** The page of the video in the player, which can go on to another one while the page stays, as in the miniplayer. */
export const playerHref = ({ videoId, kind, list, index, clip }: Pick<PlayerSession, 'videoId' | 'kind' | 'list' | 'index' | 'clip'>) => {
  if (!videoId) return undefined
  return kind === 'short' ? shortsHrefFor(videoId) : watchHrefFor(videoId, { list, index: index === undefined ? undefined : index + 1, clip })
}

/** The video that the address of a watch page names, for the player. */
export const watchIn = (search: string) => {
  const params = new URLSearchParams(search)
  const videoId = params.get('v')
  const index = Number(params.get('index'))
  return videoId
    ? { videoId, list: params.get('list') ?? undefined, index: Number.isInteger(index) && index > 0 ? index - 1 : undefined, clip: parseClipParams(params) }
    : undefined
}

/** This app's link to a Short, in the /shorts form youtube.com's Share copies for one, so it opens in the Shorts player. */
export const shortsLink = (origin: string, videoId: string) => `${origin}${shortsHrefFor(videoId)}`

/** The canonical YouTube origin used when linking out to the original video or Short. */
export const YOUTUBE_ORIGIN = 'https://www.youtube.com'

/** The /shorts link for a Short on `youtube.com`. */
export const youtubeShortsLink = (videoId: string) => shortsLink(YOUTUBE_ORIGIN, videoId)

/** The /watch link for a video on `youtube.com`, preserving playlist or whole-second timestamp when set. */
export const youtubeWatchLink = (videoId: string, { list, t }: { list?: string, t?: number } = {}) =>
  watchLink(YOUTUBE_ORIGIN, videoId, { list, t })

const attribute = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export type EmbedCodeOptions = {
  videoId: string
  origin?: string
  title?: string
  width: number
  height: number
  list?: string
  start?: number
  end?: number
  controls?: boolean
  chromeless?: boolean
  autoplay?: boolean
  mute?: boolean
  loop?: boolean
  enableJsApi?: boolean
  disableKeyboard?: boolean
  rel?: 0 | 1
  fit?: EmbedFit
  background?: EmbedBackground
  allowFullscreen?: boolean
}

/**
 * Produces an HTML `<iframe>` snippet embedding the video directly on FTube's own `/embed` route.
 */
export const embedCode = ({
  videoId,
  origin,
  title,
  width,
  height,
  list,
  start,
  end,
  controls,
  chromeless,
  autoplay,
  mute,
  loop,
  enableJsApi,
  disableKeyboard,
  rel,
  fit,
  background,
  allowFullscreen = true,
}: EmbedCodeOptions) => {
  const src = buildEmbedUrl(embedOrigin(origin), {
    videoId,
    list: shared(list),
    start,
    end,
    controls,
    chromeless,
    autoplay,
    mute,
    loop,
    enableJsApi,
    disableKeyboard,
    rel,
    fit,
    background,
  })
  return (
    `<iframe width="${Math.round(width)}" height="${Math.round(height)}" src="${attribute(src)}"`
    + (title ? ` title="${attribute(title)}"` : '')
    + ' frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"'
    + ' referrerpolicy="strict-origin-when-cross-origin"'
    + (allowFullscreen ? ' allowfullscreen' : '')
    + '></iframe>'
  )
}

/**
 * Canonical destination for `/watch/:id` and `/live/:id` redirects (and legacy helper for resolving
 * playlist/clip/time query params): maps `videoseries?list=` to `/playlist`, otherwise preserves `v`,
 * `list`, positive 1-based `index` (when `list` is present), valid `start`+`end` clip ranges, or
 * single-timestamp `t` (falling back to `start`).
 */
export const watchRedirectHref = (videoId: string, search: string): string => {
  const query = new URLSearchParams(search)
  const list = query.get('list')
  if (videoId === 'videoseries' && list) return `/playlist?${new URLSearchParams({ list })}`
  const watch = new URLSearchParams({ v: safeDecode(videoId) })
  if (list) {
    watch.set('list', list)
    const rawIndex = query.get('index')?.trim()
    if (rawIndex && /^\d+$/.test(rawIndex)) {
      const index = Number(rawIndex)
      if (Number.isSafeInteger(index) && index > 0) watch.set('index', String(index))
    }
  }
  const clip = parseClipParams(query)
  if (clip) {
    setClipParams(watch, clip)
  } else {
    const at = query.get('t') ?? query.get('start')
    if (at) watch.set('t', at)
  }
  const lc = query.get('lc')
  if (lc) watch.set('lc', lc)
  return `/watch?${watch}`
}

const YOUTUBE_HOSTS = ['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com']

/**
 * The page of this app that a link to YouTube or to FTube names: a video, a Short, a channel, a playlist, whatever
 * else the link is for. Undefined for any other text, and for a link to the site alone.
 */
export const pathOfLink = (text: string): string | undefined => {
  let url: URL
  try {
    // an address bar shows a link without its scheme
    url = new URL(text.trim().replace(/^(?!https?:\/\/)/i, 'https://'))
  } catch {
    return undefined
  }
  const { searchParams, username, password, port } = url
  if (username || password || port) return undefined
  // names who shared the link
  searchParams.delete('si')
  const { search } = url
  // an address that begins with two slashes is another site's
  const pathname = url.pathname.replace(/^\/+/, '/')
  const host = url.hostname.replace(/^www\./, '')
  if (host === 'youtu.be') {
    const video = pathname.match(/^\/([\w-]{11})\/?$/)?.[1]
    return video && watchRedirectHref(video, search)
  }
  if (!YOUTUBE_HOSTS.includes(host) && !isFtubeHostname(host)) return undefined
  const video = pathname === '/watch'
    ? searchParams.get('v')
    // a mix is a list without a page of its own, and is named after the video it starts with
    : pathname === '/playlist'
    ? searchParams.get('list')?.match(/^RD(?:MM|AMVM)?([\w-]{11})$/)?.[1]
    : pathname.match(/^\/(?:watch|live|embed|v)\/([^/]+)\/?$/)?.[1]
  if (video) return watchRedirectHref(video, search)
  return pathname === '/' ? undefined : `${pathname}${search}${url.hash}`
}

/** The page of this app for a link that a creator wrote, where it has one. YouTube has pages that this app has not. */
export const pageOfLink = (url: string): string | undefined => {
  const path = pathOfLink(url)
  const channel = path?.match(/^\/(?:@|(?:channel|c|user)\/)[^/?#]+(?:\/([^/?#]*))?/)
  const shown = channel
    ? !channel[1] || channel[1] === 'live' || channelTabFor(channel[1])
    : /^\/(?:(?:watch|playlist|results)\?|(?:shorts|hashtag|post|clip)\/.)/.test(path ?? '')
  return shown ? path : undefined
}

/**
 * The page of this app that another app's Share leads to, by the first link to one in its `url` and its `text`. A phone puts
 * the link into the text, often with words around it.
 */
export const pathOfShare = (query: string): string | undefined => {
  const params = new URLSearchParams(query)
  // without the full stop or the bracket behind it, and in Japanese the words go on without a space
  const links = `${params.get('url')} ${params.get('text')}`.match(/https?:\/\/[!-~]*[\w/-]/gi) ?? []
  return links.map(link => pathOfLink(link)).find(Boolean)
}
