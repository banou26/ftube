import type { Storyboard, StoryboardFrame } from '../frame/storyboard'

export type SeekPreviewLayout = {
  clampedLeft: number | undefined
  frameWidth: number | undefined
  frameHeight: number | undefined
  sheetWidth: number | undefined
  bgX: number | undefined
  bgY: number | undefined
}

// Controls bar (56 px), scrubber (16 px), heatmap clearance (48 px visible / 8 px normal), timestamp pill (28 px), bottom gap (8 px), frame borders (4 px).
const BASE_OVERHEAD_PX = 56 + 16 + 28 + 8 + 4
const HEATMAP_ALLOWANCE_PX = 48
const NORMAL_ALLOWANCE_PX = 8
const MIN_THUMB_WIDTH_PX = 80
const MIN_THUMB_HEIGHT_PX = 24
const WIDTH_SHARE = 0.42
const FRAME_BORDER_PX = 4
const FALLBACK_PILL_WIDTH_PX = 48

/**
 * Computes scaled thumbnail dimensions, sprite sheet metrics, and a horizontally clamped center `left` position in px
 * so storyboard hover previews never overflow compact mobile viewports or player edges.
 */
export const layoutSeekPreview = ({
  ratio,
  railWidth,
  playerHeight,
  frame,
  board,
  heatmapVisible,
  previewWidth,
}: {
  ratio: number
  railWidth: number
  playerHeight: number
  frame?: StoryboardFrame
  board?: Storyboard
  heatmapVisible: boolean
  previewWidth?: number
}): SeekPreviewLayout => {
  let frameWidth: number | undefined
  let frameHeight: number | undefined
  let sheetWidth: number | undefined
  let bgX: number | undefined
  let bgY: number | undefined

  if (frame && board) {
    const overhead = BASE_OVERHEAD_PX + (heatmapVisible ? HEATMAP_ALLOWANCE_PX : NORMAL_ALLOWANCE_PX)
    const maxW = railWidth > 0 ? Math.max(MIN_THUMB_WIDTH_PX, Math.min(frame.width, Math.floor(railWidth * WIDTH_SHARE))) : frame.width
    const maxH = playerHeight > 0 ? Math.max(MIN_THUMB_HEIGHT_PX, Math.min(frame.height, Math.floor(playerHeight - overhead))) : frame.height
    const scale = Math.min(1, maxW / frame.width, maxH / frame.height)
    frameWidth = Math.max(1, Math.round(frame.width * scale))
    frameHeight = Math.max(1, Math.round(frame.height * scale))
    sheetWidth = board.columns * frame.width * scale
    bgX = frame.x * scale
    bgY = frame.y * scale
  }

  let clampedLeft: number | undefined
  if (railWidth > 0) {
    const measured = previewWidth && previewWidth > 0
      ? previewWidth
      : frameWidth
        ? frameWidth + FRAME_BORDER_PX
        : FALLBACK_PILL_WIDTH_PX
    const effectiveWidth = Math.min(railWidth, measured)
    const half = effectiveWidth / 2
    clampedLeft = Math.max(half, Math.min(railWidth - half, ratio * railWidth))
  }

  return { clampedLeft, frameWidth, frameHeight, sheetWidth, bgX, bgY }
}
