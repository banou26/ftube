import type { SourceChannelPage, SourcePlaylist, SourceSearchFilters, SourceSearchHelp, SourceSearchPage, SourceVideo } from '../../../src/sources/types'

const video = (id: string, title: string): SourceVideo & { kind: 'video' } => ({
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
    ? { help: HELP, results: [video('talk0000001', 'How to talk about it')] }
    : {
        help: {
          ...HELP,
          body: 'If you or someone you know is having a hard time, talk to somebody today.',
          notice: 'The following results may be about suicide or self-harm.',
          showLabel: 'Show anyway',
        },
      },
  mix: () => ({ results: [{ kind: 'playlist', ...MIX }] }),
  film: () => ({
    results: [{
      kind: 'video',
      id: 'film0000001',
      title: 'A film',
      durationSeconds: 10_143,
      byline: [{ text: 'YouTube Movies & TV', isVerified: true }],
      publishedText: 'Science fiction • 2014',
      badges: ['Buy or rent', 'PG-13'],
      thumbnail: 'https://i.ytimg.com/vi_webp/film0000001/movieposter_en.webp',
      verticalPoster: true,
    }],
  }),
  shorts: () => ({
    // a row says how long the Short is, which youtube.com leaves out for the mark
    results: [{ ...video('shortrow001', 'A Short as a row'), isShort: true, durationSeconds: 50 }, {
      kind: 'shelf',
      title: 'Shorts',
      videos: [],
      shorts: [
        { id: 'short000001', title: 'Two days old', viewCount: '36K views', publishedText: '2d ago', badges: ['New'], isShort: true },
        { id: 'short000002', title: 'A year old', viewCount: '38M views', publishedText: '1y ago', badges: [], isShort: true },
      ],
    }],
  }),
  chapter: () => {
    const matchingChapter = { title: 'The second part', startSeconds: 34 }
    return {
      results: [{
        ...video('talk0000002', 'A long talk'),
        chapters: [{ title: 'Intro', startSeconds: 0 }, matchingChapter, { title: 'The end', startSeconds: 100 }],
        chaptersTitle: 'Matching chapter',
        matchingChapter,
      }],
    }
  },
  people: () => ({
    results: [{
      kind: 'shelf',
      title: 'Latest from Studio',
      collapsedCount: 2,
      videos: [1, 2, 3, 4, 5].map(n => video(`studio0000${n}`, `Episode ${n}`)),
      shorts: [],
    }],
    topic: {
      title: 'Studio',
      subtitle: '@studio',
      channelId: 'UC-demo',
      avatar: '/favicon.svg',
      isChannel: true,
      isVerified: true,
      hero: { id: 'newest00001', title: 'The newest', subtitle: 'Studio • 517K • 1d ago' },
      videos: [
        { id: 'newest00001', title: 'The newest', subtitle: '517K • 1d ago', channel: { id: 'UC-demo', name: 'Studio' } },
        { id: 'together001', title: 'Made together', subtitle: '1.7M • 2mo ago', byline: 'Studio and 2 more' },
      ],
    },
  }),
  album: () => ({
    results: [video('albumvideo1', 'The whole album')],
    topic: {
      title: 'Sample Album',
      subtitle: 'Album • Sample Artist',
      playlistId: 'OLAKalbum',
      cover: 'https://i9.ytimg.com/s_p/OLAKalbum/sddefault.jpg',
      playLabel: 'Play album',
      videos: [
        { id: 'song0000001', title: 'First song', subtitle: 'Sample Artist', durationSeconds: 276 },
        { id: 'song0000002', title: 'Second song', subtitle: 'Sample Artist', durationSeconds: 324 },
      ],
    },
  }),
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
      results: [], refinements: [], ...answers[query]?.(filters),
    }),
    channel,
    openPlayback: async (...asked: unknown[]) => {
      document.documentElement.dataset.opened = JSON.stringify(asked)
      throw new Error('no playback here')
    },
    searchSuggestions: async () => [],
    subscribedChannels: async () => [],
  },
})
