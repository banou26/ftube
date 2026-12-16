import type { ChannelLink } from '../generated/graphql'

import { outboundUrl } from '../sources/youtube/normalize'

/** The banner count and About list share the same unique, public HTTP(S) destinations in creator order. */
export const channelLinks = (links: readonly ChannelLink[] = []) => {
  const seen = new Set<string>()
  return links.flatMap(link => {
    const url = outboundUrl(link.url)
    if (!url || seen.has(url)) return []
    const parsed = new URL(url)
    if (parsed.username || parsed.password) return []
    seen.add(url)
    const host = parsed.hostname.replace(/^www\./, '')
    return [{ ...link, url, host, title: link.title.trim() || host }]
  })
}
