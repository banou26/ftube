/** A synthetic grid with a full first page, an overlapping second page and a slow topic. */
export const startLocalEngine = async () => {
  const calls: string[] = []
  const signedIn = new URLSearchParams(location.search).has('personal')
  Object.assign(window, { shortsCalls: calls })
  const channel = { id: 'UCsample', name: 'Field notes' }
  const short = (tag: string, index: number) => ({
    id: tag.slice(0, 4).padEnd(4, 's') + String(index).padStart(7, '0'), title: `${tag} clip ${index}`,
    viewCount: index ? '12400' : undefined, publishedText: index ? '2 days ago' : undefined,
    channel: index ? channel : undefined, isShort: true, shortsSequence: 'sequence-' + tag, badges: [],
  })
  return {
    signedIn,
    close() {},
    api: {
      session: async () => ({ signedIn, name: 'Reader', handle: '@reader', accounts: [] }),
      subscribedChannels: async () => [],
      home: async (chip?: string) => {
        calls.push('home:' + (chip ?? 'all'))
        return {
          items: [], playlists: [], shorts: [short(chip ?? 'home', 1)],
          chips: [{ id: 'root', label: 'All', selected: true }, { id: 'new', label: 'New Creators', selected: false }],
        }
      },
      hashtag: async (tag: string, tab: string, cursor?: string) => {
        calls.push([tag, tab, cursor].join(':'))
        if (tag === 'music') await new Promise(resolve => document.addEventListener('show-music', resolve, { once: true }))
        const count = tag === 'shorts' ? cursor ? 4 : 60 : tag === 'travel' ? 0 : 6
        return {
          title: '#' + tag, tag, tab, availableTabs: ['ALL', 'SHORTS'],
          items: Array.from({ length: count }, (_, i) => short(tag, cursor ? 59 + i : i)),
          cursor: !cursor && tag === 'shorts' ? 'more' : undefined,
        }
      },
      shorts: async (seed?: string, _cursor?: string, sequence?: string) => {
        calls.push(`viewer:${seed ?? ''}:${sequence ?? ''}`)
        // A sequence may omit the title even when /next carries it for the active slide.
        if (seed === 'untitled001') return { items: [{ id: seed }] }
        return { items: seed ? [{ id: seed, title: 'Chosen clip' }] : [1, 2].map(index => ({ id: `random0000${index}`, title: 'Chosen clip' })) }
      },
      watch: async (id: string) => {
        calls.push('watch:' + id)
        if (id === 'untitled001') await new Promise(resolve => document.addEventListener('show-title', resolve, { once: true }))
        return { id, title: 'Chosen clip', commentCountText: '12', channel, descriptionRuns: [], chapters: [], heatmap: [], cardTeasers: [], hashtags: [] }
      },
      comments: async () => ({ items: [] }),
      prefetchPlayback: async (id: string) => { calls.push('prefetch:' + id) },
      openPlayback: async (id: string) => {
        calls.push('play:' + id)
        return new Promise(() => {})
      },
    },
  }
}
