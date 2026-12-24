/** Sorts guide subscriptions stably with live channels first, then new-content channels, then the rest. */
export const sortGuideSubscriptions = <T extends { isLive?: boolean | null, hasNewContent?: boolean | null }>(
  channels: readonly T[],
): T[] => {
  const live: T[] = []
  const fresh: T[] = []
  const rest: T[] = []
  for (const channel of channels) {
    if (channel.isLive) live.push(channel)
    else if (channel.hasNewContent) fresh.push(channel)
    else rest.push(channel)
  }
  return [...live, ...fresh, ...rest]
}
