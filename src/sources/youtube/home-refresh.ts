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

const promoteUnseenFirst = <T extends { id: string }>(items: readonly T[], seenSet: Set<string>): T[] => {
  const unseen: T[] = []
  const seen: T[] = []
  for (const item of items) {
    if (seenSet.has(item.id)) seen.push(item)
    else unseen.push(item)
  }
  return [...unseen, ...seen]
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
  if (seenIds.length === 0 || initialPage.items.length === 0) {
    return {
      page: initialPage,
      finalFeed: initialFeed,
      lastBatchIds: initialPage.items.map(item => item.id),
    }
  }

  const seenSet = new Set(seenIds)
  const initialSeenCount = initialPage.items.filter(item => seenSet.has(item.id)).length
  if (initialSeenCount * 2 <= initialPage.items.length) {
    const promoted = promoteUnseenFirst(initialPage.items, seenSet)
    return {
      page: { ...initialPage, items: promoted },
      finalFeed: initialFeed,
      lastBatchIds: promoted.map(item => item.id),
    }
  }

  if (!initialFeed.has_continuation || maxContinuations <= 0) {
    return {
      page: initialPage,
      finalFeed: initialFeed,
      lastBatchIds: initialPage.items.map(item => item.id),
    }
  }

  const collectedPages: SourceHomePage[] = [initialPage]
  const collectedItems = [...initialPage.items]
  let currentFeed = initialFeed
  try {
    for (let step = 0; step < maxContinuations && currentFeed.has_continuation; step++) {
      currentFeed = await currentFeed.getContinuation() as Feed
      const nextPage = extractPage(currentFeed)
      collectedPages.push(nextPage)
      collectedItems.push(...nextPage.items)
      const unseenItems = dedupeById(collectedItems.filter(item => !seenSet.has(item.id)))
      if (unseenItems.length >= Math.min(initialPage.items.length, 24)) {
        const mergedPage: SourceHomeFeed = {
          items: unseenItems,
          shorts: dedupeById(collectedPages.flatMap(entry => entry.shorts).filter(short => !seenSet.has(short.id))),
          newsShelves: mergeNewsShelves(collectedPages),
          playlists: dedupeById(collectedPages.flatMap(entry => entry.playlists ?? [])),
          chips: initialPage.chips,
          cursor: initialPage.cursor,
        }
        if (mergedPage.shorts.length === 0) mergedPage.shorts = initialPage.shorts
        return {
          page: mergedPage,
          finalFeed: currentFeed,
          lastBatchIds: mergedPage.items.map(item => item.id),
        }
      }
    }
  } catch {
    return {
      page: initialPage,
      finalFeed: initialFeed,
      lastBatchIds: initialPage.items.map(item => item.id),
    }
  }

  const allUnseen = dedupeById(collectedItems.filter(item => !seenSet.has(item.id)))
  if (allUnseen.length > 0) {
    const mergedPage: SourceHomeFeed = {
      items: allUnseen,
      shorts: dedupeById(collectedPages.flatMap(entry => entry.shorts)),
      newsShelves: mergeNewsShelves(collectedPages),
      playlists: dedupeById(collectedPages.flatMap(entry => entry.playlists ?? [])),
      chips: initialPage.chips,
      cursor: initialPage.cursor,
    }
    return {
      page: mergedPage,
      finalFeed: currentFeed,
      lastBatchIds: mergedPage.items.map(item => item.id),
    }
  }

  // Every fetched continuation was already seen; exclude only the immediately previous batch and keep one page size so a subsequent reload also rotates.
  const previousBatch = new Set(lastBatchIds && lastBatchIds.length > 0 ? lastBatchIds : seenIds.slice(-initialPage.items.length))
  const uniqueAll = dedupeById(collectedItems)
  const rotated = uniqueAll.filter(item => !previousBatch.has(item.id))
  const finalItems = rotated.length > 0 ? rotated.slice(0, initialPage.items.length) : uniqueAll
  const mergedPage: SourceHomeFeed = {
    items: finalItems,
    shorts: dedupeById(collectedPages.flatMap(entry => entry.shorts)),
    newsShelves: mergeNewsShelves(collectedPages),
    playlists: dedupeById(collectedPages.flatMap(entry => entry.playlists ?? [])),
    chips: initialPage.chips,
    cursor: initialPage.cursor,
  }
  return {
    page: mergedPage,
    finalFeed: currentFeed,
    lastBatchIds: mergedPage.items.map(item => item.id),
  }
}
