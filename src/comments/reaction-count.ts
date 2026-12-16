/** Preserve a provider's explicit zero and omit unavailable, negative or malformed reaction totals. */
export const reactionCount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
