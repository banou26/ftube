import type { SourceHomeFeed, SourceHomePage } from '../types'

export const HOME_SEEN_KEY = 'yt-client:home-seen'
export const HOME_SEEN_LIMIT = 96
export const MAX_REFRESH_CONTINUATIONS = 3

export type HomeSeenStore = {
  read(): string[]
  write(ids: readonly string[]): void
}

type StoredHomeSeen = {
  scope: string
  ids: string[]
}

const defaultSessionStorage = (): Pick<Storage, 'getItem' | 'setItem'> | undefined => {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : undefined
  } catch {
    return undefined
  }
}

/** Stores recently shown unfiltered Home video IDs per session scope, resetting on account changes. */
export const createSessionHomeSeenStore = (
  scope: () => string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = defaultSessionStorage(),
): HomeSeenStore => ({
  read: () => {
    if (!storage) return []
    const currentScope = scope()
    try {
      const raw = storage.getItem(HOME_SEEN_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw) as Partial<StoredHomeSeen> | null
      if (!parsed || parsed.scope !== currentScope || !Array.isArray(parsed.ids)) return []
      return parsed.ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    } catch {
      return []
    }
  },
  write: (ids) => {
    if (!storage) return
    const currentScope = scope()
    const next: string[] = []
    const seen = new Set<string>()
    for (const id of ids) {
      if (!id || seen.has(id)) continue
      seen.add(id)
      next.push(id)
    }
    const trimmed = next.length > HOME_SEEN_LIMIT ? next.slice(next.length - HOME_SEEN_LIMIT) : next
    try {
      storage.setItem(HOME_SEEN_KEY, JSON.stringify({ scope: currentScope, ids: trimmed } satisfies StoredHomeSeen))
    } catch {
      // Storage quota or restricted privacy mode must not break Home loading.
    }
  },
})

export type ContinuableHomeFeed = {
  has_continuation: boolean
  getContinuation(): Promise<ContinuableHomeFeed>
}

export type FreshHomeSelection<Feed extends ContinuableHomeFeed> = {
  page: SourceHomeFeed
  finalFeed: Feed
  lastBatchIds: string[]
}

const dedupeById = <T extends { id: string }>(items: readonly T[]): T[] => {
  const out: T[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

const mergeNewsShelves = (
  pages: readonly SourceHomePage[],
): NonNullable<SourceHomePage['newsShelves']> => {
  const byTitle = new Map<string, { title: string, videos: NonNullable<SourceHomePage['newsShelves']>[number]['videos'], seen: Set<string> }>()
  for (const page of pages) {
    for (const shelf of page.newsShelves ?? []) {
      const key = shelf.title.trim().toLowerCase()
      if (!key) continue
      let entry = byTitle.get(key)
      if (!entry) {
        entry = { title: shelf.title, videos: [], seen: new Set<string>() }
        byTitle.set(key, entry)
      }
      for (const video of shelf.videos) {
        if (entry.seen.has(video.id)) continue
        entry.seen.add(video.id)
        entry.videos.push(video)
      }
    }
  }
  return [...byTitle.values()].map(({ title, videos }) => ({ title, videos }))
}

// If a source repeats the entire shelf, start further along its last order. No candidate disappears.
const freshFirst = <T extends { id: string }>(items: T[], seen: ReadonlyMap<string, number>): T[] => {
  const fresh = items.filter(item => !seen.has(item.id))
  if (fresh.length) return [...fresh, ...items.filter(item => seen.has(item.id))]
  const ordered = [...items].sort((a, b) => seen.get(a.id)! - seen.get(b.id)!)
  const step = Math.min(8, Math.floor(ordered.length / 2))
  return [...ordered.slice(step), ...ordered.slice(0, step)]
}

/**
 * Selects fresh videos for an unfiltered Home refresh without narrowing relay caching.
 * When page 1 mostly repeats videos already shown in this session, advances through up to
 * `maxContinuations` pages while keeping page 1 chips intact.
 */
export const selectFreshHomeFeed = async <Feed extends ContinuableHomeFeed>({
  initialFeed,
  initialPage,
  seenIds,
  lastBatchIds,
  maxContinuations = MAX_REFRESH_CONTINUATIONS,
  extractPage,
}: {
  initialFeed: Feed
  initialPage: SourceHomeFeed
  seenIds: readonly string[]
  lastBatchIds?: readonly string[]
  maxContinuations?: number
  extractPage: (feed: Feed) => SourceHomePage
}): Promise<FreshHomeSelection<Feed>> => {
  const seen = new Map(seenIds.map((id, index) => [id, index]))
  const first = () => {
    const page = seen.size ? {
      ...initialPage,
      items: freshFirst(initialPage.items, seen),
      shorts: freshFirst(initialPage.shorts, seen),
    } : initialPage
    return { page, finalFeed: initialFeed, lastBatchIds: page.items.map(item => item.id) }
  }
  const initialSeenCount = initialPage.items.filter(item => seen.has(item.id)).length
  if (initialSeenCount * 2 <= initialPage.items.length || !initialFeed.has_continuation || maxContinuations <= 0) return first()

  const collectedPages: SourceHomePage[] = [initialPage]
  const shelves = () => ({
    newsShelves: mergeNewsShelves(collectedPages),
    playlists: dedupeById(collectedPages.flatMap(entry => entry.playlists ?? [])),
    posts: dedupeById(collectedPages.flatMap(entry => entry.posts ?? [])),
    chips: initialPage.chips,
    cursor: initialPage.cursor,
  })
  let currentFeed = initialFeed
  let items: SourceHomePage['items'] = []
  try {
    for (let step = 0; step < maxContinuations && currentFeed.has_continuation; step++) {
      currentFeed = await currentFeed.getContinuation() as Feed
      collectedPages.push(extractPage(currentFeed))
      items = dedupeById(collectedPages.flatMap(page => page.items).filter(item => !seen.has(item.id)))
      if (items.length >= Math.min(initialPage.items.length, 24)) break
    }
  } catch {
    return { page: initialPage, finalFeed: initialFeed, lastBatchIds: initialPage.items.map(item => item.id) }
  }

  if (!items.length) {
    const previous = new Set(lastBatchIds?.length ? lastBatchIds : seenIds.slice(-initialPage.items.length))
    const all = dedupeById(collectedPages.flatMap(page => page.items))
    const other = all.filter(item => !previous.has(item.id))
    items = (other.length ? other : freshFirst(all, seen)).slice(0, initialPage.items.length)
  }
  const shorts = freshFirst(dedupeById(collectedPages.flatMap(page => page.shorts)), seen)
  return {
    page: { items, shorts, ...shelves() },
    finalFeed: currentFeed,
    lastBatchIds: items.map(item => item.id),
  }
}
