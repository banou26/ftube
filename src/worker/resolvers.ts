import type { SearchFilters } from '../generated/graphql'
import type { Resolvers } from '../generated/resolvers'
import type { SourceSearchFilters, SourceSearchResult } from '../sources/types'

import { ownLanguage } from '../engine/accept-language'
import { noteVideo, shownVideos } from '../playlists/shown'
import { ownTitle } from './own-titles'

// A null reaching youtubei.js is a real filter value, not an absent one, so every field is converted rather than passed through
const searchFilters = (filters: SearchFilters | null | undefined): SourceSearchFilters | undefined => {
  if (!filters) return undefined
  return {
    uploadDate: filters.uploadDate ?? undefined,
    type: filters.type ?? undefined,
    duration: filters.duration ?? undefined,
    sortBy: filters.sortBy ?? undefined,
    features: filters.features ?? undefined,
    unwatched: filters.unwatched ?? undefined,
    exact: filters.exact ?? undefined,
    anyway: filters.anyway ?? undefined,
  }
}

const SEARCH_RESULT_TYPES = {
  video: 'Video',
  channel: 'Channel',
  playlist: 'Playlist',
  card: 'SearchCard',
  shelf: 'SearchShelf',
} as const satisfies Record<SourceSearchResult['kind'], string>

// The app keeps one copy of each channel, the last one it got, and YouTube names a channel without its mark in its posts
// and in some rows. So a mark that was read once is given with every later copy.
const verified = new Set<string>()
const artists = new Set<string>()

const marked = (known: Set<string>, id: string, mark: boolean | null | undefined) => {
  if (mark) known.add(id)
  return known.has(id) ? true : mark ?? null
}

export const resolvers = {
  SearchResult: {
    __resolveType: (result) => SEARCH_RESULT_TYPES[result.kind],
  },
  Channel: {
    isVerified: ({ id, isVerified }) => marked(verified, id, isVerified),
    isVerifiedArtist: ({ id, isVerifiedArtist }) => marked(artists, id, isVerifiedArtist),
  },
  Video: {
    title: async (video, _, { source }) => {
      noteVideo(video)
      return await ownTitle(video.id, source) ?? video.title
    },
  },
  TopicVideo: {
    title: async ({ id, title }, _, { source }) => await ownTitle(id, source) ?? title,
  },
  InfoCard: {
    title: async ({ videoId, title }, _, { source }) => (videoId && await ownTitle(videoId, source)) || title,
  },
  Short: {
    // its slide asks for the watch page, which has the other one
    title: ({ title }) => ownLanguage() ? null : title ?? null,
  },
  WatchMeta: {
    heatmap: (meta) => meta.heatmap ?? [],
  },
  HypeInfo: {
    sections: (info) => info.sections ?? [],
  },
  Query: {
    home: (_, { chip, cursor }, context) => context.source.home(chip ?? undefined, cursor ?? undefined),
    shorts: (_, { seed, cursor, sequence }, context) =>
      context.source.shorts(seed ?? undefined, cursor ?? undefined, sequence ?? undefined),
    shortOverlay: (_, { id }, context) => context.source.shortOverlay(id),
    subscriptions: (_, { cursor }, context) => context.source.subscriptions(cursor ?? undefined),
    history: (_, { query, cursor }, context) => context.source.history(cursor ?? undefined, query ?? undefined),
    clips: (_, { cursor }, context) => context.source.clips(cursor ?? undefined),
    subscribedChannels: (_, { all }, context) => context.source.subscribedChannels(all ?? undefined),
    subscriptionDirectory: (_, { cursor }, context) => context.source.subscriptionDirectory(cursor ?? undefined),
    channelUploads: (_, { channelId, includeDurations, everyKind }, context) =>
      context.source.channelUploads(channelId, includeDurations ?? true, everyKind ?? false),
    videosNow: (_, { ids }, context) => context.source.videosNow(ids),
    channelPicture: (_, { id }, context) => context.source.channelPicture(id).then((channel) => channel ?? null),
    search: (_, { query, filters, cursor }, context) =>
      context.source.search(query, searchFilters(filters), cursor ?? undefined),
    hashtag: (_, { tag, tab, cursor }, context) =>
      context.source.hashtag(tag, tab ?? undefined, cursor ?? undefined),
    searchSuggestions: (_, { query, previousQuery }, context) =>
      context.source.searchSuggestions(query, previousQuery ?? undefined),
    video: (_, { id }, context) => context.source.video(id).then((video) => video ?? null),
    videoTitles: (_, { ids }, { source }) => Promise.all(ids.map(async (id) => await ownTitle(id, source) ?? null)),
    videoDescription: (_, { id }, context) => context.source.videoDescription(id).then((text) => text ?? null),
    channel: async (_, { id, tab, sort, query, cursor, filter }, context) => {
      const page = await context.source.channel(id, tab ?? undefined, sort ?? undefined, query ?? undefined, cursor ?? undefined, filter ?? undefined)
      for (const video of [...page.videos.items, ...(page.home?.shelves ?? []).flatMap(({ videos }) => videos)]) {
        noteVideo({ ...video, channel: video.channel ?? page.channel })
      }
      if (tab !== 'SEARCH' && !query) return page
      // Channel grids omit owner fields in GraphQL, so enforce the scope before those fields disappear.
      const owner = page.channel.id
      return {
        ...page,
        videos: {
          ...page.videos,
          items: page.videos.items.filter(video => !video.channel?.id || video.channel.id === owner
            || video.collaborators?.some(creator => creator.id === owner)),
          playlists: page.videos.playlists.filter(list => !list.channel?.id || list.channel.id === owner),
        },
      }
    },
    channelLiveVideo: (_, { channelId }, context) =>
      context.source.channelLiveVideo(channelId).then((id) => id ?? null),
    channelAbout: (_, { id }, context) => context.source.channelAbout(id).then((about) => about ?? null),
    channelTags: (_, { id }, context) => context.source.channelTags(id),
    communityPosts: (_, { channelId, cursor }, context) =>
      context.source.communityPosts(channelId, cursor ?? undefined),
    channelCommunity: (_, { channelId, sort, cursor }, context) =>
      context.source.channelCommunity(channelId, sort ?? undefined, cursor ?? undefined),
    post: (_, { id }, context) => context.source.post(id).then((post) => post ?? null),
    clip: (_, { id }, context) => context.source.clip(id).then((clip) => clip ?? null),
    watch: (_, { id, playlistId, playlistIndex }, context) =>
      context.source.watch(id, playlistId ?? undefined, playlistIndex ?? undefined).then((meta) => {
        if (meta) noteVideo({ id, title: meta.title, channel: meta.channel })
        return meta ?? null
      }),
    hypeInfo: (_, { panelId, params }, context) => context.source.hypeInfo(panelId, params),
    hypeLeaderboard: (_, _args, context) => context.source.hypeLeaderboard(),
    transcript: (_, { panelId, params }, context) => context.source.transcript(panelId, params),
    transcriptSearch: (_, { token, query }, context) => context.source.transcriptSearch(token, query),
    comments: (_, { videoId, sort, cursor }, context) =>
      context.source.comments(videoId, sort ?? undefined, cursor ?? undefined),
    postComments: (_, { postId, channelId, sort, cursor }, context) =>
      context.source.postComments(postId, channelId, sort ?? undefined, cursor ?? undefined),
    liveChat: (_, { videoId, view, cursor }, context) => context.source.liveChat(videoId, cursor ?? undefined, view ?? undefined),
    liveChatLeaderboard: (_, { panelId, params }, context) => context.source.liveChatLeaderboard(panelId, params),
    liveChatReplay: (_, { videoId, offsetMs, view, cursor }, context) =>
      context.source.liveChatReplay(videoId, offsetMs, view ?? undefined, cursor ?? undefined),
    commentReplies: (_, { cursor }, context) => context.source.commentReplies(cursor),
    translateComment: (_, { text, targetLanguage }, context) =>
      context.source.translateComment(text, targetLanguage),
    relatedVideos: (_, { cursor }, context) => context.source.relatedVideos(cursor),
    playlists: (_, { cursor }, context) => context.source.playlists(cursor ?? undefined),
    playlist: (_, { id, cursor }, context) => context.source.playlist(id, cursor ?? undefined),
    notifications: (_, { cursor }, context) => context.source.notifications(cursor ?? undefined),
    unseenNotificationCount: (_, _args, context) => context.source.unseenNotificationCount(),
    session: (_, _args, context) => context.source.session(),
    accountSettings: (_, { page }, context) => context.source.accountSettings(page),
  },
  Mutation: {
    rateVideo: (_, { id, status }, context) => context.source.rateVideo(id, status),
    removeFromHistory: (_, { videoId }, context) => context.source.removeFromHistory(videoId),
    clearHistory: (_, _args, context) => context.source.clearHistory(),
    setHistoryPaused: (_, { paused }, context) => context.source.setHistoryPaused(paused),
    hypeVideo: (_, { videoId }, context) => context.source.hypeVideo(videoId),
    submitFeedback: (_, { token }, context) => context.source.submitFeedback(token),
    setAccountSetting: (_, { token }, context) => context.source.setAccountSetting(token),
    markNotificationRead: (_, { id }, context) => context.source.markNotificationRead(id),
    dismissNotifications: (_, { ids }, context) => context.source.dismissNotifications(ids),
    postComment: (_, { videoId, text }, context) => context.source.postComment(videoId, text),
    commentOnPost: (_, { postId, channelId, text }, context) =>
      context.source.commentOnPost(postId, channelId, text),
    sendLiveChatMessage: (_, { videoId, text }, context) => context.source.sendLiveChatMessage(videoId, text),
    voteLiveChatPoll: (_, { videoId, pollId, voteParams }, context) => context.source.voteLiveChatPoll(videoId, pollId, voteParams),
    closeLiveChat: (_, { videoId }, context) => context.source.closeLiveChat(videoId),
    replyToComment: (_, { actionsToken, text }, context) => context.source.replyToComment(actionsToken, text),
    rateComment: (_, { actionsToken, status }, context) => context.source.rateComment(actionsToken, status),
    ratePost: (_, { actionsToken, status, currentStatus }, context) =>
      context.source.ratePost(actionsToken, status, currentStatus ?? undefined),
    setSubscribed: (_, { channelId, subscribed }, context) => context.source.setSubscribed(channelId, subscribed),
    setNotificationLevel: (_, { channelId, level }, context) => context.source.setNotificationLevel(channelId, level),
    addToPlaylist: (_, { playlistId, videoIds }, context) => context.source.addToPlaylist(playlistId, videoIds, shownVideos(videoIds)),
    removeFromPlaylist: (_, { playlistId, setVideoIds }, context) => context.source.removeFromPlaylist(playlistId, setVideoIds),
    createPlaylist: (_, { title, videoIds, privacy, description }, context) =>
      context.source.createPlaylist(title, videoIds ?? undefined, privacy ?? undefined, description ?? undefined, shownVideos(videoIds ?? [])),
    deletePlaylist: (_, { id }, context) => context.source.deletePlaylist(id),
    renamePlaylist: (_, { id, title }, context) => context.source.renamePlaylist(id, title),
    setPlaylistDescription: (_, { id, description }, context) => context.source.setPlaylistDescription(id, description),
    setPlaylistPrivacy: (_, { id, privacy }, context) => context.source.setPlaylistPrivacy(id, privacy),
    movePlaylistItem: (_, { playlistId, setVideoId, afterSetVideoId }, context) =>
      context.source.movePlaylistItem(playlistId, setVideoId, afterSetVideoId ?? undefined),
  },
} satisfies Resolvers
