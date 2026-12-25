const compactNumber = new Intl.NumberFormat('en', { notation: 'compact' })

export const formatCompact = (count: number) => compactNumber.format(count)

// wouter already decodeURI-s the pathname, so params can hold a literal '%' that makes decodeURIComponent throw
export const safeDecode = (value: string) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** A card's views. YouTube writes "1.6M views" on some pages and "1.6M" on others: with a date behind it the number is enough. */
export const formatViews = (viewCount?: string | null, publishedText?: string | null) => {
  if (!viewCount) return undefined
  if (/^\d+$/.test(viewCount)) return formatCompact(Number(viewCount))
  return publishedText ? viewCount.replace(/^([\d.,]+[KMB]?) views?$/, '$1') : viewCount
}

export const formatDuration = (seconds?: number | null) => {
  if (seconds === undefined || seconds === null || seconds <= 0) return undefined
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  return (
    hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
      : `${minutes}:${String(rest).padStart(2, '0')}`
  )
}

const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'always' })

const AGO_UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400],
  ['month', 30 * 86_400],
  ['week', 7 * 86_400],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
]

/** An ISO time as upstream words it on a card ('3 days ago'), or undefined when it is not a time. */
export const formatAgo = (iso?: string | null, now = Date.now()) => {
  const at = iso ? Date.parse(iso) : Number.NaN
  if (Number.isNaN(at)) return undefined
  const seconds = Math.max(0, (now - at) / 1000)
  const [unit, size] = AGO_UNITS.find(([, length]) => seconds >= length) ?? ['second', 1]
  return relativeTime.format(-Math.floor(seconds / size), unit)
}

export const formatCount = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

/**
 * What a video row prints under its title: a collaboration's names wherever it shows, otherwise its channel's name,
 * except on a list of the channel's own uploads, which youtube.com prints without it.
 */
export const rowByline = (video: { byline?: readonly unknown[] | null, channel?: unknown }, uploads = false) => {
  if (video.byline?.length) return 'names'
  return video.channel && !uploads ? 'channel' : undefined
}

/** Everyone who made a video in one line, as plain text ('Justice and The Weeknd'). */
export const makersOf = (video: { byline?: readonly { text: string }[] | null, channel?: { name: string } | null }) =>
  video.byline?.map(part => part.text).join(' ') || video.channel?.name

export const formatMeta = (viewCount?: string | null, publishedText?: string | null) => {
  const parts = [formatViews(viewCount, publishedText), publishedText ?? undefined].filter(part => part !== undefined)
  return parts.length > 0 ? parts.join(' • ') : undefined
}

/**
 * The description box's first line, as youtube.com writes it: the rounded
 * count and the relative date while collapsed, the exact ones once expanded.
 * Each falls back to the other form when upstream sent only one.
 */
export const descriptionMeta = (
  { expanded, viewCountText, shortViewCountText, publishedDateText, relativeDateText }: {
    expanded: boolean
    viewCountText?: string | null
    shortViewCountText?: string | null
    publishedDateText?: string | null
    relativeDateText?: string | null
  },
) => {
  const parts = expanded
    ? [viewCountText ?? shortViewCountText, publishedDateText ?? relativeDateText]
    : [shortViewCountText ?? viewCountText, relativeDateText ?? publishedDateText]
  return parts.filter(part => part).join('  ')
}

/**
 * Exact view count and date shown in a collapsed description's hover tooltip
 * when either adds detail past the collapsed summary line.
 */
export const descriptionHoverDetails = (
  { expanded, viewCountText, shortViewCountText, publishedDateText, relativeDateText }: {
    expanded: boolean
    viewCountText?: string | null
    shortViewCountText?: string | null
    publishedDateText?: string | null
    relativeDateText?: string | null
  },
) => {
  if (expanded) return undefined
  const collapsedViews = (shortViewCountText ?? viewCountText)?.trim()
  const exactViews = (viewCountText ?? shortViewCountText)?.trim()
  const collapsedDate = (relativeDateText ?? publishedDateText)?.trim()
  const exactDate = (publishedDateText ?? relativeDateText)?.trim()
  if (!exactViews && !exactDate) return undefined
  if (exactViews === collapsedViews && exactDate === collapsedDate) return undefined
  return [exactViews, exactDate].filter(Boolean).join(' • ')
}

// YouTube's `t` parameter is minted both as a bare count of seconds ('90', '90s') and in the compound form ('1h2m3s')
/**
 * YouTube's `t` parameter, in seconds.
 *
 * Accepts both forms upstream mints: a bare count of seconds ('90', '90s') and
 * the compound form ('1h2m3s', '1m30s'). Returns undefined for anything else,
 * so a malformed parameter starts the video at the beginning rather than at
 * NaN, which reads as a player that refuses to start.
 */
export const parseStartSeconds = (value: string | null | undefined) => {
  if (!value) return undefined
  const trimmed = value.trim()
  if (/^\d+s?$/i.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10)
    return Number.isFinite(seconds) ? seconds : undefined
  }
  const compound = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i)
  if (!compound || compound[0] === '') return undefined
  const [, hours, minutes, seconds] = compound
  // all three groups are optional, so a string of pure letters matches with every group empty
  if (hours === undefined && minutes === undefined && seconds === undefined) return undefined
  return Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0)
}

/** Reads a single start timestamp from `t`, falling back to `start` when `t` is absent or invalid. */
export const parseWatchStartSeconds = (params: URLSearchParams): number | undefined =>
  parseStartSeconds(params.get('t')) ?? parseStartSeconds(params.get('start'))

export type VideoDetailRow = { key: 'date' | 'views' | 'likes' | 'hype', label: string, value: string }

const exactNumber = new Intl.NumberFormat('en-US')

/** Structured facts for the expanded description's Video details footer. */
export const videoDetailsOf = (
  { publishedDateText, viewCountText, shortViewCountText, likeCount, likeCountText, hypePointsText, hypeExactPointsText }: {
    publishedDateText?: string | null
    viewCountText?: string | null
    shortViewCountText?: string | null
    likeCount?: number | null
    likeCountText?: string | null
    hypePointsText?: string | null
    hypeExactPointsText?: string | null
  },
): VideoDetailRow[] => {
  const rows: VideoDetailRow[] = []
  const date = publishedDateText?.trim()
  if (date) rows.push({ key: 'date', label: 'Date', value: date })
  const rawViews = (viewCountText ?? shortViewCountText)?.trim()
  const views = rawViews
    ? (/^no\s+views?$/i.test(rawViews) ? '0' : rawViews.replace(/\s+(?:views?|watching now|waiting)$/i, '').trim())
    : undefined
  // a stream counts who watches or waits for it
  const label = /watching now$/i.test(rawViews ?? '') ? 'Viewers' : /waiting$/i.test(rawViews ?? '') ? 'Waiting' : 'Views'
  if (views) rows.push({ key: 'views', label, value: views })
  const fallbackLikes = likeCountText?.trim()
  const likes = typeof likeCount === 'number' && Number.isFinite(likeCount) && likeCount >= 0
    ? exactNumber.format(Math.trunc(likeCount))
    : fallbackLikes && /\d/.test(fallbackLikes)
      ? fallbackLikes
      : undefined
  if (likes) rows.push({ key: 'likes', label: 'Likes', value: likes })
  const rawHype = (hypeExactPointsText ?? hypePointsText)?.trim()
  const hype = rawHype ? rawHype.replace(/\s+hype\s+points?$/i, '').trim() : undefined
  if (hype) rows.push({ key: 'hype', label: 'Hype points', value: hype })
  return rows
}
