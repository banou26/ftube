import type { SourceChannelPage, SourcePlaylist, SourceSearchFilters, SourceSearchHelp, SourceSearchPage, SourceSearchResult } from '../../../src/sources/types'

const video = (id: string, title: string): SourceSearchResult => ({
  kind: 'video', id, title, durationSeconds: 135, badges: [], channel: { id: 'UC-demo', name: 'Studio' },
})

const HELP: SourceSearchHelp = {
  title: 'You\'re not alone',
  links: [
    { kind: 'WEBSITE', label: 'National Helpline', url: 'https://helpline.example/' },
    { kind: 'CHAT', label: 'Chat', url: 'https://helpline.example/chat' },
    { kind: 'PHONE', label: 'Call 1 (866) 555-0100', url: 'tel:18665550100' },
  ],
  details: 'Free · Confidential · Hours: Available 24 hours',
}

const MIX: SourcePlaylist = {
  id: 'RDmixvideo01',
  title: 'Mix - Sample Song',
  videoCountText: 'Mix',
  mixVideoId: 'mixvideo001',
  mixNames: 'Sample Artist, Another Artist, and more',
}

const answers: Record<string, (filters?: SourceSearchFilters) => Partial<SourceSearchPage>> = {
  'hard time': filters => filters?.anyway
    ? { help: HELP, results: [video('talk0000001', 'How to talk about it')], unwatchedChip: true }
    : {
        help: {
          ...HELP,
          body: 'If you or someone you know is having a hard time, talk to somebody today.',
          notice: 'The following results may be about suicide or self-harm.',
          showLabel: 'Show anyway',
        },
      },
  mix: () => ({ results: [{ kind: 'playlist', ...MIX }] }),
}

const channel = async (): Promise<SourceChannelPage> => ({
  channel: { id: 'UC-demo', name: 'Studio' },
  videos: { items: [], playlists: [MIX] },
  tab: 'PLAYLISTS',
  availableTabs: ['PLAYLISTS'],
  sortOptions: [],
  sortMenu: false,
  filterOptions: [],
})

/** The real page, worker and cache read these answers, one for each query. */
export const startLocalEngine = async () => ({
  signedIn: false,
  close() {},
  api: {
    session: async () => ({ signedIn: false, accounts: [] }),
    search: async (query: string, filters?: SourceSearchFilters): Promise<SourceSearchPage> => ({
      results: [], refinements: [], unwatchedChip: false, ...answers[query]?.(filters),
    }),
    channel,
    searchSuggestions: async () => [],
    subscribedChannels: async () => [],
  },
})
