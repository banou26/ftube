import type { SourceHypeAwardResult, SourceHypeInfo, SourceHypeInfoPanel, SourceHypeStat, SourceWatchHype } from '../types'

import { encodeHypeInfoParams } from './protobuf'

const HYPE_PANEL_ID = 'PAhype_info_panel'
const HYPE_LEADERBOARD_URL = 'https://www.youtube.com/feed/hype'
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
      leaderboardUrl = HYPE_LEADERBOARD_URL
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

/** Parses a raw `POST /youtubei/v1/get_panel` response for `PAhype_info_panel` into Hype stats and quota text. */
export const parseHypeInfoPanel = (data: unknown): SourceHypeInfo => {
  const stats: SourceHypeStat[] = []
  const statKeys = new Set<string>()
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
      for (const paragraph of paragraphs) {
        const bodyText = readText(paragraph?.text ?? paragraph?.body)
        if (!bodyText) continue
        const titleText = readText(paragraph?.headline ?? paragraph?.title) ?? ''
        const hasQuotaCopy = /^you can hype\b/i.test(bodyText)
          || /^sign in to hype\b/i.test(bodyText)
          || /how much can i hype/i.test(titleText)
        if (hasQuotaCopy) remainingText = bodyText.trim()
      }
    }
  })

  const requiresSignIn = hasSignInCommand || Boolean(remainingText && /sign in/i.test(remainingText))
  return {
    stats,
    ...(remainingText ? { remainingText } : {}),
    requiresSignIn,
  }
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
