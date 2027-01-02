import type { BrowseRead, BrowseResult, InterfaceHost } from './protocol'

import { searchQueryHref } from '../components/search-filters'
import { FTUBE_ORIGIN } from '../origins'
import { EXPLORE_CHANNELS } from '../routes/explore-shelves'

type Entry = { key: string, path: string, top: number, refs: Set<string> }

const remember = (entry: Entry, answer: BrowseResult) => {
  if (answer.kind === 'error') return
  if (answer.kind === 'videos' && answer.channel) entry.refs.add(answer.channel.ref)
  if (answer.kind !== 'video' && answer.next) entry.refs.add(answer.next)
  if (answer.kind === 'comments') return
  for (const item of answer.kind === 'video' ? [answer.video] : answer.items) {
    entry.refs.add(item.ref)
    if (item.channel) entry.refs.add(item.channel.ref)
  }
}

/** Only successful reads can supply destinations. Details keep their list's
 * address because opening a Watch URL on reload would start playback. */
const destination = (request: BrowseRead, answer: BrowseResult, previous?: Entry) => {
  if (answer.kind === 'video' && request.kind === 'video.v1') return previous?.path ?? '/feed/explore'
  if (answer.kind !== 'videos') return
  switch (request.kind) {
    case 'home.v1': return '/'
    case 'search.v1':
      // Never merge the viewer's saved search filters into a signed-out result.
      return searchQueryHref(request.query.trim(), request.sort === 'POPULARITY' ? { sort: 'POPULARITY' } : {})
    case 'channel.v1': {
      const base = FTUBE_ORIGIN + '/channel/'
      const url = answer.channel?.url
      const id = url?.startsWith(base) && url.slice(base.length)
      if (id && /^UC[\w-]{22}$/.test(id)) return '/channel/' + id + '/videos'
      return
    }
    case 'explore.v1':
      return request.topic === 'Technology' ? '/hashtag/technology' : '/channel/' + EXPLORE_CHANNELS[request.topic]
  }
}

export type DirectoryHistory = ReturnType<typeof createDirectoryHistory>

/** The frame keeps its rendered pages. FTube keeps their exact destinations and scroll offsets
 * for this grant only. The browser gets a random entry key, never the page data. */
export const createDirectoryHistory = (push: (path: string, key: string) => boolean, scrollTop: () => number) => {
  const routes = new Map<string, Entry>()
  const entries = new Map<string, Entry>()
  let page: Entry | undefined
  let remaining = 0
  let reset = 0

  return {
    get page() { return page },
    offer(request: BrowseRead, answer: BrowseResult): BrowseResult {
      if (request.kind === 'more.v1' || request.kind === 'comments.v1') {
        if (page && entries.has(page.key)) {
          if (request.kind === 'more.v1') page.refs.delete(request.page)
          remember(page, answer)
        }
        return answer
      }
      const path = destination(request, answer, page)
      if (!path || (answer.kind !== 'videos' && answer.kind !== 'video')) return answer
      if (routes.size >= 16) routes.delete(routes.keys().next().value!)
      const route = crypto.randomUUID()
      const next: Entry = { key: route, path, top: 0, refs: new Set() }
      remember(next, answer)
      routes.set(route, next)
      return { ...answer, route }
    },
    evict: (ref: string) => {
      for (const table of [routes, entries]) {
        for (const [key, entry] of table) if (entry.refs.has(ref)) table.delete(key)
      }
    },
    discard() { routes.clear() },
    navigate(route: string): ReturnType<InterfaceHost['navigate']> {
      const next = routes.get(route)
      if (!next) return 'stale'
      const now = performance.now()
      if (now >= reset) {
        reset = now + 10_000
        remaining = 12
      }
      if (!remaining) return 'busy'
      remaining--
      if (page) page.top = scrollTop()
      if (!push(next.path, route)) return 'denied'
      routes.clear()
      if (entries.size >= 24) entries.delete(entries.keys().next().value!)
      entries.set(route, next)
      page = next
      return 'ok'
    },
    restore(key: unknown, path: string, skipScroll: boolean) {
      const target = typeof key === 'string' ? entries.get(key) : undefined
      if (!target || target.path !== path) return false
      routes.clear()
      if (page && !skipScroll) page.top = scrollTop()
      page = target
      return true
    },
  }
}
