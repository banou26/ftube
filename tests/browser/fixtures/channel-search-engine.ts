import type { SourceChannelTab } from '../../../src/sources/types'

const owner = { id: 'UC-artist', name: 'Workshop', handle: '@workshop' }
const unrelated = { id: 'UC-other', name: 'Workshop', handle: '@elsewhere' }
const video = (id: string, title: string, channel = owner) => ({
  id, title, channel, durationSeconds: 120, badges: [], publishedText: '2 months ago',
})

/** Every channel feed has a distinct cursor and the same channel display name on one unrelated result. */
export const startLocalEngine = async () => {
  const calls: string[] = []
  const note = (value: string) => {
    calls.push(value)
    document.documentElement.dataset.channelSearch = JSON.stringify(calls)
  }
  return {
    signedIn: false, close() {},
    api: {
      session: async () => ({ signedIn: false, accounts: [] }),
      subscribedChannels: async () => [],
      channel: async (id: string, tab?: SourceChannelTab, _sort?: string, query?: string, cursor?: string) => {
        const fallback = id === '@local'
        const availableTabs = ['HOME', 'VIDEOS', 'SHORTS', 'LIVE', 'COURSES', 'RELEASES', 'PODCASTS', 'COMMUNITY', 'PLAYLISTS']
        if (!fallback) availableTabs.push('SEARCH')
        const actual = tab && availableTabs.includes(tab) ? tab : 'VIDEOS'
        note(`${id} ${tab ?? 'landing'} ${query ?? ''} ${cursor ?? ''}`)
        if (query === 'slow') await new Promise(resolve => setTimeout(resolve, 400))
        const page = {
          channel: fallback ? { ...owner, handle: '@local' } : owner,
          availableTabs, tab: actual, sortOptions: [], filterOptions: [], sortMenu: false,
        }
        if (actual === 'PLAYLISTS') return { ...page, videos: {
          items: [], playlists: cursor ? [{ id: 'PL-two', title: 'Redesign essentials', channel: owner }] : [
            { id: 'PL-one', title: 'A redesign collection', channel: owner },
            { id: 'PL-other', title: 'Redesign from a different channel', channel: unrelated },
          ], cursor: cursor ? undefined : 'more-lists',
        } }
        if (actual === 'SEARCH') return { ...page, videos: {
          items: cursor ? [video('older', 'Redesign a second room')] : [
            video('first-' + query, `${query} the studio`),
            video('foreign', 'Redesign elsewhere', unrelated),
            { ...video('portrait', 'Redesign a short'), isShort: true },
          ],
          playlists: [{ id: 'PL-one', title: 'A redesign collection', channel: owner }],
          cursor: cursor ? undefined : 'more-search',
        } }
        return { ...page, videos: { items: [video('local', 'Redesign from videos'), video('unmatched', 'Birthday')], playlists: [] } }
      },
      communityPosts: async (channelId: string, cursor?: string) => {
        note(`posts ${channelId} ${cursor ?? ''}`)
        const post = (id: string, text: string, author = owner) => ({
          id, text, runs: [{ text }], author, publishedText: '1 day ago',
        })
        return {
          items: cursor ? [post('second', 'Another redesign note')] : [
            post('first', 'Redesign'), post('other', 'Redesign from another studio', unrelated),
          ],
          cursor: cursor ? undefined : 'more-posts',
        }
      },
    },
  }
}
