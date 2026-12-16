import type { SourceSearchFilters } from '../../../src/sources/types'

const video = (id: string, title: string, progressPercent?: number, durationSeconds = 135) => ({
  id, title, progressPercent, durationSeconds, badges: [],
  channel: { id: 'UC-demo', name: 'Studio' },
})

/** The real page, worker and cache read these deterministic results and continuations. */
export const startLocalEngine = async () => {
  const calls: { query: string, filters?: SourceSearchFilters, cursor?: string }[] = []
  const search = async (query: string, filters?: SourceSearchFilters, cursor?: string) => {
    calls.push({ query, filters, cursor })
    document.documentElement.dataset.searchCalls = JSON.stringify(calls)
    if (filters?.type === 'MOVIE') {
      await new Promise(resolve => document.addEventListener('release-movie', resolve, { once: true }))
    }
    const unrelated = { kind: 'shelf', title: 'People also watched', shorts: [], videos: [video('other', 'Unrelated recommendation')] }
    const related = { kind: 'shelf', title: 'Next topic', subtitle: 'People also search for', shorts: [], videos: [video('related', 'Related video')] }
    if (query === 'empty') return { results: [unrelated], refinements: [], unwatchedChip: false }
    const tag = filters?.type ?? 'ALL'
    return {
      results: cursor
        ? [{ ...video('last', 'Last match', 35), kind: 'video' }]
        : [
          { ...video(`match-${tag}`, `First match ${tag}`, 95), kind: 'video' },
          unrelated,
          related,
          { kind: 'channel', id: 'UC-other', name: 'Matching creator' },
          { kind: 'playlist', id: 'PL-demo', title: 'Matching playlist' },
        ],
      refinements: [],
      unwatchedChip: true,
      cursor: cursor ? undefined : 'page-two',
    }
  }
  return {
    signedIn: false,
    close() {},
    api: {
      session: async () => ({ signedIn: false, accounts: [] }),
      search,
      searchSuggestions: async () => [],
      subscribedChannels: async () => [],
    },
  }
}
