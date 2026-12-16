import type { SourceNotification, SourceNotificationLevel } from '../../../src/sources/types'

export type BellRecording = {
  viewer: 'a' | 'b'
  failLevel: boolean
  failSave: boolean
  failDismiss: boolean
  levels: string[]
  subscriptions: boolean[]
  reads: string[]
  dismissals: string[][]
  adds: string[][]
  listReads: number
}

const creator = 'UC' + 'a'.repeat(22)
const other = 'UC' + 'b'.repeat(22)
const items: SourceNotification[] = [
  { id: 'upload', message: 'Upload with unrelated text fakeVideo99', videoId: 'clipAbCdE01', channelId: creator, contentType: 'VIDEO' },
  { id: 'saved', message: 'Existing reminder', videoId: 'savedXYZa02', channelId: creator, contentType: 'VIDEO' },
  { id: 'live', message: 'Live event', videoId: 'live0000003', channelId: creator, contentType: 'LIVESTREAM' },
  { id: 'post', message: 'Community post', channelId: creator, contentType: 'POST' },
  { id: 'reply', message: 'Reply on a video', videoId: 'comment0000', channelId: creator, contentType: 'OTHER' },
  { id: 'unknown', message: 'Unknown event', channelId: creator },
  { id: 'missing', message: 'Missing creator', contentType: 'VIDEO' },
  { id: 'other', message: 'Different creator', channelId: other, contentType: 'VIDEO', videoId: 'not-a-valid-id' },
]

/** A fully local, signed-in stand-in. Only the exact requested IDs are recorded and no operation leaves the page. */
export const startLocalEngine = async () => {
  const state: BellRecording = {
    viewer: 'a', failLevel: false, failSave: false, failDismiss: false, levels: [], subscriptions: [],
    reads: [], dismissals: [], adds: [], listReads: 0,
  }
  Reflect.set(window, '__bellRecording', state)
  let level: SourceNotificationLevel | undefined = location.search.includes('missing_level') ? undefined : 'ALL'
  const dismissed = new Set<string>()
  const entries = ['savedXYZa02']
  return {
    signedIn: true, close() {},
    api: {
      session: async () => ({ signedIn: true, name: 'Sample account', handle: `@viewer-${state.viewer}`, accounts: [] }),
      subscribedChannels: async () => [],
      playlists: async () => ({ items: [] }),
      unseenNotificationCount: async () => items.filter(item => !dismissed.has(item.id)).length,
      notifications: async () => ({
        items: state.viewer === 'a' ? items.filter(item => !dismissed.has(item.id)) : [{ id: 'new-viewer', message: 'Other inbox' }],
      }),
      channel: async () => ({
        channel: { id: creator, name: 'Demo channel', isSubscribed: true, notificationLevel: level },
        videos: { items: [], playlists: [] }, availableTabs: ['VIDEOS'], tab: 'VIDEOS', sortOptions: [], filterOptions: [], sortMenu: false,
      }),
      setNotificationLevel: async (id: string, value: SourceNotificationLevel) => {
        state.levels.push(value)
        if (id !== creator || state.failLevel) throw new Error('Refused')
        level = value
        return { id, notificationLevel: level }
      },
      setSubscribed: async (id: string, subscribed: boolean) => {
        state.subscriptions.push(subscribed)
        return { id, isSubscribed: subscribed }
      },
      markNotificationRead: async (id: string) => {
        state.reads.push(id)
        return id
      },
      dismissNotifications: async (ids: string[]) => {
        state.dismissals.push(ids)
        if (state.failDismiss) throw new Error('Refused')
        for (const id of ids) dismissed.add(id)
        return ids
      },
      playlist: async (id: string) => {
        if (id !== 'WL') throw new Error('Unexpected playlist')
        state.listReads++
        return {
          playlist: { id, title: 'Watch later', isEditable: true, canReorder: true, videoCountText: `${entries.length} videos` },
          items: entries.map((videoId, index) => ({ setVideoId: `row-${index}`, index: index + 1, video: { id: videoId, title: 'Sample', badges: [] } })),
        }
      },
      addToPlaylist: async (id: string, videoIds: string[]) => {
        if (id !== 'WL' || state.failSave) throw new Error('Refused')
        state.adds.push(videoIds)
        entries.push(...videoIds)
        return { id, addedSetVideoId: `row-${entries.length - 1}` }
      },
    },
  }
}
