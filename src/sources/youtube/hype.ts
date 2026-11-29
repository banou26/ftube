import type {
  SourceChannel,
  SourceHypeAwardResult,
  SourceHypeInfo,
  SourceHypeInfoPanel,
  SourceHypeInfoSection,
  SourceHypeLeaderboard,
  SourceHypeLeaderboardEntry,
  SourceHypeShelf,
  SourceHypeStat,
  SourceWatchHype,
} from '../types'

import { encodeHypeInfoParams } from './protobuf'

const HYPE_PANEL_ID = 'PAhype_info_panel'
const HYPE_LEADERBOARD_PATH = '/feed/hype'
const HYPE_ICONS = new Set(['STAR_SHOOTING', 'STAR_SHOOTING_OUTLINE'])

type TextLike = {
  text?: string
  simpleText?: string
  content?: string
  runs?: { text?: string }[]
  toString?: () => string
}

const readText = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value !== 'N/A' && value.trim() ? value : undefined
  if (!value || typeof value !== 'object') return undefined
  const node = value as TextLike
  const candidate = node.text
    ?? node.simpleText
    ?? node.content
    ?? (Array.isArray(node.runs) ? node.runs.map(run => run.text ?? '').join('') : undefined)
    ?? node.toString?.()
  if (!candidate || candidate === 'N/A' || candidate === '[object Object]') return undefined
  return candidate.trim() ? candidate : undefined
}

type EndpointLike = {
  name?: string
  payload?: {
    params?: string
    browseId?: string
    panelIdentifier?: string
    identifier?: { tag?: string }
    globalConfiguration?: { params?: string }
  }
  showEngagementPanelEndpoint?: {
    panelIdentifier?: string
    identifier?: { tag?: string }
    globalConfiguration?: { params?: string }
  }
  browseEndpoint?: { browseId?: string }
  getPdgBuyFlowCommand?: { params?: string }
  innertubeCommand?: EndpointLike
  onTap?: EndpointLike
  endpoint?: EndpointLike
  serviceEndpoint?: EndpointLike
  command?: EndpointLike
}

const unwrapEndpoint = (value: unknown): EndpointLike | undefined => {
  let current = value as EndpointLike | undefined
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
    if (
      typeof current.name === 'string'
      || 'showEngagementPanelEndpoint' in current
      || 'browseEndpoint' in current
      || 'getPdgBuyFlowCommand' in current
    ) {
      return current
    }
    const next = current.innertubeCommand ?? current.onTap ?? current.endpoint ?? current.serviceEndpoint ?? current.command
    if (!next || typeof next !== 'object' || next === current) return current
    current = next
  }
  return current
}

const findHypeInfoCommand = (value: unknown): SourceHypeInfoPanel | undefined => {
  const endpoint = unwrapEndpoint(value)
  if (!endpoint) return undefined
  const rawPanel = endpoint.showEngagementPanelEndpoint
  const payload = endpoint.name === 'showEngagementPanelEndpoint' ? endpoint.payload : rawPanel
  const panelId = payload?.identifier?.tag ?? payload?.panelIdentifier
  const params = payload?.globalConfiguration?.params
  if (panelId !== HYPE_PANEL_ID || typeof params !== 'string' || !params) return undefined
  return { panelId: HYPE_PANEL_ID, params }
}

const isLeaderboardEndpoint = (value: unknown): boolean => {
  const endpoint = unwrapEndpoint(value)
  if (!endpoint) return false
  if (endpoint.name === 'browseEndpoint' && endpoint.payload?.browseId === 'FEhype_leaderboard') return true
  return endpoint.browseEndpoint?.browseId === 'FEhype_leaderboard'
}

/** True for `superTitleLink` runs that describe Hype points or Hype leaderboard rank rather than video hashtags. */
export const isHypeSuperTitleRun = (run: unknown): boolean => {
  if (!run || typeof run !== 'object') return false
  const endpoint = (run as { endpoint?: unknown, navigationEndpoint?: unknown }).endpoint
    ?? (run as { navigationEndpoint?: unknown }).navigationEndpoint
  return findHypeInfoCommand(endpoint) !== undefined || isLeaderboardEndpoint(endpoint)
}

type MenuItemLike = {
  icon_type?: string
  icon?: { iconType?: string }
  text?: unknown
  endpoint?: unknown
  service_endpoint?: unknown
  serviceEndpoint?: unknown
  menu_item?: MenuItemLike
  top_level_button?: MenuItemLike
}

const extractAwardParamsFromMenu = (menu: unknown): string | undefined => {
  if (!menu || typeof menu !== 'object') return undefined
  const container = menu as { items?: MenuItemLike[], flexible_items?: MenuItemLike[], top_level_buttons?: MenuItemLike[] }
  const candidates = [
    ...(container.items ?? []),
    ...(container.flexible_items ?? []),
    ...(container.top_level_buttons ?? []),
  ]
  for (const rawItem of candidates) {
    const item = rawItem?.menu_item ?? rawItem?.top_level_button ?? rawItem
    if (!item || typeof item !== 'object') continue
    const icon = item.icon_type ?? item.icon?.iconType
    if (!icon || !HYPE_ICONS.has(icon)) continue
    const endpoint = unwrapEndpoint(item.endpoint ?? item.service_endpoint ?? item.serviceEndpoint)
    const params = endpoint?.name === 'getPdgBuyFlowCommand'
      ? endpoint.payload?.params
      : endpoint?.getPdgBuyFlowCommand?.params
    if (typeof params === 'string' && params.length > 0) return params
  }
  return undefined
}

const formatPointsText = (raw: string): string => {
  const trimmed = raw.trim()
  if (/hype\s+points?/i.test(trimmed)) return trimmed
  return `${trimmed} hype point${trimmed === '1' ? '' : 's'}`
}

/**
 * Extracts YouTube Hype points/rank, info panel request args, and award capability from a parsed `/next` response.
 * Returns `{}` for ineligible or expired videos so downstream UI can omit Hype cleanly.
 */
export const extractWatchHype = (
  input: unknown,
  videoId: string,
  channelId?: string,
): { hype?: SourceWatchHype, awardParams?: string } => {
  const memo = (input as { contents_memo?: { get(type: string): unknown[] | undefined } } | undefined)?.contents_memo
  if (!memo) return {}

  const primary = memo.get('VideoPrimaryInfo')?.[0] as {
    super_title_link?: { runs?: unknown[] }
    menu?: unknown
  } | undefined

  let pointsText: string | undefined
  let exactPointsText: string | undefined
  let rankText: string | undefined
  let leaderboardUrl: string | undefined
  let infoPanel: SourceHypeInfoPanel | undefined

  for (const rawRun of primary?.super_title_link?.runs ?? []) {
    if (!rawRun || typeof rawRun !== 'object') continue
    const run = rawRun as { text?: string, endpoint?: unknown, navigationEndpoint?: unknown }
    const endpoint = run.endpoint ?? run.navigationEndpoint
    const panel = findHypeInfoCommand(endpoint)
    if (panel) {
      pointsText = run.text?.trim() || pointsText
      infoPanel = panel
      continue
    }
    if (isLeaderboardEndpoint(endpoint)) {
      rankText = run.text?.trim() || rankText
      leaderboardUrl = HYPE_LEADERBOARD_PATH
    }
  }

  const factoidNode = memo.get('HypePointsFactoid')?.[0] as { factoid?: { value?: unknown } } | undefined
  const factoidValue = readText(factoidNode?.factoid?.value)
  if (!pointsText && factoidValue) {
    exactPointsText = factoidValue
    pointsText = formatPointsText(factoidValue)
  }

  const awardParams = extractAwardParamsFromMenu(primary?.menu)
  const canHype = Boolean(awardParams)

  if (!infoPanel && (canHype || rankText) && channelId) {
    infoPanel = {
      panelId: HYPE_PANEL_ID,
      params: encodeHypeInfoParams(videoId, channelId),
    }
  }

  if (!pointsText && !rankText && !canHype && !infoPanel) return {}

  const hype: SourceWatchHype = {
    ...(pointsText ? { pointsText } : {}),
    ...(exactPointsText ? { exactPointsText } : {}),
    ...(rankText ? { rankText } : {}),
    ...(leaderboardUrl ? { leaderboardUrl } : {}),
    canHype,
    ...(infoPanel ? { infoPanel } : {}),
  }

  return {
    hype,
    ...(awardParams ? { awardParams } : {}),
  }
}

const walkObjects = (root: unknown, visit: (obj: Record<string, unknown>) => void) => {
  const seen = new Set<object>()
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current || typeof current !== 'object') continue
    if (seen.has(current)) continue
    seen.add(current)
    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i--) stack.push(current[i])
      continue
    }
    const obj = current as Record<string, unknown>
    visit(obj)
    const values = Object.values(obj)
    for (let i = values.length - 1; i >= 0; i--) stack.push(values[i])
  }
}

type HypePanelParagraph = {
  title?: unknown
  body?: unknown
  headline?: unknown
  text?: unknown
}

type HypePanelContentItem = {
  basicContentViewModel?: {
    title?: unknown
    subtitle?: unknown
    headline?: unknown
    paragraphs?: HypePanelParagraph[]
  }
}

/** Parses a raw `POST /youtubei/v1/get_panel` response for `PAhype_info_panel` into Hype stats, info sections, and quota text. */
export const parseHypeInfoPanel = (data: unknown): SourceHypeInfo => {
  const stats: SourceHypeStat[] = []
  const statKeys = new Set<string>()
  const sections: SourceHypeInfoSection[] = []
  const sectionKeys = new Set<string>()
  let remainingText: string | undefined
  let hasSignInCommand = false

  walkObjects(data, (obj) => {
    const layout = obj.linearLayoutViewModel as { items?: HypePanelContentItem[] } | undefined
    if (Array.isArray(layout?.items)) {
      for (const entry of layout.items) {
        const bc = entry?.basicContentViewModel
        if (!bc) continue
        let value = readText(bc.title)
        let label = readText(bc.subtitle)
        if (!value && !label && bc.headline && Array.isArray(bc.paragraphs) && bc.paragraphs.length === 1 && !bc.paragraphs[0]?.headline) {
          value = readText(bc.headline)
          label = readText(bc.paragraphs[0]?.text ?? bc.paragraphs[0]?.body)
        }
        if (!value || !label) continue
        const key = `${label}:${value}`
        if (statKeys.has(key)) continue
        statKeys.add(key)
        stats.push({ value, label })
      }
    }

    if ('signInEndpoint' in obj) hasSignInCommand = true

    const paragraphs = obj.paragraphs as HypePanelParagraph[] | undefined
    if (Array.isArray(paragraphs)) {
      const parentHasHeadline = Boolean(readText(obj.headline) ?? readText(obj.title))
      for (const paragraph of paragraphs) {
        const bodyText = readText(paragraph?.text ?? paragraph?.body)?.trim()
        if (!bodyText) continue
        const titleText = readText(paragraph?.headline ?? paragraph?.title)?.trim()
        const hasQuotaCopy = /^you can hype\b/i.test(bodyText)
          || /^sign in to hype\b/i.test(bodyText)
          || (titleText ? /how much can i hype/i.test(titleText) : false)
        if (hasQuotaCopy) remainingText = bodyText
        if (parentHasHeadline && !titleText) continue
        const sectionKey = `${titleText ?? ''}\0${bodyText}`
        if (!sectionKeys.has(sectionKey)) {
          sectionKeys.add(sectionKey)
          sections.push({
            ...(titleText ? { title: titleText } : {}),
            body: bodyText,
          })
        }
      }
    }
  })

  const requiresSignIn = hasSignInCommand || Boolean(remainingText && /sign in/i.test(remainingText))
  return {
    stats,
    sections,
    ...(remainingText ? { remainingText } : {}),
    requiresSignIn,
  }
}

type RawThumbnail = {
  url?: string
  width?: number
  height?: number
}

const toHttpsUrl = (url: string | undefined): string | undefined =>
  url?.startsWith('//') ? `https:${url}` : url

const pickThumbnail = (items: RawThumbnail[] | undefined): { thumbnail?: string, thumbnailSrcset?: string } => {
  if (!Array.isArray(items) || items.length === 0) return {}
  const valid = items
    .map((item) => {
      const url = toHttpsUrl(item?.url)
      return url ? { url, width: item.width } : undefined
    })
    .filter((item): item is { url: string, width: number | undefined } => Boolean(item))
  if (valid.length === 0) return {}
  const sorted = [...valid].sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
  const thumbnail = sorted[sorted.length - 1]?.url
  const described = sorted.filter((item): item is { url: string, width: number } =>
    typeof item.width === 'number' && Number.isFinite(item.width) && item.width > 0,
  )
  const byWidth = new Map(described.map((item) => [item.width, item.url]))
  const thumbnailSrcset = byWidth.size >= 2
    ? [...byWidth]
        .sort((a, b) => a[0] - b[0])
        .map(([width, url]) => `${url} ${width}w`)
        .join(', ')
    : undefined
  return { thumbnail, ...(thumbnailSrcset ? { thumbnailSrcset } : {}) }
}

const parseDurationSeconds = (value: string | undefined): number | undefined => {
  if (!value) return undefined
  const parts = value.trim().split(':').map(Number)
  if (parts.length < 2 || parts.some((part) => !Number.isFinite(part) || part < 0)) return undefined
  return parts.reduce((total, part) => total * 60 + part, 0)
}

type RawLeaderboardEndpoint = {
  browseEndpoint?: { browseId?: string }
  commandMetadata?: { webCommandMetadata?: { url?: string } }
}

const playlistIdFromEndpoint = (endpoint: RawLeaderboardEndpoint | undefined): string | undefined => {
  const browseId = endpoint?.browseEndpoint?.browseId
  if (browseId?.startsWith('VL') && browseId.length > 2) return browseId.slice(2)
  const url = endpoint?.commandMetadata?.webCommandMetadata?.url
  if (!url) return undefined
  try {
    return new URL(url, 'https://www.youtube.com').searchParams.get('list') ?? undefined
  } catch {
    return undefined
  }
}

type RawGridVideo = {
  videoId?: string
  channelId?: string
  title?: unknown
  thumbnail?: { thumbnails?: RawThumbnail[] }
  lengthText?: unknown
  viewCountText?: unknown
  shortViewCountText?: unknown
  publishedTimeText?: unknown
  badges?: { metadataBadgeRenderer?: { label?: unknown } }[]
  ownerBadges?: { metadataBadgeRenderer?: { style?: string } }[]
  shortBylineText?: { runs?: { text?: string, navigationEndpoint?: RawLeaderboardEndpoint }[] }
  longBylineText?: { runs?: { text?: string, navigationEndpoint?: RawLeaderboardEndpoint }[] }
  channelThumbnailSupportedRenderers?: {
    channelThumbnailWithLinkRenderer?: { thumbnail?: { thumbnails?: RawThumbnail[] } }
  }
  channelThumbnail?: { thumbnails?: RawThumbnail[] }
  thumbnailOverlays?: { thumbnailOverlayTimeStatusRenderer?: { text?: unknown } }[]
}

const HYPE_RANK_BADGE_RE = /^#\d+\s+hyped\b/i

const normalizeLeaderboardEntry = (rawVideo: RawGridVideo | undefined): SourceHypeLeaderboardEntry | undefined => {
  const id = rawVideo?.videoId?.trim()
  const title = readText(rawVideo?.title)?.trim()
  if (!id || !title) return undefined

  const { thumbnail, thumbnailSrcset } = pickThumbnail(rawVideo?.thumbnail?.thumbnails)
  const overlayTime = rawVideo?.thumbnailOverlays
    ?.map((overlay) => readText(overlay?.thumbnailOverlayTimeStatusRenderer?.text))
    .find(Boolean)
  const durationSeconds = parseDurationSeconds(overlayTime ?? readText(rawVideo?.lengthText))
  const viewCount = readText(rawVideo?.viewCountText) ?? readText(rawVideo?.shortViewCountText)
  const publishedText = readText(rawVideo?.publishedTimeText)
  const rawBadges = (rawVideo?.badges ?? [])
    .map((badge) => readText(badge?.metadataBadgeRenderer?.label)?.trim())
    .filter((label): label is string => Boolean(label))
  const rankBadge = rawBadges.find((label) => HYPE_RANK_BADGE_RE.test(label))
  // Keep leaderboard rank tags out of Video.badges so normalized Video:<id> cache entries do not leak rank chips elsewhere.
  const badges = rawBadges.filter((label) => !HYPE_RANK_BADGE_RE.test(label))

  const bylineRun = rawVideo?.shortBylineText?.runs?.[0] ?? rawVideo?.longBylineText?.runs?.[0]
  const channelName = bylineRun?.text?.trim()
  const channelId = bylineRun?.navigationEndpoint?.browseEndpoint?.browseId?.trim() || rawVideo?.channelId?.trim()
  const avatar = pickThumbnail(
    rawVideo?.channelThumbnailSupportedRenderers?.channelThumbnailWithLinkRenderer?.thumbnail?.thumbnails
      ?? rawVideo?.channelThumbnail?.thumbnails,
  ).thumbnail
  const badgeStyles = new Set((rawVideo?.ownerBadges ?? []).map((b) => b?.metadataBadgeRenderer?.style).filter(Boolean))
  const isVerifiedArtist = badgeStyles.has('BADGE_STYLE_TYPE_VERIFIED_ARTIST') || undefined
  const isVerified = !isVerifiedArtist && badgeStyles.has('BADGE_STYLE_TYPE_VERIFIED') ? true : undefined

  const channel: SourceChannel | undefined = channelId && channelName
    ? {
        id: channelId,
        name: channelName,
        ...(avatar ? { avatar } : {}),
        ...(isVerified ? { isVerified } : {}),
        ...(isVerifiedArtist ? { isVerifiedArtist } : {}),
      }
    : undefined

  return {
    ...(rankBadge ? { rankBadge } : {}),
    video: {
      id,
      title,
      ...(thumbnail ? { thumbnail } : {}),
      ...(thumbnailSrcset ? { thumbnailSrcset } : {}),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      ...(viewCount ? { viewCount } : {}),
      ...(publishedText ? { publishedText } : {}),
      badges,
      ...(channel ? { channel } : {}),
    },
  }
}

type RawHypeShelf = {
  title?: unknown
  endpoint?: RawLeaderboardEndpoint
  menu?: {
    menuRenderer?: {
      topLevelButtons?: { buttonRenderer?: { navigationEndpoint?: RawLeaderboardEndpoint } }[]
    }
  }
  content?: {
    horizontalListRenderer?: { items?: RawHypeShelfItem[] }
    expandedShelfContentsRenderer?: { items?: RawHypeShelfItem[] }
  }
}

type RawHypeShelfItem = {
  gridVideoRenderer?: RawGridVideo
  videoRenderer?: RawGridVideo
  compactVideoRenderer?: RawGridVideo
}

/** Parses a raw `POST /youtubei/v1/browse` response for `FEhype_leaderboard` into category shelves of Hype videos. */
export const parseHypeLeaderboard = (data: unknown): SourceHypeLeaderboard => {
  const root = (data ?? {}) as {
    header?: {
      pageHeaderRenderer?: {
        pageTitle?: string
        content?: {
          pageHeaderViewModel?: {
            title?: { dynamicTextViewModel?: { text?: unknown } }
          }
        }
      }
    }
    contents?: {
      twoColumnBrowseResultsRenderer?: {
        tabs?: {
          tabRenderer?: {
            content?: {
              sectionListRenderer?: {
                contents?: {
                  itemSectionRenderer?: {
                    contents?: { shelfRenderer?: RawHypeShelf }[]
                  }
                }[]
              }
            }
          }
        }[]
      }
    }
  }

  const pageHeader = root.header?.pageHeaderRenderer
  const title = readText(pageHeader?.content?.pageHeaderViewModel?.title?.dynamicTextViewModel?.text)
    ?? pageHeader?.pageTitle?.trim()
    ?? 'Hype'

  const shelves: SourceHypeShelf[] = []
  const seenShelfTitles = new Set<string>()
  const tabs = root.contents?.twoColumnBrowseResultsRenderer?.tabs ?? []

  for (const tab of tabs) {
    const sections = tab?.tabRenderer?.content?.sectionListRenderer?.contents ?? []
    for (const section of sections) {
      for (const content of section?.itemSectionRenderer?.contents ?? []) {
        const rawShelf = content?.shelfRenderer
        if (!rawShelf) continue
        const shelfTitle = readText(rawShelf.title)?.trim()
        if (!shelfTitle || seenShelfTitles.has(shelfTitle)) continue

        const rawItems = rawShelf.content?.horizontalListRenderer?.items
          ?? rawShelf.content?.expandedShelfContentsRenderer?.items
          ?? []
        const entries: SourceHypeLeaderboardEntry[] = []
        const seenVideoIds = new Set<string>()
        for (const item of rawItems) {
          const entry = normalizeLeaderboardEntry(
            item?.gridVideoRenderer ?? item?.videoRenderer ?? item?.compactVideoRenderer,
          )
          if (!entry || seenVideoIds.has(entry.video.id)) continue
          seenVideoIds.add(entry.video.id)
          entries.push(entry)
        }
        if (entries.length === 0) continue

        const playlistId = playlistIdFromEndpoint(
          rawShelf.menu?.menuRenderer?.topLevelButtons?.[0]?.buttonRenderer?.navigationEndpoint ?? rawShelf.endpoint,
        )
        seenShelfTitles.add(shelfTitle)
        shelves.push({
          title: shelfTitle,
          ...(playlistId ? { playlistId } : {}),
          entries,
        })
      }
    }
  }

  return { title, shelves }
}

/** Parses a raw `POST /youtubei/v1/pdg/get_pdg_buy_flow` response after triggering a free Hype award. */
export const parseHypeAwardResponse = (videoId: string, data: unknown): SourceHypeAwardResult => {
  let compactPoints: string | undefined
  let exactPoints: string | undefined
  let pointsAddedText: string | undefined
  let remainingText: string | undefined
  let canHypeAgain: boolean | undefined
  let infoPanel: SourceHypeInfoPanel | undefined
  let popupMessage: string | undefined
  let flowMessage: string | undefined

  walkObjects(data, (obj) => {
    const hypePoints = obj.hypePointsEntity as {
      compactRollToNumber?: { text?: string }
      expandedRollToNumber?: { text?: string }
    } | undefined
    if (hypePoints) {
      compactPoints = readText(hypePoints.compactRollToNumber) ?? compactPoints
      exactPoints = readText(hypePoints.expandedRollToNumber) ?? exactPoints
    }

    const teaser = obj.hypeTeaserEntity as { buttonState?: string } | undefined
    if (teaser?.buttonState) {
      canHypeAgain = teaser.buttonState === 'HYPE_TEASER_BUTTON_STATE_HYPE_AGAIN'
    }

    const buyFlow = obj.hypeBuyFlowViewModel as {
      rollingNumberTitle?: { rollToNumber?: { text?: string } }
      subtitle?: unknown
      title?: unknown
      description?: unknown
    } | undefined
    if (buyFlow) {
      compactPoints = readText(buyFlow.rollingNumberTitle?.rollToNumber) ?? compactPoints
      pointsAddedText = readText(buyFlow.subtitle) ?? pointsAddedText
      const titleText = readText(buyFlow.title)
      const descText = readText(buyFlow.description)
      if (!flowMessage && (titleText || descText)) {
        flowMessage = [titleText, descText].filter(Boolean).join(': ')
      }
    }

    const footer = obj.hypeBuyFlowFooterViewModel as { belowButtonText?: unknown } | undefined
    if (footer?.belowButtonText) {
      remainingText = readText(footer.belowButtonText) ?? remainingText
    }

    const header = obj.engagementPanelTitleHeaderRenderer as { actionButton?: { buttonViewModel?: unknown } } | undefined
    if (header?.actionButton) {
      infoPanel = findHypeInfoCommand(header.actionButton.buttonViewModel ?? header.actionButton) ?? infoPanel
    }

    const notification = obj.notificationActionRenderer as { responseText?: unknown } | undefined
    if (notification?.responseText && !popupMessage) {
      popupMessage = readText(notification.responseText)
    }

    const alert = obj.alertRenderer as { text?: unknown } | undefined
    if (alert?.text && !popupMessage) {
      popupMessage = readText(alert.text)
    }
  })

  const resolvedCompact = compactPoints
  const resolvedExact = exactPoints ?? resolvedCompact
  if (!resolvedCompact && !resolvedExact && !pointsAddedText) {
    throw new Error(popupMessage ?? flowMessage ?? 'youtube: could not hype this video')
  }

  return {
    videoId,
    ...(resolvedCompact ? { pointsText: formatPointsText(resolvedCompact) } : {}),
    ...(resolvedExact ? { exactPointsText: resolvedExact } : {}),
    ...(pointsAddedText ? { pointsAddedText } : {}),
    ...(remainingText ? { remainingText } : {}),
    ...(canHypeAgain !== undefined ? { canHypeAgain } : {}),
    ...(infoPanel ? { infoPanel } : {}),
  }
}
