import type { ChannelTab } from '../generated/graphql'

import { safeDecode } from '../components/format'

/** The last word of youtube.com's address for each channel tab: a tab opens at `/@handle/<word>`. */
export const CHANNEL_TAB_PATHS: Record<ChannelTab, string> = {
  HOME: 'featured',
  VIDEOS: 'videos',
  SHORTS: 'shorts',
  LIVE: 'streams',
  RELEASES: 'releases',
  PODCASTS: 'podcasts',
  COURSES: 'courses',
  SHOWS: 'shows',
  PLAYLISTS: 'playlists',
  COMMUNITY: 'posts',
  STORE: 'store',
  CHANNELS: 'channels',
  ABOUT: 'about',
  SEARCH: 'search',
}

const TABS = Object.keys(CHANNEL_TAB_PATHS) as ChannelTab[]

/** The tab an address word names, in any case. `community` is youtube.com's earlier word for Posts. */
export const channelTabFor = (word: string): ChannelTab | undefined => {
  const lower = word.toLowerCase()
  return lower === 'community' ? 'COMMUNITY' : TABS.find(tab => CHANNEL_TAB_PATHS[tab] === lower)
}

/**
 * What a channel's address opens: a tab (`community` and `live` have pages of their own, and none is the channel itself),
 * or the address to move on to. Undefined when `word` names nothing. `?tab=<TAB>` is how this client addressed a tab
 * before it took youtube.com's addresses.
 */
export const channelPlace = ({ base, word, search, hash, hideShorts }: {
  base: string
  word?: string
  search: string
  hash: string
  hideShorts: boolean
}): { tab?: ChannelTab | 'community' | 'live' } | { redirect: string } | undefined => {
  const query = new URLSearchParams(search)
  const legacy = query.get('tab')
  query.delete('tab')
  const moved = (tab?: ChannelTab) => ({
    redirect: `${base}${tab && !(hideShorts && tab === 'SHORTS') ? `/${CHANNEL_TAB_PATHS[tab]}` : ''}${query.size > 0 ? `?${query}` : ''}${hash}`,
  })
  if (legacy !== null) return moved(TABS.find(tab => tab === legacy))
  if (word === undefined) return {}
  const decoded = safeDecode(word)
  const lower = decoded.toLowerCase()
  if (lower === 'community' || lower === 'live') return { tab: lower }
  // youtube.com's tab of a channel's games, which has no page here
  if (lower === 'playables') return moved('HOME')
  const tab = channelTabFor(decoded)
  if (!tab) return undefined
  return word !== CHANNEL_TAB_PATHS[tab] || (hideShorts && tab === 'SHORTS') ? moved(tab) : { tab }
}

/** Bring a deep-linked tab into the horizontal strip without changing the page's vertical scroll. */
export const revealChannelTab = (link: HTMLAnchorElement | null) => {
  const strip = link?.parentElement
  if (!link || !strip || strip.scrollWidth <= strip.clientWidth) return
  const tab = link.getBoundingClientRect()
  const bounds = strip.getBoundingClientRect()
  if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right
  else if (tab.left < bounds.left) strip.scrollLeft -= bounds.left - tab.left
}

/** Move focus between the real section links. Enter and modified clicks keep native link behavior. */
export const focusChannelTab = (event: KeyboardEvent) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const link = event.currentTarget as HTMLAnchorElement
  const links = [...(link.parentElement?.querySelectorAll<HTMLAnchorElement>('a.tab') ?? [])]
  const index = links.indexOf(link)
  if (index < 0) return
  let next
  if (event.key === 'Home') next = links[0]
  else if (event.key === 'End') next = links.at(-1)
  else if (event.key === 'ArrowRight') next = links[(index + 1) % links.length]
  else if (event.key === 'ArrowLeft') next = links.at(index - 1)
  if (!next) return
  event.preventDefault()
  next.focus()
}
