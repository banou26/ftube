import type { ClipRange } from './clips'
import type { EmbedBackground, EmbedFit } from './embed-params'

import { safeDecode } from '../components/format'
import { isOwnPlaylist } from '../playlists/store'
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

/** This app's path to a Short, which opens it in the Shorts player. */
export const shortsHrefFor = (videoId: string) => `/shorts/${encodeURIComponent(videoId)}`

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
