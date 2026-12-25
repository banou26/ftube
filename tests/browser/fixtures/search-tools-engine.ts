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
    if (query === 'length') return {
      results: [
        ...(cursor ? [1_200, 1_201] : [59, 60, 239, 240]).map(seconds => ({
          ...video(`v-${seconds}`, `Length ${seconds}`, undefined, seconds), kind: 'video',
        })),
        { ...video('live', 'Live length', undefined, 59), kind: 'video', isLive: true },
        { ...video('unknown', 'Unknown length'), kind: 'video', durationSeconds: undefined },
        { kind: 'shelf', title: 'Shorts', videos: [], shorts: [{ ...video('short', 'A Short'), durationSeconds: undefined, isShort: true }] },
      ],
      refinements: [], unwatchedChip: true, cursor: cursor ? undefined : 'second',
    }
    if (query === 'sparse') {
      const n = Number(cursor ?? 1)
      return {
        results: [{ ...video(`v-${n}`, `Page ${n}`, undefined, n === 6 ? 59 : 90), kind: 'video' }],
        refinements: [], unwatchedChip: false, cursor: n === 6 ? undefined : String(n + 1),
      }
    }
    if (query.startsWith('mall')) return {
      results: [{ ...video('mall', 'Historic footage'), kind: 'video', publishedText: '20 years ago' }],
      refinements: [], unwatchedChip: false,
      correction: {
        kind: 'DID_YOU_MEAN', label: 'Did you mean?', correctedQuery: query.replace('mall', 'malls'),
      },
    }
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
