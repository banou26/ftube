import type { AmbientArea } from '../player/ambient-options'

import { ambientBarOpacity, ambientOpacity, resolveWatchAmbientSurface } from '../player/ambient-options'
import { isEmbedPath } from '../player/embed-params'
import { normalizeHexColor } from './palette'

export type PageBackgroundKind = 'default' | 'solid' | 'gradient' | 'image'

export type PageBackgroundScope = 'browsing' | 'watch' | 'none'

export type PageBackgroundImageStatus = 'idle' | 'loading' | 'ready' | 'missing'

export type PageBackgroundSettings = {
  kind: PageBackgroundKind
  solidColor: string
  gradientFrom: string
  gradientTo: string
  gradientAngle: number
  imageId?: string
  imageName?: string
  imagePosX: number
  imagePosY: number
  dimmer: number
  applyToBrowsing: boolean
  applyToWatch: boolean
}

export const GRADIENT_ANGLE_PRESETS = [0, 45, 90, 135, 180, 225, 270, 315] as const

export const ALLOWED_BACKGROUND_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

export const MAX_BACKGROUND_IMAGE_BYTES = 20 * 1024 * 1024

export const DEFAULT_SOLID_COLOR = '#182234'
export const DEFAULT_GRADIENT_FROM = '#1e3a5f'
export const DEFAULT_GRADIENT_TO = '#4c1d4f'
export const DEFAULT_GRADIENT_ANGLE = 135
export const DEFAULT_IMAGE_POS_X = 50
export const DEFAULT_IMAGE_POS_Y = 50
export const DEFAULT_BACKGROUND_DIMMER = 40

export const DEFAULT_PAGE_BACKGROUND: PageBackgroundSettings = {
  kind: 'default',
  solidColor: DEFAULT_SOLID_COLOR,
  gradientFrom: DEFAULT_GRADIENT_FROM,
  gradientTo: DEFAULT_GRADIENT_TO,
  gradientAngle: DEFAULT_GRADIENT_ANGLE,
  imageId: undefined,
  imageName: undefined,
  imagePosX: DEFAULT_IMAGE_POS_X,
  imagePosY: DEFAULT_IMAGE_POS_Y,
  dimmer: DEFAULT_BACKGROUND_DIMMER,
  applyToBrowsing: true,
  applyToWatch: false,
}

const KIND_SET = new Set<string>(['default', 'solid', 'gradient', 'image'])

const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.round(Math.min(max, Math.max(min, value)))
}

const safeLabel = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, 180) : undefined
}

/** Returns a fresh default background configuration object. */
export const cloneDefaultPageBackground = (): PageBackgroundSettings => ({ ...DEFAULT_PAGE_BACKGROUND })

/** Validates stored or partial custom background settings while preserving safe defaults. */
export const coercePageBackground = (value: unknown): PageBackgroundSettings => {
  const raw = value && typeof value === 'object' ? (value as Partial<Record<keyof PageBackgroundSettings, unknown>>) : {}
  return {
    kind: typeof raw.kind === 'string' && KIND_SET.has(raw.kind) ? raw.kind as PageBackgroundKind : DEFAULT_PAGE_BACKGROUND.kind,
    solidColor: normalizeHexColor(raw.solidColor) ?? DEFAULT_SOLID_COLOR,
    gradientFrom: normalizeHexColor(raw.gradientFrom) ?? DEFAULT_GRADIENT_FROM,
    gradientTo: normalizeHexColor(raw.gradientTo) ?? DEFAULT_GRADIENT_TO,
    gradientAngle: clampInt(raw.gradientAngle, 0, 360, DEFAULT_GRADIENT_ANGLE),
    imageId: safeLabel(raw.imageId),
    imageName: safeLabel(raw.imageName),
    imagePosX: clampInt(raw.imagePosX, 0, 100, DEFAULT_IMAGE_POS_X),
    imagePosY: clampInt(raw.imagePosY, 0, 100, DEFAULT_IMAGE_POS_Y),
    dimmer: clampInt(raw.dimmer, 0, 100, DEFAULT_BACKGROUND_DIMMER),
    applyToBrowsing: typeof raw.applyToBrowsing === 'boolean' ? raw.applyToBrowsing : DEFAULT_PAGE_BACKGROUND.applyToBrowsing,
    applyToWatch: typeof raw.applyToWatch === 'boolean' ? raw.applyToWatch : DEFAULT_PAGE_BACKGROUND.applyToWatch,
  }
}

/** Maps a router pathname to the page background scope that controls backdrop visibility. */
export const pageBackgroundScopeForPath = (pathname: string): PageBackgroundScope => {
  if (isEmbedPath(pathname)) return 'none'
  if (pathname === '/watch' || pathname.startsWith('/watch/')) return 'watch'
  return 'browsing'
}

/** Returns whether a custom background should paint on the given route scope and image availability state. */
export const isPageBackgroundActive = (
  background: PageBackgroundSettings,
  scope: PageBackgroundScope,
  imageStatus: PageBackgroundImageStatus = 'idle',
): boolean => {
  if (scope === 'none' || background.kind === 'default') return false
  if (scope === 'browsing' && !background.applyToBrowsing) return false
  if (scope === 'watch' && !background.applyToWatch) return false
  if (background.kind === 'image') {
    return Boolean(background.imageId) && imageStatus === 'ready'
  }
  return true
}

const isSafeBackgroundImageUrl = (url: string | undefined): url is string =>
  typeof url === 'string' && /^(blob:|data:image\/(png|jpeg|webp)[;,]|https?:\/\/)/i.test(url.trim())

/** Computes inline CSS style declarations for the media layer of a custom background. */
export const computePageBackgroundStyle = (
  background: PageBackgroundSettings,
  imageUrl?: string,
): Record<string, string> => {
  if (background.kind === 'solid') {
    return { backgroundColor: background.solidColor }
  }
  if (background.kind === 'gradient') {
    return {
      backgroundImage: `linear-gradient(${background.gradientAngle}deg, ${background.gradientFrom}, ${background.gradientTo})`,
    }
  }
  if (background.kind === 'image' && isSafeBackgroundImageUrl(imageUrl)) {
    const escaped = imageUrl.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
    return {
      backgroundImage: `url("${escaped}")`,
      backgroundSize: 'cover',
      backgroundPosition: `${background.imagePosX}% ${background.imagePosY}%`,
      backgroundRepeat: 'no-repeat',
    }
  }
  return {}
}

/** Converts integer dimmer percent (0..100) into CSS opacity fraction (0..1). */
export const computePageDimmerOpacity = (dimmer: number): number =>
  clampInt(dimmer, 0, 100, DEFAULT_BACKGROUND_DIMMER) / 100

export type WatchLayerId = 'base' | 'page-backdrop' | 'ambient-glow' | 'content' | 'chrome'

export type WatchBackdropLayers = {
  pageBackdropActive: boolean
  ambientGlowActive: boolean
  fullPageAmbient: boolean
  seamlessStage: boolean
  ambientBarsActive: boolean
  layerOrder: readonly WatchLayerId[]
}

/**
 * Resolves Watch page backdrop and ambient lighting visibility and layer ordering from the same
 * eligibility functions used by the live Watch route so Home/Watch previews stay in parity.
 */
export const resolveWatchBackdropLayers = ({
  background,
  imageStatus,
  ambientMode,
  ambientArea,
  reducedMotion = false,
  fullscreen = false,
  docked = false,
  inDocumentPip = false,
  hasFrame = true,
  blocked = false,
  scrollSuppressed = false,
}: {
  background: PageBackgroundSettings
  imageStatus: PageBackgroundImageStatus
  ambientMode: boolean
  ambientArea: AmbientArea
  reducedMotion?: boolean
  fullscreen?: boolean
  docked?: boolean
  inDocumentPip?: boolean
  hasFrame?: boolean
  blocked?: boolean
  scrollSuppressed?: boolean
}): WatchBackdropLayers => {
  const pageBackdropActive = isPageBackgroundActive(background, 'watch', imageStatus)
  const glowOpacity = ambientOpacity({ enabled: ambientMode, fullscreen, docked, reducedMotion })
  const surface = resolveWatchAmbientSurface({
    ambientMode,
    ambientArea,
    docked,
    inDocumentPip,
    fullscreen,
    reducedMotion,
    scrollSuppressed,
    hasFrame,
    blocked,
  })
  const fullPageAmbient = surface.fullPageBackdrop && !scrollSuppressed
  const ambientGlowActive = glowOpacity > 0 && !(ambientArea === 'full-page' && scrollSuppressed)
  const ambientBarsActive = ambientBarOpacity({
    enabled: ambientMode,
    fullscreen,
    docked,
    reducedMotion,
    hasFrame,
    blocked,
    fullPage: surface.fullPageBackdrop,
  }) > 0

  const layerOrder: WatchLayerId[] = ['base']
  if (pageBackdropActive) layerOrder.push('page-backdrop')
  if (ambientGlowActive) layerOrder.push('ambient-glow')
  layerOrder.push('content', 'chrome')

  return {
    pageBackdropActive,
    ambientGlowActive,
    fullPageAmbient,
    seamlessStage: surface.seamlessSurface,
    ambientBarsActive,
    layerOrder,
  }
}

/** Summarizes the active custom background configuration in a short label. */
export const summarizePageBackground = (
  background: PageBackgroundSettings,
  imageStatus: PageBackgroundImageStatus = 'idle',
): string => {
  if (background.kind === 'default') return 'Default'
  if (background.kind === 'solid') return `Solid (${background.solidColor.toUpperCase()})`
  if (background.kind === 'gradient') return `Gradient (${background.gradientAngle}deg)`
  if (imageStatus === 'missing') return 'Image unavailable'
  return background.imageName ? `Image (${background.imageName})` : 'Image'
}
