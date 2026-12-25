import type { Cache } from '@urql/exchange-graphcache'

import { cacheExchange } from '@urql/exchange-graphcache'
import { Client, fetchExchange } from 'urql'

import { usesOwnPlaylists } from './engine/signed-in'
import { groupStore } from './groups/store'
import { noteWatchLaterEdit } from './player/watch-later'
import { handleRequest } from './worker'

// a root field is cached once per argument set, so `inspectFields` is the only way to reach every cursor page
const invalidateQueryField = (cache: Cache, fieldName: string, matches: (args: Record<string, unknown>) => boolean) => {
  for (const field of cache.inspectFields('Query')) {
    if (field.fieldName === fieldName && matches(field.arguments ?? {})) {
      cache.invalidate('Query', field.fieldName, field.arguments)
    }
  }
}

const invalidatePlaylistPages = (cache: Cache, playlistId: string) => {
  noteWatchLaterEdit(playlistId)
  invalidateQueryField(cache, 'playlist', (args) => args.id === playlistId)
}

// FTube's own are listed anew after each change. An invalidation would empty the answer that is on its way by then
const invalidatePlaylistList = (cache: Cache) => {
  if (!usesOwnPlaylists()) invalidateQueryField(cache, 'playlists', () => true)
}

/** The app's cache, made anew for each client so a test harness renders through the same keys on a store of its own. */
export const createCache = () => cacheExchange({
  // with no schema and no possibleTypes, graphcache guesses which member of a union a fragment reads from its cached fields
  possibleTypes: {
    SearchResult: ['Video', 'Channel', 'Playlist', 'SearchCard', 'SearchShelf'],
  },
  keys: {
    Video: (data) => (data.id as string | undefined) ?? null,
    Channel: (data) => (data.id as string | undefined) ?? null,
    Comment: (data) => (data.id as string | undefined) ?? null,
    Playlist: (data) => (data.id as string | undefined) ?? null,
    // keyed by the video id it describes: a rateVideo result has to land on the same entity the watch query populated
    WatchMeta: (data) => (data.id as string | undefined) ?? null,
    // response wrappers, not entities: returning null embeds them, and without these graphcache refuses to cache the containing query
    VideoPage: () => null,
    HomeFeed: () => null,
    HomeNewsShelf: () => null,
    FeedChip: () => null,
    // NOT keyed on its id: `title` is absent for most entries, so a title-less slide would overwrite the title another page supplied
    Short: () => null,
    ShortsPage: () => null,
    ShortOverlay: () => null,
    ShortPill: () => null,
    SectionedVideoPage: () => null,
    HistoryActivityLink: () => null,
    VideoSection: () => null,
    ChannelPage: () => null,
    SubscriptionDirectory: () => null,
    ChannelHome: () => null,
    ChannelShelf: () => null,
    StoreShelf: () => null,
    Product: () => null,
    Game: () => null,
    ChannelAbout: () => null,
    ChannelLink: () => null,
    SearchPage: () => null,
    SearchCorrection: () => null,
    SearchNotice: () => null,
    SearchHelp: () => null,
    SearchHelpLink: () => null,
    HashtagPage: () => null,
    SearchCard: () => null,
    SearchShelf: () => null,
    SearchSuggestion: () => null,
    SearchTopic: () => null,
    // one video stands on a card twice, with its channel's name under the large still and without it in the list
    TopicVideo: () => null,
    CommentPage: () => null,
    MemberBadge: () => null,
    PostPage: () => null,
    PostPoll: () => null,
    PostPollChoice: () => null,
    CommunityPage: () => null,
    // deliberately NOT an entity: one playlist can hold the same video twice under different setVideoIds
    PlaylistItem: () => null,
    PlaylistPage: () => null,
    PlaylistListPage: () => null,
    NotificationPage: () => null,
    // a wrapper DESPITE carrying a real playlist id: keyed on it, every video in one playlist would share one `currentIndex`
    WatchPlaylist: () => null,
    Chapter: () => null,
    HeatMarker: () => null,
    LiveChatPage: () => null,
    LiveChatPinnedMessage: () => null,
    LiveChatEmoji: () => null,
    LiveChatRun: () => null,
    LiveChatBadge: () => null,
    LiveChatInputState: () => null,
    LiveChatLeaderboardEntryPoint: () => null,
    LiveChatLeaderboard: () => null,
    LiveChatLeaderboardItem: () => null,
    LiveChatPoll: () => null,
    LiveChatPollChoice: () => null,
    LiveChatTickerItem: () => null,
    TextRun: () => null,
    BylinePart: () => null,
    TranscriptPanel: () => null,
    Transcript: () => null,
    TranscriptSection: () => null,
    TranscriptLine: () => null,
    VideoSummary: () => null,
    HowThisWasMade: () => null,
    MusicSection: () => null,
    Song: () => null,
    ChannelCard: () => null,
    InfoCard: () => null,
    DescriptionShelf: () => null,
    DetailRow: () => null,
    CardTeaser: () => null,
    HypeInfoPanel: () => null,
    WatchHype: () => null,
    HypeStat: () => null,
    HypeInfoSection: () => null,
    HypeInfo: () => null,
    HypeLeaderboardEntry: () => null,
    HypeShelf: () => null,
    HypeLeaderboard: () => null,
    HypeAwardResult: () => null,
    Author: () => null,
    Account: () => null,
    Session: () => null,
    AccountSettingsPage: () => null,
    AccountSettingSection: () => null,
    AccountSettingItem: () => null,
    AccountSettingDropdownOption: () => null,
  },
  // a rating shows at the press, as on youtube.com, and goes back if YouTube refuses it
  optimistic: {
    rateVideo: ({ id, status }) => ({ __typename: 'WatchMeta', id: id as string, likeStatus: status as string }),
  },
  updates: {
    Channel: {
      // whatever answer it came with: an imported channel has no picture until YouTube shows it one
      avatar: ({ id, avatar }) => {
        if (typeof id === 'string' && typeof avatar === 'string') groupStore.seePicture(id, avatar)
      },
    },
    Mutation: {
      // every cursor page of that playlist is invalidated, because a removal shifts rows across page boundaries
      addToPlaylist: (_result, args, cache) => invalidatePlaylistPages(cache, args.playlistId as string),
      removeFromPlaylist: (_result, args, cache) => invalidatePlaylistPages(cache, args.playlistId as string),
      movePlaylistItem: (_result, args, cache) => invalidatePlaylistPages(cache, args.playlistId as string),
      createPlaylist: (_result, _args, cache) => invalidatePlaylistList(cache),
      deletePlaylist: (_result, args, cache) => {
        cache.invalidate({ __typename: 'Playlist', id: args.id as string })
        invalidatePlaylistList(cache)
      },
      removeFromHistory: (_result, _args, cache) => invalidateQueryField(cache, 'history', () => true),
      clearHistory: (_result, _args, cache) => invalidateQueryField(cache, 'history', () => true),
      setHistoryPaused: (_result, _args, cache) => invalidateQueryField(cache, 'history', (args) => args.cursor == null),
      hypeVideo: (_result, args, cache) => {
        invalidateQueryField(cache, 'hypeInfo', () => true)
        invalidateQueryField(cache, 'hypeLeaderboard', () => true)
        invalidateQueryField(cache, 'watch', (fieldArgs) => fieldArgs.id === args.videoId)
      },
      dismissNotifications: (_result, _args, cache) => {
        invalidateQueryField(cache, 'notifications', () => true)
        invalidateQueryField(cache, 'unseenNotificationCount', () => true)
      },
      setAccountSetting: (_result, _args, cache) => {
        invalidateQueryField(cache, 'accountSettings', () => true)
      },
    },
  },
})

export const client = new Client({
  url: 'http://yt-client.local/graphql',
  exchanges: [createCache(), fetchExchange],
  fetch: (input, init) => handleRequest(input, init),
})
