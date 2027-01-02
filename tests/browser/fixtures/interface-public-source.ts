import type { SourceVideo } from '../../../src/sources/types'
import type { createPublicSource as makeSource } from '../../../src/interfaces/public-source'

const channel = { id: 'UC1234567890123456789012', name: 'Sample creator', isSubscribed: true }
const video = (title: string, id = 'xVa3FD9c938'): SourceVideo => ({
  title, id, channel, durationSeconds: 180, progressPercent: 94, badges: [],
})

/** Only the input data is synthetic. FTube owns filtering, references, consent and navigation. */
export const createPublicSource: typeof makeSource = signal => {
  const record = (method: string) => {
    signal.throwIfAborted()
    const state = document.documentElement.dataset
    state.browseReads = [state.browseReads, method].filter(Boolean).join(',')
  }
  return {
    async hashtag(tag) {
      record('explore')
      return { tag, title: 'Technology', tab: 'ALL', availableTabs: ['ALL'], items: [video('Public discovery')] }
    },
    async search(query, _sort, cursor) {
      record('search')
      if (query === 'pending') await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      if (cursor && document.body.hasAttribute('data-hold-page')) {
        document.body.removeAttribute('data-hold-page')
        await new Promise<void>(resolve => window.addEventListener('release-page', () => resolve(), { once: true, signal }))
      }
      const first = video(cursor ? 'Second result' : query + ' in public search')
      const rows = !cursor && query === 'Maps & trails? #2'
        ? Array.from({ length: 14 }, (_, i) => ({ ...video('Route ' + i, 'route' + String(i).padStart(6, '0')), kind: 'video' as const }))
        : []
      return {
        results: [
          { ...first, kind: 'video' },
          ...rows,
          { ...video('Hidden clip', 'hiddenclip1'), kind: 'video', isShort: true },
        ],
        cursor: cursor ? undefined : 'internal',
        refinements: [],
      }
    },
    async channel() {
      record('channel')
      return {
        channel, videos: { items: [video('From the channel')], playlists: [] }, tab: 'VIDEOS',
        availableTabs: ['VIDEOS'], sortOptions: [], sortMenu: false, filterOptions: [],
      }
    },
    async watch(id) {
      record('video')
      return {
        id, channel, description: 'A public description', descriptionRuns: [], hashtags: [],
        related: [], relatedChips: [], chapters: [], heatmap: [], cardTeasers: [],
      }
    },
    async comments(videoId, _sort, cursor) {
      record('comments')
      return {
        items: [{
          id: 'comment', author: channel, text: 'A public comment', isLiked: true, actionsToken: 'internal',
          runs: [{ text: 'A public comment ' }, { text: cursor ? '0:00' : '1:04', videoId, startSeconds: cursor ? 0 : 64 }],
        }],
        cursor: cursor ? undefined : 'raw-next-page',
      }
    },
  }
}
