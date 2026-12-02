export type AmbientArea = 'around' | 'sides' | 'top-bottom' | 'full-page'

export type AmbientFillMode = 'edge' | 'stretch' | 'average' | 'vivid'

export type AmbientPlacement = 'watch' | 'shorts'

export const AMBIENT_OPACITY = 0.72
export const AMBIENT_BAR_OPACITY = 0.88

export type AmbientState = {
  enabled: boolean
  fullscreen: boolean
  docked: boolean
  reducedMotion: boolean
}

export type AmbientBarState = AmbientState & {
  hasFrame: boolean
  blocked: boolean
  fullPage?: boolean
  allowFullscreen?: boolean
}

export type WatchAmbientSurfaceState = {
  fullPageBackdrop: boolean
  seamlessSurface: boolean
}

/**
 * Computes the halo opacity so ambient lighting shows only on the watch page
 * when enabled and motion is allowed.
 */
export const ambientOpacity = ({ enabled, fullscreen, docked, reducedMotion }: AmbientState) =>
  enabled && !fullscreen && !docked && !reducedMotion ? AMBIENT_OPACITY : 0

/**
 * Computes the inner bar-backdrop opacity so colored pillarbox/letterbox fills
 * appear inside the watch player once a decoded video frame is ready, staying hidden
 * when Watch full-page ambient mode spans behind a transparent player surface.
 */
export const ambientBarOpacity = ({ enabled, fullscreen, docked, reducedMotion, hasFrame, blocked, fullPage = false, allowFullscreen = false }: AmbientBarState) =>
  enabled && (!fullscreen || allowFullscreen) && !docked && !reducedMotion && !fullPage && hasFrame && !blocked ? AMBIENT_BAR_OPACITY : 0

/**
 * Resolves whether Watch player bars should be suppressed (`fullPageBackdrop`) and
 * whether the stage container should paint transparent (`seamlessSurface`) so the
 * full-page ambient glow extends seamlessly behind the header and stage.
 */
export const resolveWatchAmbientSurface = ({
  ambientMode,
  ambientArea,
  docked,
  inDocumentPip,
  fullscreen,
  reducedMotion,
  scrollSuppressed = false,
  hasFrame,
  blocked,
}: {
  ambientMode: boolean
  ambientArea: AmbientArea
  docked: boolean
  inDocumentPip: boolean
  fullscreen: boolean
  reducedMotion: boolean
  scrollSuppressed?: boolean
  hasFrame: boolean
  blocked: boolean
}): WatchAmbientSurfaceState => {
  const fullPageBackdrop = ambientMode && ambientArea === 'full-page' && !docked && !inDocumentPip && !fullscreen && !reducedMotion
  return {
    fullPageBackdrop,
    seamlessSurface: fullPageBackdrop && !scrollSuppressed && hasFrame && !blocked,
  }
}

export const AMBIENT_AREA_DEFAULT: AmbientArea = 'around'
export const AMBIENT_FILL_MODE_DEFAULT: AmbientFillMode = 'edge'
export const AMBIENT_SPREAD_MIN = 25
export const AMBIENT_SPREAD_MAX = 200
export const AMBIENT_SPREAD_DEFAULT = 100

export type AmbientOption<T extends string> = {
  value: T
  label: string
  description: string
}

export const AMBIENT_AREA_OPTIONS: AmbientOption<AmbientArea>[] = [
  {
    value: 'around',
    label: 'Around player',
    description: 'Soft halo glowing evenly around all sides of the player.',
  },
  {
    value: 'sides',
    label: 'Sides only',
    description: 'Wider glow concentrated along the left and right edges.',
  },
  {
    value: 'top-bottom',
    label: 'Top & bottom',
    description: 'Ambient glow along the top and bottom borders only.',
  },
  {
    value: 'full-page',
    label: 'Full page',
    description: 'Fills the entire page backdrop behind the header and sidebar.',
  },
]

export const AMBIENT_FILL_MODE_OPTIONS: AmbientOption<AmbientFillMode>[] = [
  {
    value: 'edge',
    label: 'Edge match',
    description: 'Samples the outer edges of the video so nearby glow matches each border.',
  },
  {
    value: 'stretch',
    label: 'Full frame',
    description: 'Stretches the whole video frame softly behind the player.',
  },
  {
    value: 'average',
    label: 'Average color',
    description: 'Blends the frame into a single smooth overall color.',
  },
  {
    value: 'vivid',
    label: 'Vivid',
    description: 'Boosts color saturation and brightness for a stronger glow.',
  },
]

export const AMBIENT_SPREAD_PRESETS = [50, 100, 150, 200] as const

const AREA_SET = new Set<string>(['around', 'sides', 'top-bottom', 'full-page'])
const FILL_SET = new Set<string>(['edge', 'stretch', 'average', 'vivid'])

export const coerceAmbientArea = (value: unknown): AmbientArea =>
  typeof value === 'string' && AREA_SET.has(value) ? value as AmbientArea : AMBIENT_AREA_DEFAULT

export const coerceAmbientSpread = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return AMBIENT_SPREAD_DEFAULT
  return Math.round(Math.min(AMBIENT_SPREAD_MAX, Math.max(AMBIENT_SPREAD_MIN, value)))
}

export const coerceAmbientFillMode = (value: unknown): AmbientFillMode =>
  typeof value === 'string' && FILL_SET.has(value) ? value as AmbientFillMode : AMBIENT_FILL_MODE_DEFAULT

/** The blur, saturation and brightness an ambient layer gets, kept apart so a canvas can bake them in with `ctx.filter`. */
export type AmbientFilter = {
  blurRem: number
  saturate: number
  brightness: number
}

/** Writes an ambient filter as a CSS `filter` value, with the blur in rem. */
export const formatAmbientFilter = ({ blurRem, saturate, brightness }: AmbientFilter): string =>
  `blur(${blurRem.toFixed(2)}rem) saturate(${saturate}) brightness(${brightness})`

export type AmbientGlowVars = {
  position: 'absolute' | 'fixed'
  top: string
  right: string
  bottom: string
  left: string
  bleed: string
  mask: string
  /** `filterSpec` as a CSS `filter` value. */
  filter: string
  filterSpec: AmbientFilter
  opacityScale: number
}

const MASK_AROUND_HORIZONTAL = 'linear-gradient(90deg, transparent 0%, rgba(0, 0, 0, 0.65) 5%, rgba(0, 0, 0, 1) 11%, rgba(0, 0, 0, 1) 89%, rgba(0, 0, 0, 0.65) 95%, transparent 100%)'
const MASK_AROUND_VERTICAL = 'linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.7) 7%, rgba(0, 0, 0, 1) 15%, rgba(0, 0, 0, 1) 82%, rgba(0, 0, 0, 0.65) 92%, transparent 100%)'
const MASK_AROUND = `${MASK_AROUND_HORIZONTAL}, ${MASK_AROUND_VERTICAL}`
const MASK_SIDES_HORIZONTAL = 'linear-gradient(90deg, transparent 0%, rgba(0, 0, 0, 0.55) 14%, rgba(0, 0, 0, 1) 30%, rgba(0, 0, 0, 1) 70%, rgba(0, 0, 0, 0.55) 86%, transparent 100%)'
const MASK_SIDES_VERTICAL = 'linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 1) 3%, rgba(0, 0, 0, 1) 97%, transparent 100%)'
const MASK_SIDES = `${MASK_SIDES_HORIZONTAL}, ${MASK_SIDES_VERTICAL}`
const MASK_TOP_BOTTOM_VERTICAL = 'linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.72) 8%, rgba(0, 0, 0, 1) 18%, rgba(0, 0, 0, 1) 82%, rgba(0, 0, 0, 0.72) 92%, transparent 100%)'
const MASK_TOP_BOTTOM_HORIZONTAL = 'linear-gradient(90deg, transparent 0%, rgba(0, 0, 0, 1) 2.5%, rgba(0, 0, 0, 1) 97.5%, transparent 100%)'
const MASK_TOP_BOTTOM = `${MASK_TOP_BOTTOM_VERTICAL}, ${MASK_TOP_BOTTOM_HORIZONTAL}`

const remOffset = (baseRem: number, scale: number) =>
  baseRem === 0 ? '0px' : `${(-baseRem * scale).toFixed(2)}rem`

/** Computes CSS positioning, edge-fade mask, filter, and opacity scaling for AmbientGlow. */
export const computeAmbientGlowVars = (
  area: AmbientArea,
  spread: number,
  fillMode: AmbientFillMode,
  placement: AmbientPlacement = 'watch',
): AmbientGlowVars => {
  const safeArea = coerceAmbientArea(area)
  const safeSpread = coerceAmbientSpread(spread)
  const safeFill = coerceAmbientFillMode(fillMode)
  const scale = safeSpread / 100
  const isShorts = placement === 'shorts'

  const baseBlur = 7.6 * (0.65 + 0.35 * scale)
  const blurRem = Math.min(13.5, Math.max(4.2, safeArea === 'full-page' ? baseBlur * 1.2 : baseBlur))
  const blurBleed = `${(blurRem * 3).toFixed(2)}rem`
  const filterSpec: AmbientFilter = safeFill === 'vivid'
    ? { blurRem, saturate: 2.2, brightness: 1.16 }
    : safeFill === 'average'
      ? { blurRem, saturate: 1.45, brightness: 1.05 }
      : safeFill === 'stretch'
        ? { blurRem, saturate: 1.55, brightness: 1.06 }
        : { blurRem, saturate: 1.65, brightness: 1.08 }
  const filter = formatAmbientFilter(filterSpec)

  const opacityScale = safeFill === 'vivid'
    ? 1.15
    : safeFill === 'average'
      ? 0.95
      : safeArea === 'full-page'
        ? 0.85
        : 1

  if (safeArea === 'full-page') {
    return {
      position: 'fixed',
      top: '0px',
      right: '0px',
      bottom: '0px',
      left: '0px',
      bleed: blurBleed,
      mask: 'none',
      filter,
      filterSpec,
      opacityScale,
    }
  }

  if (safeArea === 'sides') {
    const sideBase = isShorts ? 16 : 9.6
    return {
      position: 'absolute',
      top: '0px',
      right: remOffset(sideBase, scale),
      bottom: '0px',
      left: remOffset(sideBase, scale),
      bleed: blurBleed,
      mask: MASK_SIDES,
      filter,
      filterSpec,
      opacityScale,
    }
  }

  if (safeArea === 'top-bottom') {
    const topBase = isShorts ? 8 : 6.4
    const bottomBase = isShorts ? 10 : 12.8
    return {
      position: 'absolute',
      top: remOffset(topBase, scale),
      right: '0px',
      bottom: remOffset(bottomBase, scale),
      left: '0px',
      bleed: blurBleed,
      mask: MASK_TOP_BOTTOM,
      filter,
      filterSpec,
      opacityScale,
    }
  }

  // 'around': Watch preserves youtube.com halo proportions; Shorts spreads wide beyond the 9:16 stage so it is clearly visible beside vertical frames.
  const topBase = isShorts ? 7.2 : 4.8
  const sideBase = isShorts ? 14 : 6.4
  const bottomBase = isShorts ? 10.8 : 11.2
  return {
    position: 'absolute',
    top: remOffset(topBase, scale),
    right: remOffset(sideBase, scale),
    bottom: remOffset(bottomBase, scale),
    left: remOffset(sideBase, scale),
    bleed: blurBleed,
    mask: MASK_AROUND,
    filter,
    filterSpec,
    opacityScale,
  }
}
