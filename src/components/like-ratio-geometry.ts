/** Refined stroke width matching the pill divider, icon weight, and ambient glass border. */
export const LIKE_RATIO_STROKE_WIDTH = 2

/** Vertical mask gradient stops fading both side midpoints (`0%`) smoothly to full opacity near the bottom (`76%-100%`). */
export const LIKE_RATIO_FADE_STOPS = [
  { offset: '0%', opacity: 0 },
  { offset: '12%', opacity: 0.16 },
  { offset: '26%', opacity: 0.5 },
  { offset: '44%', opacity: 0.84 },
  { offset: '62%', opacity: 0.97 },
  { offset: '76%', opacity: 1 },
  { offset: '100%', opacity: 1 },
] as const

/** Forward (left-to-right) and mirrored reverse (right-to-left) SVG path strings along the lower half of a pill. */
export type LikeRatioPaths = {
  forward: string
  reverse: string
}

/** Stroke dash configuration for the like and dislike segments using `pathLength={100}`. */
export type LikeRatioSegments = {
  likeVisible: boolean
  dislikeVisible: boolean
  likeDash: string | undefined
  dislikeDash: string | undefined
}

const fmt = (value: number): string => String(Number(value.toFixed(2)))

/**
 * Builds SVG paths tracing the inner bottom-half outline of a pill from left vertical center
 * around the bottom edge to right vertical center (and the mirrored reverse path).
 */
export const buildLikeRatioPaths = (
  { width, height, strokeWidth }: { width: number, height: number, strokeWidth: number },
): LikeRatioPaths | undefined => {
  if (
    !Number.isFinite(width)
    || !Number.isFinite(height)
    || !Number.isFinite(strokeWidth)
    || strokeWidth <= 0
    || width <= strokeWidth
    || height <= strokeWidth
  ) {
    return undefined
  }
  const inset = strokeWidth / 2
  const midY = height / 2
  const radius = Math.max(0, Math.min(height / 2, width / 2) - inset)
  const leftX = inset
  const rightX = width - inset
  const bottomY = midY + radius
  const arcLeftEndX = leftX + radius
  const arcRightStartX = rightX - radius
  const r = fmt(radius)
  const yMid = fmt(midY)
  const yBot = fmt(bottomY)
  const xL = fmt(leftX)
  const xR = fmt(rightX)

  if (arcRightStartX > arcLeftEndX + 0.01) {
    const xAL = fmt(arcLeftEndX)
    const xAR = fmt(arcRightStartX)
    return {
      forward: `M ${xL} ${yMid} A ${r} ${r} 0 0 0 ${xAL} ${yBot} L ${xAR} ${yBot} A ${r} ${r} 0 0 0 ${xR} ${yMid}`,
      reverse: `M ${xR} ${yMid} A ${r} ${r} 0 0 1 ${xAR} ${yBot} L ${xAL} ${yBot} A ${r} ${r} 0 0 1 ${xL} ${yMid}`,
    }
  }
  const xMid = fmt(width / 2)
  return {
    forward: `M ${xL} ${yMid} A ${r} ${r} 0 0 0 ${xMid} ${yBot} A ${r} ${r} 0 0 0 ${xR} ${yMid}`,
    reverse: `M ${xR} ${yMid} A ${r} ${r} 0 0 1 ${xMid} ${yBot} A ${r} ${r} 0 0 1 ${xL} ${yMid}`,
  }
}

/**
 * Resolves visibility and `strokeDasharray` values for the like (forward) and dislike (reverse)
 * SVG paths against a normalized `pathLength={100}`.
 */
export const likeRatioSegments = (likePercent: number): LikeRatioSegments => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(likePercent) ? likePercent : 0))
  const likeLen = Number(clamped.toFixed(2))
  if (likeLen >= 100) {
    return { likeVisible: true, dislikeVisible: false, likeDash: undefined, dislikeDash: undefined }
  }
  if (likeLen <= 0) {
    return { likeVisible: false, dislikeVisible: true, likeDash: undefined, dislikeDash: undefined }
  }
  const dislikeLen = Number((100 - likeLen).toFixed(2))
  return {
    likeVisible: true,
    dislikeVisible: true,
    likeDash: `${likeLen} 100`,
    dislikeDash: `${dislikeLen} 100`,
  }
}
