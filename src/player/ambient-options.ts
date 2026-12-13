import type { AmbientArea, AmbientFillMode } from '@banou/media-player/ambient'

import { createAmbientRenderer } from '@banou/media-player/ambient'

export type { AmbientArea, AmbientFillMode } from '@banou/media-player/ambient'
export {
  AMBIENT_AREA_DEFAULT,
  AMBIENT_FILL_MODE_DEFAULT,
  AMBIENT_SPREAD_DEFAULT,
  AMBIENT_SPREAD_MAX,
  AMBIENT_SPREAD_MIN,
  ambientBarOpacity,
  ambientOpacity,
  coerceAmbientArea,
  coerceAmbientFillMode,
  coerceAmbientSpread,
} from '@banou/media-player/ambient'

export type AmbientPlacement = 'watch' | 'shorts'

const renderer = createAmbientRenderer()
export const { formatAmbientFilter, subscribeAmbientVideo } = renderer

/** Shorts uses the portrait spread even when the video inside the stage is landscape. */
export const computeAmbientGlowVars = (
  area: AmbientArea,
  spread: number,
  fillMode: AmbientFillMode,
  placement: AmbientPlacement = 'watch',
) => renderer.computeAmbientGlowVars(area, spread, fillMode, placement === 'shorts')

export type WatchAmbientSurfaceState = {
  fullPageBackdrop: boolean
  seamlessSurface: boolean
}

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
