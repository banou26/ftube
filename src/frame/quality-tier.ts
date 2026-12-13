/** Extracts the canonical tier height from a YouTube quality label like `2160p60 HDR` or `1080p`. */
export const heightFromQualityLabel = (label?: string): number | undefined => {
  if (!label) return undefined
  const match = /^(\d+)p(?:$|\s|\d)/i.exec(label.trim())
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

/** Normalizes non-16:9 (ultrawide, 2:1, portrait) dimensions to their canonical 16:9 tier height. */
export const normalizeQualityHeight = (height: number | undefined, width?: number): number | undefined => {
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) return undefined
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return Math.round(height)
  if (height > width) return Math.round(width)
  return Math.round(Math.max(height, (width * 9) / 16))
}

/** Returns the canonical YouTube tier height (preferring `qualityLabel` over normalized dimensions). */
export const qualityTierHeight = (
  format: { height?: number, width?: number, qualityLabel?: string },
): number | undefined => heightFromQualityLabel(format.qualityLabel) ?? normalizeQualityHeight(format.height, format.width)
