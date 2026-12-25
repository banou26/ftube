import type { Source, SourceAccountSettingsPageKind, SourceChannel, SourceChannelHome, SourceChannelPage, SourceChannelTab, SourceComment, SourceCommentPage, SourceCommentSort, SourceCommunityPage, SourceFeedChip, SourceHashtagPage, SourceHashtagTab, SourceHistoryActivityLink, SourceHomeFeed, SourceHomeNewsShelf, SourceLikeStatus, SourceLiveChatEmoji, SourceLiveChatPage, SourceNotificationLevel, SourcePlaylist, SourcePlaylistItem, SourcePlaylistListPage, SourcePlaylistPage, SourcePlaylistPrivacy, SourcePost, SourceSearchFeature, SourceSearchFilters, SourceSearchPage, SourceSearchResult, SourceHomePage, SourceNotificationPage, SourcePostPage, SourceSectionedVideoPage, SourceShort, SourceShortsPage, SourceSubscriptionDirectory, SourceVideo, SourceVideoPage } from '../types'
import type { ParsedCommunityPost, PostActionTokens } from './community'
import type { AccountSettingAction, EntityMutation } from './normalize'
import type { NotificationIdentity } from './notification-target'

import { Innertube, Misc, Parser, Utils, YT, YTNodes } from 'youtubei.js/web'

import { isMostRelevantShelfTitle, isNewsShelfTitle } from '../../feeds/filter'
import { CHANNEL_NOT_FOUND, CHANNEL_UNAVAILABLE, isEngineFailure, PLAYLIST_UNAVAILABLE } from '../types'
import { channelFeedUrl, createPacer, isChannelId, parseChannelFeed, timeFromAgo } from './channel-feed'
import { collectMembersOnlyPosts, extractParsedPostActions, extractRawPostMembersOnly, parseCommunityBrowseResponse, parseCommunityContinuationResponse } from './community'
import { classifyCustomEmoji, collectEmojiCategoryMeta } from './emoji'
import { historyVideos } from './history'
import { type HomeSeenStore, selectFreshHomeFeed } from './home-refresh'
import { extractWatchHype, parseHypeAwardResponse, parseHypeInfoPanel, parseHypeLeaderboard } from './hype'
import { liveChatToken, parseLiveChatLeaderboard } from './live-chat'
import { createLiveChatManager } from './live-chat-session'
import { rememberNotificationTargets } from './notification-target'
import { approximateCount, chatReplayToken, EMOJI_WIDTH, extractRelatedChips, httpsUrl, normalizeAccountSettings, normalizeChannel, normalizeChannelLockup, normalizeChannelShelf, normalizeChannelTags, normalizeCommentThread, normalizeCommentView, normalizeFeedChannel, normalizeFeedVideo, normalizeGridPlaylist, normalizeGridShow, normalizeHowThisWasMade, normalizeLiveChatMessage, normalizeLockupVideo, normalizeNotification, normalizePlaylistDetails, normalizePlaylistItem, normalizePlaylistLockup, normalizePlaylistLockupItem, normalizeChannelAbout, normalizeCommunityPost, normalizeFeaturedVideo, normalizeSearchCard, normalizeSearchChannel, normalizeSearchCorrection, normalizeSearchEmptyNotice, normalizeSearchShelf, normalizeSearchTopic, normalizeSession, normalizeShortsLockup, normalizeStoreShelf, normalizeTranscript, normalizeVideoDetails, normalizeWatchDescription, normalizeWatchMeta, parseGuideSubscriptions, thumbnail } from './normalize'
import { ownPageText, ownTitles } from './own-language'
import { base64Bytes, encodeCommentTranslateAction, encodeHashtagParams, encodeSearchParams, encodeVideoListParams, protoField } from './protobuf'
import { SHORT_OVERLAY, shortPills } from './short-overlay'
import { INTERFACE_LANGUAGE, inTime, ownLanguage } from '../../engine/accept-language'
import { sortGuideSubscriptions } from '../../subscriptions/guide-order'
import { normalizeSearchHelp } from './search-help'
import { CHANNEL_PICTURE, channelPicture, MAKE_VIDEO_LIST, madeListId, VIDEO_LIST_ROWS } from './small-answers'
import { readSearchSuggestions, searchSuggestionsUrl } from './suggestions'

type Feed = {
  videos: Iterable<unknown>
  // a channel tab's later pages only
  contents?: { contents?: HomeSections }
  memo?: Map<string, unknown[]>
  has_continuation: boolean
  getContinuation(): Promise<Feed>
}

type ChipEndpoint = { payload?: { token?: string, params?: string } }

// a ChipCloudChip or ChipView carries `text` and `endpoint` (`tap_command`), a ListItemView out of a dropdown `title` and `renderer_context.command_context.on_tap`
type FilterChip = {
  text?: unknown
  title?: unknown
  is_selected?: boolean
  selected?: boolean
  endpoint?: ChipEndpoint
  tap_command?: ChipEndpoint
  renderer_context?: { command_context?: { on_tap?: ChipEndpoint } }
}

type HomeFeedResponse = Feed & {
  filter_nodes?: { primary_filters?: FilterChip[] }
  applyFilter?: (chip: FilterChip) => Promise<HomeFeedResponse>
}

type HistoryFeedActionItem = {
  type?: string
  style?: string
  icon_type?: string
  target_id?: string
  title?: unknown
  text?: unknown
  endpoint?: { payload?: { url?: string }, metadata?: { url?: string } }
}

type SectionedFeed = Feed & {
  sections?: { header?: { title?: unknown }, contents?: Iterable<unknown> }[]
  search?: (query: string) => Promise<SectionedFeed>
  clearWatchHistory?: () => Promise<boolean>
  pauseWatchHistory?: () => Promise<boolean>
  resumeWatchHistory?: () => Promise<boolean>
  is_watch_history_paused?: boolean
  feed_actions?: { contents?: Iterable<HistoryFeedActionItem> }
  removeVideo?: (videoId: string, pagesToLoad?: number) => Promise<unknown>
}

const strictHttpsUrl = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed
  try {
    const parsed = new URL(normalized)
    return parsed.protocol === 'https:' ? parsed.href : undefined
  } catch {
    return undefined
  }
}

const readHistoryActionLabel = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value.trim() || undefined
  if (!value || typeof value !== 'object') return undefined
  const node = value as { text?: string, toString?: () => string }
  const candidate = node.text ?? node.toString?.()
  return candidate && candidate !== 'N/A' && candidate !== '[object Object]' ? candidate.trim() || undefined : undefined
}

const extractHistoryActions = (feed: SectionedFeed) => {
  let isPaused = typeof feed.is_watch_history_paused === 'boolean' ? feed.is_watch_history_paused : undefined
  let manageUrl: string | undefined
  const activityLinks: SourceHistoryActivityLink[] = []
  for (const item of feed.feed_actions?.contents ?? []) {
    if (!item || typeof item !== 'object') continue
    if (isPaused === undefined) {
      if (item.icon_type === 'PLAY_OUTLINED') isPaused = true
      else if (item.icon_type === 'PAUSE_OUTLINED') isPaused = false
    }
    const url = strictHttpsUrl(item.endpoint?.payload?.url ?? item.endpoint?.metadata?.url)
    if (!url) continue
    if (!manageUrl && (item.target_id === 'history-my-activity' || item.icon_type === 'SETTINGS')) {
      manageUrl = url
      continue
    }
    if (item.style === 'COMPACT_LINK_STYLE_TYPE_HISTORY_MY_ACTIVITY_LINK') {
      const label = readHistoryActionLabel(item.title ?? item.text)
      if (label) activityLinks.push({ label, url })
    }
  }
  return {
    ...(isPaused !== undefined ? { isPaused } : {}),
    ...(manageUrl ? { manageUrl } : {}),
    ...(activityLinks.length > 0 ? { activityLinks } : {}),
  }
}

type ChannelsFeed = {
  channels?: Iterable<unknown>
  has_continuation?: boolean
  getContinuation?(): Promise<ChannelsFeed>
}

export type YoutubeSearchFilters = {
  upload_date?: string
  type?: string
  duration?: string
  prioritize?: string
  features?: string[]
}

type SearchFeed = Feed & {
  results?: Iterable<unknown>
  refinements?: string[]
  estimated_results?: number
  watch_card?: unknown
  page?: { entity_mutations?: EntityMutation[], contents_memo?: Map<string, unknown[]> }
  header?: { chip_bar?: { chips?: SearchChip[] } }
  applyRefinement?: (chip: SearchChip) => Promise<SearchFeed>
}

type ChannelFeed = Feed & {
  metadata?: unknown
  has_home?: boolean
  has_videos?: boolean
  has_shorts?: boolean
  has_live_streams?: boolean
  has_releases?: boolean
  has_podcasts?: boolean
  has_courses?: boolean
  has_shows?: boolean
  has_playlists?: boolean
  has_community?: boolean
  has_search?: boolean
  sort_filters?: string[]
  getVideos?: () => Promise<ChannelFeed>
  getShorts?: () => Promise<ChannelFeed>
  getLiveStreams?: () => Promise<ChannelFeed>
  getReleases?: () => Promise<ChannelFeed>
  getPodcasts?: () => Promise<ChannelFeed>
  getCourses?: () => Promise<ChannelFeed>
  getShows?: () => Promise<ChannelFeed>
  getPlaylists?: () => Promise<ChannelFeed>
  getCommunity?: () => Promise<ChannelFeed>
  getAbout?: () => Promise<unknown>
  has_about?: boolean
  applySort?: (sort: string) => Promise<ChannelFeed>
  // a dropdown's sort goes by its label, and the chip after it as the second argument
  applyFilter?: (filter: SortChip | string, secondary?: string) => Promise<ChannelFeed>
  filter_nodes?: { primary_filters?: DropdownRow[] }
  search?: (query: string) => Promise<ChannelFeed>
  hasTabWithURL?: (word: string) => boolean
  getTabByURL?: (word: string) => Promise<ChannelFeed>
  current_tab?: {
    endpoint?: { metadata?: { url?: string } }
    content?: { contents?: HomeSections }
  }
}

type HomeSections = Iterable<{ type?: string, contents?: Iterable<unknown>, content?: unknown }>

// youtubei.js 18 adds `selected`; 17 leaves the chip's state unparsed
type SortChip = { text?: string, display_type?: string, selected?: boolean }

type DropdownRow = { title?: { toString(): string }, is_selected?: boolean }

type PostsFeed = Feed & {
  posts?: Iterable<unknown>
}

type SharingNode = { original_post?: unknown }

type FeedWithPage = Feed & {
  page?: { header_memo?: Map<string, unknown[]> }
}

type ContinuationNode = {
  endpoint?: EndpointNode
  button?: { endpoint?: EndpointNode }
}

type CommentThreadNode = {
  comment_replies_data?: { contents?: Iterable<unknown>, sub_threads?: Iterable<unknown> } | null
}

type EndpointNode = {
  call(actions: unknown, args?: Record<string, unknown>): Promise<unknown>
}

type CommentActionNode = {
  like_command?: EndpointNode
  dislike_command?: EndpointNode
  unlike_command?: EndpointNode
  undislike_command?: EndpointNode
  reply_command?: { dialog?: { reply_button?: { endpoint?: EndpointNode } } }
}

type WatchNextContainer = {
  contents_memo?: { get(type: string): unknown[] | undefined }
}

// A ContinuationItem hangs its next page off its own endpoint on the first hop and off a "Load more" button afterwards.
const findContinuation = (nodes: Iterable<unknown>): EndpointNode | undefined => {
  for (const node of nodes) {
    const item = node as ContinuationNode
    const endpoint = item?.button?.endpoint ?? item?.endpoint
    if (endpoint) return endpoint
  }
  return undefined
}

const feedContinuationEndpoint = (feed: FeedWithPage): EndpointNode | undefined => {
  const headerMemo = feed.page?.header_memo
  const headerContinuations = new Set([
    ...(headerMemo?.get('ContinuationItem') ?? []),
    ...(headerMemo?.get('ContinuationItemView') ?? []),
  ])
  const bodyContinuations = [
    ...(feed.memo?.get('ContinuationItem') ?? []),
    ...(feed.memo?.get('ContinuationItemView') ?? []),
  ].filter((item) => !headerContinuations.has(item))
  return findContinuation(bodyContinuations)
}

const EMPTY_CONTINUATION_FEED: Feed & PostsFeed = {
  videos: [],
  posts: [],
  memo: new Map(),
  has_continuation: false,
  getContinuation: async () => EMPTY_CONTINUATION_FEED,
}

const isEmptyContinuationError = (error: unknown) =>
  error instanceof Error && /Unexpected continuation data|No memo found in feed|Got empty continuation response|There are no continuations/i.test(error.message)

const hasAnyMemo = (response: unknown) => {
  if (!response || typeof response !== 'object') return false
  const parsed = response as Record<string, unknown>
  return Boolean(
    parsed.contents_memo
    || parsed.continuation_contents_memo
    || parsed.on_response_received_commands_memo
    || parsed.on_response_received_endpoints_memo
    || parsed.on_response_received_actions_memo
    || parsed.sidebar_memo
    || parsed.header_memo,
  )
}

const continuationFeedFromResponse = (actions: YoutubeClient['actions'], response: unknown): Feed & PostsFeed =>
  hasAnyMemo(response)
    ? new YT.ChannelListContinuation(actions as never, response as never, true) as unknown as Feed & PostsFeed
    : EMPTY_CONTINUATION_FEED

// A comment cursor carries YouTube's own token since urql and open threads keep it after the list drops it (its limit, an engine restart), and the token opens from any session.
const continuationTail = (endpoint: unknown) => {
  const { name, payload } = (endpoint ?? {}) as { name?: string, payload?: { request?: unknown, token?: unknown } }
  return name === 'continuationCommand' && typeof payload?.request === 'string' && typeof payload.token === 'string'
    ? `${payload.request}|${payload.token}`
    : undefined
}

const TAILED_CURSOR = /^youtube:(.+):[a-z0-9]*\.\d+\|([A-Z_]+)\|([^|]+)$/

const reopenedContinuation = (cursor: string) => {
  const [, kind, request, token] = TAILED_CURSOR.exec(cursor) ?? []
  if (!kind || !request || !token) return undefined
  return { kind, token, endpoint: new YTNodes.NavigationEndpoint({ continuationCommand: { request, token } }) as EndpointNode }
}

const COMMENT_ACTION_PATH = 'comment/perform_comment_action'
const COMMENT_REPLY_PATH = 'comment/create_comment_reply'

type ParsedCommand = {
  type?: string
  commands?: readonly ParsedCommand[]
  getApiPath?: () => unknown
  buildRequest?: () => unknown
}

type ParsedEndpoint = {
  type?: string
  name?: string
  command?: ParsedCommand
  payload?: unknown
  metadata?: { api_url?: string }
}

// youtubei.js builds every toolbar command, so an absent one is a NavigationEndpoint with nothing to call
const isEmptyEndpoint = (endpoint: ParsedEndpoint) =>
  endpoint.type === 'NavigationEndpoint' && !endpoint.name && !endpoint.command && !endpoint.metadata?.api_url

const soleField = (value: unknown, key: string) =>
  typeof value === 'object' && value !== null && Object.keys(value).length === 1 ? (value as Record<string, unknown>)[key] : undefined

// Mirrors NavigationEndpoint.call(), which runs the last command of a CommandExecutorCommand.
const performParams = (endpoint: ParsedEndpoint) => {
  const command = endpoint.command?.type === 'CommandExecutorCommand' ? endpoint.command.commands?.at(-1) : endpoint.command
  if (command?.type !== 'PerformCommentActionEndpoint' || command.getApiPath?.() !== COMMENT_ACTION_PATH) return undefined
  const actions = soleField(command.buildRequest?.(), 'actions')
  return Array.isArray(actions) && actions.length === 1 && typeof actions[0] === 'string' ? actions[0] : undefined
}

// The reply button's endpoint has no command class, so call() posts its payload to its api_url.
const replyParams = (endpoint: ParsedEndpoint) => {
  if (endpoint.name !== 'createCommentReplyEndpoint' || endpoint.command || endpoint.metadata?.api_url !== COMMENT_REPLY_PATH) return undefined
  const params = soleField(endpoint.payload, 'createReplyParams')
  return typeof params === 'string' ? params : undefined
}

const ACTION_ID = /^[\w.-]+$/
const ACTION_PARAMS = /^[\w%+/=.-]+$/

const TAILED_ACTIONS = /^youtube:comment:[a-z0-9]*\.\d+\|([\w.-]+)\|([\w%+/=.-]*)\|([\w%+/=.-]*)\|([\w%+/=.-]*)\|([\w%+/=.-]*)$/

const actionField = (endpoint: EndpointNode | undefined, read: (endpoint: ParsedEndpoint) => string | undefined) => {
  const node = endpoint as ParsedEndpoint | undefined
  if (!node || isEmptyEndpoint(node)) return ''
  const params = read(node)
  return params !== undefined && ACTION_PARAMS.test(params) ? params : undefined
}

// undefined when any present endpoint is not one of the two calls a rebuilt token makes, so the token stays registry-only
const actionsTail = (commentId: string, actions: CommentActions) => {
  const fields = [
    actionField(actions.like, performParams),
    actionField(actions.dislike, performParams),
    actionField(actions.remove, performParams),
    actionField(actions.reply, replyParams),
  ]
  return ACTION_ID.test(commentId) && fields.every((field) => field !== undefined)
    ? [commentId, ...fields].join('|')
    : undefined
}

type ActionCaller = { execute(endpoint: string, args: Record<string, unknown>): Promise<unknown> }

const rebuiltActions = (token: string) => {
  const [, id, like, dislike, remove, reply] = TAILED_ACTIONS.exec(token) ?? []
  if (!id) return undefined
  const perform = (action: string | undefined): EndpointNode | undefined => action
    ? { call: (caller) => (caller as ActionCaller).execute(COMMENT_ACTION_PATH, { actions: [action] }) }
    : undefined
  const actions: CommentActions = {
    like: perform(like),
    dislike: perform(dislike),
    remove: perform(remove),
    reply: reply
      ? { call: (caller, args) => (caller as ActionCaller).execute(COMMENT_REPLY_PATH, { createReplyParams: reply, ...args }) }
      : undefined,
  }
  return { id, actions }
}

const TAILED_POST_ACTIONS = /^youtube:post:[a-z0-9]*\.\d+\|([\w.-]+)\|([\w%+/=.-]*)\|([\w%+/=.-]*)\|([\w%+/=.-]*)\|([\w%+/=.-]*)(?:\|(LIKE|DISLIKE|INDIFFERENT|))?$/

const postActionField = (value: string | undefined) => {
  if (!value) return ''
  return ACTION_PARAMS.test(value) ? value : undefined
}

const postActionsTail = (postId: string, actions: PostActionTokens, status?: SourceLikeStatus) => {
  const fields = [
    postActionField(actions.like),
    postActionField(actions.unlike),
    postActionField(actions.dislike),
    postActionField(actions.undislike),
  ]
  return ACTION_ID.test(postId) && fields.every((field) => field !== undefined)
    ? [postId, ...fields, status ?? ''].join('|')
    : undefined
}

const rebuiltPostActions = (token: string): ActionEntry<PostActionTokens> | undefined => {
  const match = TAILED_POST_ACTIONS.exec(token)
  if (!match) return undefined
  const [, id, like, unlike, dislike, undislike, status] = match
  if (!id || (!like && !unlike && !dislike && !undislike)) return undefined
  return {
    id,
    actions: {
      ...(like ? { like } : {}),
      ...(unlike ? { unlike } : {}),
      ...(dislike ? { dislike } : {}),
      ...(undislike ? { undislike } : {}),
    },
    status: status ? status as SourceLikeStatus : undefined,
  }
}

// Comments keeps its next page private: getContinuation() calls the ContinuationItem in the page's body slot.
const pageContinuation = (comments: CommentsFeed) => {
  for (const node of comments.page?.on_response_received_endpoints?.[1]?.contents ?? []) {
    const item = node as { type?: string, endpoint?: unknown }
    if (item.type === 'ContinuationItem') return item.endpoint
  }
  return undefined
}

type ContinuationActionNode = {
  contents?: Iterable<unknown>
}

type ContinuationResponse = {
  on_response_received_actions_memo?: Map<string, unknown[]>
  on_response_received_endpoints?: Iterable<ContinuationActionNode>
  on_response_received_endpoints_memo?: Map<string, unknown[]>
}

type ReelEntry = {
  payload?: {
    videoId?: string
    adClientParams?: { isAd?: boolean }
    thumbnail?: { thumbnails?: { url?: string, width?: number, height?: number }[] }
    unserializedPrefetchData?: {
      playerResponse?: { videoDetails?: { title?: string } }
    }
  }
}

type ShortsSequence = {
  basic_info?: unknown
  watch_next_feed?: ReelEntry[]
  wn_has_continuation: boolean
  getWatchNextContinuation(): Promise<ShortsSequence>
}

const normalizeReelEntry = (entry: ReelEntry): SourceShort | undefined => {
  const id = entry?.payload?.videoId
  if (!id || entry.payload?.adClientParams?.isAd) return undefined
  const poster = [...(entry.payload?.thumbnail?.thumbnails ?? [])]
    .sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url
  return {
    id,
    poster,
    title: entry.payload?.unserializedPrefetchData?.playerResponse?.videoDetails?.title,
  }
}

type NotificationsFeed = {
  contents?: Iterable<unknown>
  page?: { actions_memo?: { get?: (key: string) => unknown[] | undefined } }
  getContinuation(): Promise<NotificationsFeed>
}

type CommentHeaderEmoji = {
  emoji_id?: string
  shortcuts?: readonly string[]
  image?: { url?: string, width?: number }[] | { thumbnails?: { url?: string, width?: number }[] }
  is_locked?: boolean
}

type CommentsFeed = {
  contents: Iterable<unknown>
  header?: {
    comments_count?: unknown
    count?: unknown
    custom_emojis?: readonly CommentHeaderEmoji[]
    create_renderer?: {
      submit_button?: { endpoint?: EndpointNode, on_tap?: EndpointNode } | null
      emoji_picker?: { categories?: readonly unknown[] } | null
    } | null
  }
  has_continuation: boolean
  getContinuation(): Promise<CommentsFeed>
  page?: { on_response_received_endpoints?: readonly ({ contents?: Iterable<unknown> | null } | undefined)[] }
}

type PlaylistsFeed = {
  playlists?: Iterable<unknown>
  has_continuation: boolean
  getContinuation(): Promise<PlaylistsFeed>
}

type LiveChatReplayResponse = {
  continuation_contents?: {
    actions?: { video_offset_time_msec?: string, actions?: { type?: string, item?: unknown }[] }[]
    header?: { view_selector?: { sub_menu_items?: { continuation?: string }[] } }
    continuation?: { token?: string }
  }
}

type PlaylistFeed = {
  info?: unknown
  memo?: Map<string, unknown[]>
  has_continuation: boolean
  getContinuation(): Promise<PlaylistFeed>
}

// `browse/edit_playlist` forwards the array verbatim, so an action it does not know is silently ignored rather than rejected.
type PlaylistEditAction = {
  action: string
  addedVideoId?: string
  setVideoId?: string
  movedSetVideoIdPredecessor?: string
  playlistName?: string
  playlistDescription?: string
  playlistPrivacy?: SourcePlaylistPrivacy
}

type PlaylistEditResult = {
  playlistEditVideoAddedResultData?: {
    videoId?: string
    setVideoId?: string
  }
}

type ApiResponse = {
  success?: boolean
  data?: {
    status?: string
    playlistId?: string
    playlistEditResults?: PlaylistEditResult[]
  }
}

type SeedlessReelResponse = {
  data?: { replacementEndpoint?: { reelWatchEndpoint?: { videoId?: string } } }
}

export type YoutubeClient = {
  getHomeFeed(): Promise<HomeFeedResponse>
  getSubscriptionsFeed(): Promise<SectionedFeed>
  getHistory(): Promise<SectionedFeed>
  getChannelsFeed(): Promise<ChannelsFeed>
  search(query: string, filters?: YoutubeSearchFilters): Promise<SearchFeed>
  getBasicInfo(id: string): Promise<{ basic_info?: unknown }>
  // `sequenceParams` is patched in: youtubei.js 18.3.0 always builds its own, which reads the general Shorts feed
  getShortsVideoInfo(id: string, client?: undefined, sequenceParams?: string): Promise<ShortsSequence>
  getChannel(id: string): Promise<ChannelFeed>
  resolveURL(url: string): Promise<{ payload?: { browseId?: string, params?: string, videoId?: string } }>
  getComments(videoId: string, sortBy?: 'TOP_COMMENTS' | 'NEWEST_FIRST'): Promise<CommentsFeed>
  getPostComments(postId: string, channelId: string, sortBy?: 'TOP_COMMENTS' | 'NEWEST_FIRST'): Promise<CommentsFeed>
  getNotifications(): Promise<NotificationsFeed>
  getUnseenNotificationsCount(): Promise<number>
  getPlaylists(): Promise<PlaylistsFeed>
  getPlaylist(id: string): Promise<PlaylistFeed>
  interact: {
    comment(videoId: string, text: string): Promise<unknown>
    subscribe(channelId: string): Promise<unknown>
    unsubscribe(channelId: string): Promise<unknown>
    setNotificationPreferences(channelId: string, type: SourceNotificationLevel): Promise<unknown>
  }
  session: {
    logged_in: boolean
    context: { client: { hl: string, gl: string } }
  }
  actions: {
    // `playlistId` and `playlistIndex` are the keys /next actually reads: a raw `index` key would go out untouched and be ignored.
    execute(endpoint: '/next', args: { videoId: string, racyCheckOk: boolean, contentCheckOk: boolean, playlistId?: string, playlistIndex?: number, parse: true }): Promise<unknown>
    execute(endpoint: '/like/like' | '/like/dislike' | '/like/removelike', args: { target: { videoId: string } }): Promise<unknown>
    execute(endpoint: 'browse/edit_playlist', args: { playlistId: string, actions: PlaylistEditAction[] }): Promise<ApiResponse>
    execute(endpoint: 'playlist/create', args: { title: string, videoIds: string[], privacyStatus?: SourcePlaylistPrivacy, description?: string }): Promise<ApiResponse>
    execute(endpoint: 'playlist/delete', args: { playlistId: string }): Promise<ApiResponse>
    execute(endpoint: '/reel/reel_item_watch', args: { params: string, inputType: string }): Promise<SeedlessReelResponse>
    execute(endpoint: typeof SHORT_OVERLAY, args: { playerRequest: { videoId: string }, disablePlayerResponse: boolean }): Promise<{ data: unknown }>
    execute(endpoint: typeof MAKE_VIDEO_LIST, args: { videoId: string | undefined, params: string }): Promise<{ data: unknown }>
    execute(endpoint: typeof VIDEO_LIST_ROWS, args: { browseId: string, parse: true }): Promise<{ contents_memo?: Map<string, unknown[]> }>
    execute(endpoint: typeof CHANNEL_PICTURE, args: { browseId: string }): Promise<{ data: unknown }>
    execute(endpoint: '/account/accounts_list', args: { client: 'WEB', parse: true }): Promise<{ actions_memo?: { get(type: string): unknown[] | undefined } }>
    execute(endpoint: '/browse', args: { browseId: string, params?: string, parse: true }): Promise<{ header?: { item?: () => unknown }, contents_memo?: Map<string, unknown[]> }>
    execute(endpoint: '/browse', args: { browseId?: string, params?: string, continuation?: string, parse: false }): Promise<{ data: unknown }>
    execute(endpoint: '/comment/perform_comment_action', args: { actions: string[] }): Promise<unknown>
    execute(endpoint: 'live_chat/get_live_chat', args: { continuation: string, parse: false }): Promise<{ data: unknown }>
    execute(endpoint: '/live_chat/send_message', args: { richMessage: { textSegments: { text: string }[] }, clientMessageId: string, client: 'WEB', params: string, parse: false }): Promise<{ data: unknown }>
    execute(endpoint: 'live_chat/get_live_chat_replay', args: { continuation: string, currentPlayerState: { playerOffsetMs: string }, parse: true }): Promise<unknown>
    // unparsed: youtubei.js 18.3.0 has no parser for the view models of youtube.com's transcript panel
    execute(endpoint: '/get_panel', args: { panelId: string, params: string, parse?: boolean } | { continuation: string, formData: { searchInputFormData: { query: string } } }): Promise<{ data: unknown }>
    execute(endpoint: '/feedback', args: { feedbackTokens: string[], shouldMerge: boolean, isFeedbackTokenUnencrypted: boolean, parse: false }): Promise<unknown>
    execute(endpoint: '/guide', args: { parse: false }): Promise<{ data?: unknown }>
    execute(endpoint: string, args: { params: string, parse: false }): Promise<{ data: unknown }>
    execute(endpoint: string, args: Record<string, unknown>): Promise<unknown>
  }
}

// "Me at the zoo". A list of nothing but Shorts comes as a grid that says neither how long they are nor whose (2026-12-26)
const NO_SHORT = 'jNQXAC9IVRw'

// the guide's Shorts entry, read off youtube.com signed out (2026-11-01): params `CA8%3D`, decoded
const SEEDLESS_REEL = { params: 'CA8=', inputType: 'REEL_WATCH_INPUT_TYPE_SEEDLESS' }

export type YoutubeSourceOptions = {
  fetch: typeof globalThis.fetch
  /** Asks as nobody, also while somebody is signed in. */
  anonymousFetch?: typeof globalThis.fetch
  createClient?: () => Promise<YoutubeClient>
  signedIn?: () => boolean
  /** Pending while a first visit asks with a session made up on the device, until it has the one that YouTube gave it. */
  ownSession?: () => Promise<void> | undefined
  homeSeen?: HomeSeenStore
  onShortsSeed?: (videoId: string) => void
}

const shortsItems = (feed: Pick<Feed, 'memo'>) => {
  const seen = new Set<string>()
  const items: SourceVideo[] = []
  for (const node of feed.memo?.get('ShortsLockupView') ?? []) {
    const short = normalizeShortsLockup(node)
    if (short && !seen.has(short.id)) {
      seen.add(short.id)
      items.push(short)
    }
  }
  return items
}

/**
 * The videos on a page.
 *
 * `includeShorts` is false for a feed that renders its own Shorts shelf: the
 * home grid puts them in a carousel row, so leaving them in the flat list too
 * would show every short twice. A channel's Shorts TAB is the opposite case,
 * where the shorts are the grid.
 */
const shelfTitleText = (node: unknown): string | undefined => {
  const shelf = node as { title?: { text?: string, toString?: () => string } | string, header?: { title?: { text?: string, toString?: () => string } | string } } | undefined
  const raw = shelf?.title ?? shelf?.header?.title
  if (typeof raw === 'string') return raw === 'N/A' ? undefined : raw
  const value = raw?.text ?? raw?.toString?.()
  return value === 'N/A' ? undefined : value
}

const collectShelfItemIds = (node: unknown, ids: Set<string>) => {
  if (!node || typeof node !== 'object') return
  const entry = node as {
    content_id?: string
    video_id?: string
    id?: string
    content?: unknown
    items?: unknown[]
    contents?: unknown[]
  }
  if (typeof entry.content_id === 'string') ids.add(entry.content_id)
  if (typeof entry.video_id === 'string') ids.add(entry.video_id)
  if (typeof entry.id === 'string' && !entry.content && !entry.items && !entry.contents) ids.add(entry.id)
  if (entry.content) collectShelfItemIds(entry.content, ids)
  for (const child of entry.items ?? []) collectShelfItemIds(child, ids)
  for (const child of entry.contents ?? []) collectShelfItemIds(child, ids)
}

const mostRelevantVideoIds = (feed: Pick<Feed, 'memo'>): Set<string> => {
  const ids = new Set<string>()
  for (const kind of ['RichShelf', 'Shelf']) {
    for (const shelf of feed.memo?.get(kind) ?? []) {
      if (isMostRelevantShelfTitle(shelfTitleText(shelf))) collectShelfItemIds(shelf, ids)
    }
  }
  return ids
}

const NEWS_SHELF_ICONS = new Set(['NEWS', 'BREAKING_NEWS', 'NEWSPAPER'])

const homeNewsShelves = (feed: Pick<Feed, 'memo'>): { shelves: SourceHomeNewsShelf[], excludedIds: Set<string> } => {
  const shelves: SourceHomeNewsShelf[] = []
  const excludedIds = new Set<string>()
  for (const kind of ['RichShelf', 'Shelf']) {
    for (const shelf of feed.memo?.get(kind) ?? []) {
      const node = shelf as {
        icon_type?: unknown
        content?: { items?: unknown[], contents?: unknown[] }
        items?: unknown[]
        contents?: unknown[]
        cards?: unknown[]
      } | undefined
      const title = shelfTitleText(shelf)
      const icon = typeof node?.icon_type === 'string' ? node.icon_type.toUpperCase() : undefined
      if (!(icon && NEWS_SHELF_ICONS.has(icon)) && !isNewsShelfTitle(title)) continue
      collectShelfItemIds(shelf, excludedIds)
      const seen = new Set<string>()
      const videos: SourceVideo[] = []
      for (const entry of node?.content?.items ?? node?.content?.contents ?? node?.items ?? node?.contents ?? node?.cards ?? []) {
        const item = (entry as { type?: string } | undefined)?.type === 'RichItem'
          ? (entry as { content?: unknown }).content
          : entry
        const type = (item as { type?: string } | undefined)?.type
        const video = type === 'LockupView'
          ? normalizeLockupVideo(item)
          : (type === 'GridVideo' || type === 'Video' || type === 'VideoCard' ? normalizeFeedVideo(item) : undefined)
        if (!video) continue
        excludedIds.add(video.id)
        if (!seen.has(video.id)) {
          seen.add(video.id)
          videos.push(video)
        }
      }
      if (videos.length > 0) shelves.push({ title: title ?? 'News', videos })
    }
  }
  return { shelves, excludedIds }
}

const pageItems = (feed: Pick<Feed, 'videos' | 'memo'>, { includeShorts = true, own = false, excludeIds }: { includeShorts?: boolean, own?: boolean, excludeIds?: ReadonlySet<string> } = {}) => {
  // normalizeFeedVideo reads the legacy Video/GridVideo nodes of the `videos` getter but not a LockupView, and a modern feed MIXES the two: merging rather than either/or is essential.
  const relevantIds = mostRelevantVideoIds(feed)
  const seen = new Set<string>()
  const items: SourceVideo[] = []
  const add = (video: SourceVideo | undefined) => {
    if (video && !excludeIds?.has(video.id) && !seen.has(video.id)) {
      seen.add(video.id)
      items.push(relevantIds.has(video.id) ? { ...video, isMostRelevant: true } : video)
    }
  }
  for (const node of feed.videos) add(normalizeFeedVideo(node))
  for (const node of feed.memo?.get('LockupView') ?? []) add(normalizeLockupVideo(node, { own }))
  if (includeShorts) for (const short of shortsItems(feed)) add(short)
  return items
}

const pagePlaylists = (feed: Feed, { own = false }: { own?: boolean } = {}) => {
  const seen = new Set<string>()
  const playlists: SourcePlaylist[] = []
  const add = (playlist: SourcePlaylist | undefined) => {
    if (playlist && !seen.has(playlist.id)) {
      seen.add(playlist.id)
      playlists.push(playlist)
    }
  }
  for (const node of feed.memo?.get('LockupView') ?? []) add(normalizePlaylistLockup(node, { own }))
  for (const node of feed.memo?.get('GridPlaylist') ?? []) add(normalizeGridPlaylist(node, { own }))
  // Releases and Courses serve the legacy `Playlist` renderer, which declares the same fields as GridPlaylist and so needs no normalizer of its own.
  for (const node of feed.memo?.get('Playlist') ?? []) add(normalizeGridPlaylist(node, { own }))
  for (const node of feed.memo?.get('GridShow') ?? []) add(normalizeGridShow(node))
  return playlists
}

const CONTINUATION_LIMIT = 64

export const createContinuations = <Page>() => {
  type Entry = { kind: string, load: () => Promise<Page>, result?: Promise<Page> }
  const entries = new Map<string, Entry>()
  // an engine a reset replaced counted from 1 too, and the chat panel asks again only when a page names a cursor it has not seen (urql also keeps the old pages under those strings)
  const instance = Math.random().toString(36).slice(2, 8)
  let cursorId = 0

  const register = (kind: string, load: () => Promise<Page>, tail?: string) => {
    const cursor = `youtube:${kind}:${instance}.${++cursorId}${tail === undefined ? '' : `|${tail}`}`
    entries.set(cursor, { kind, load })
    // Insertion order is eviction order, and `resolve` re-inserts on read, so the cursors a user is actually paging through stay live.
    while (entries.size > CONTINUATION_LIMIT) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) break
      entries.delete(oldest)
    }
    return cursor
  }

  const resolve = (kind: string, cursor: string) => {
    const entry = entries.get(cursor)
    if (!entry) throw new Error(`youtube: unknown continuation ${cursor}`)
    if (entry.kind !== kind) throw new Error(`youtube: continuation ${cursor} belongs to ${entry.kind}, not ${kind}`)
    if (!entry.result) {
      const result = entry.load()
      entry.result = result
      void result.catch(() => {
        if (entry.result === result) entry.result = undefined
      })
    }
    entries.delete(cursor)
    entries.set(cursor, entry)
    return entry.result
  }

  const kindOf = (cursor: string) => entries.get(cursor)?.kind

  return { register, resolve, kindOf }
}

// A comment token carries the comment id and YouTube's own like, dislike, take-back and reply params after a '|', so any engine rebuilds the calls once its registry has dropped the token.
const ACTION_LIMIT = 256

type CommentActions = {
  like?: EndpointNode
  dislike?: EndpointNode
  // what taking a rating back calls: unlike, or undislike where youtube.com sent no unlike
  remove?: EndpointNode
  reply?: EndpointNode
}

type ActionEntry<T> = { id: string, actions: T, status?: SourceLikeStatus }

const createActionRegistry = <T>(prefix: string, expiredMessage: string, reopen?: (token: string) => ActionEntry<T> | undefined) => {
  const entries = new Map<string, ActionEntry<T>>()
  // every engine counts from 1, so without it a token from an earlier engine names whatever this one numbered the same
  const instance = Math.random().toString(36).slice(2, 8)
  let actionId = 0

  const register = (id: string, actions: T, status?: SourceLikeStatus, tail?: string) => {
    const token = `${prefix}:${instance}.${++actionId}${tail === undefined ? '' : `|${tail}`}`
    entries.set(token, { id, actions, status })
    while (entries.size > ACTION_LIMIT) {
      const oldest = entries.keys().next().value
      if (oldest === undefined) break
      entries.delete(oldest)
    }
    return token
  }

  const resolve = (token: string) => {
    const entry = entries.get(token)
    if (!entry) {
      const reopened = reopen?.(token)
      if (!reopened) throw new Error(expiredMessage)
      entries.set(token, reopened)
      while (entries.size > ACTION_LIMIT) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
      return reopened
    }
    entries.delete(token)
    entries.set(token, entry)
    return entry
  }

  return { register, resolve }
}

const text = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value
  const node = value as { text?: string, toString?: () => string } | undefined
  if (node?.text) return node.text
  const stringified = node?.toString?.()
  return stringified && stringified !== 'N/A' ? stringified : undefined
}

const chipId = (chip: FilterChip) => {
  const endpoint = chip.endpoint ?? chip.tap_command ?? chip.renderer_context?.command_context?.on_tap
  return endpoint?.payload?.token ?? endpoint?.payload?.params
}

// removeVideo defaults to scanning a single page, so anything the user has scrolled past would report 'Video not found in watch history'.
const HISTORY_REMOVAL_PAGES = 10

// filter_nodes THROWS when a feed carries more than one chip bar, so it cannot be read with optional chaining.
const filterChipsOf = (feed: HomeFeedResponse): FilterChip[] => {
  try {
    return feed.filter_nodes?.primary_filters ?? []
  } catch {
    return []
  }
}

const HOME_FILTER_LIMIT = 128

const extractHomeChips = (feed: HomeFeedResponse): { raw: FilterChip[], chips: SourceFeedChip[] } => {
  const raw = filterChipsOf(feed)
  const chips = raw.flatMap((candidate) => {
    const id = chipId(candidate)
    const label = text(candidate.text ?? candidate.title)
    if (!id || !label) return []
    return [{ id, label, selected: candidate.is_selected === true || candidate.selected === true }]
  })
  return { raw, chips }
}

const UPSTREAM_FEATURE = {
  HD: 'hd',
  SUBTITLES: 'subtitles',
  CREATIVE_COMMONS: 'creative_commons',
  THREE_D: '3d',
  LIVE: 'live',
  PURCHASED: 'purchased',
  FOUR_K: '4k',
  THREE_SIXTY: '360',
  LOCATION: 'location',
  HDR: 'hdr',
  VR180: 'vr180',
} as const satisfies Record<SourceSearchFeature, string>

const unlessAll = (value: string | undefined) =>
  value === undefined || value === 'ALL' ? undefined : value.toLowerCase()

const upstreamFilters = (filters: SourceSearchFilters | undefined): YoutubeSearchFilters | undefined => {
  if (!filters) return undefined
  const mapped: YoutubeSearchFilters = {
    upload_date: unlessAll(filters.uploadDate),
    type: unlessAll(filters.type),
    duration: unlessAll(filters.duration),
    prioritize: unlessAll(filters.sortBy),
    features: filters.features?.map((feature) => UPSTREAM_FEATURE[feature]),
  }
  return Object.values(mapped).some((value) => value !== undefined && value.length !== 0) ? mapped : undefined
}

const filterKey = (filters: SourceSearchFilters | undefined) =>
  [
    filters?.uploadDate ?? '',
    filters?.type ?? '',
    filters?.duration ?? '',
    filters?.sortBy ?? '',
    [...(filters?.features ?? [])].sort().join('+'),
    filters?.unwatched ? 'unwatched' : '',
    filters?.exact ? 'exact' : '',
    filters?.anyway ? 'anyway' : '',
  ].join('|')

type SearchChip = {
  endpoint?: {
    payload?: { token?: unknown }
    call?: (caller: unknown, args: { parse: true }) => Promise<unknown>
  }
}

// A search chip's token carries the search's params, base64 in its field 2.3, and their field 2.18.7 is the filter the
// chip applies. Unwatched's is {3: {3: 1}}, and no other chip's: measured 2026-11-10 on bars of 6 and 5 chips (with and
// without Shorts, which varies by query), in English, Japanese and French. Its label is localized and its place varies.
const isUnwatchedChip = (chip: SearchChip) => {
  const token = chip.endpoint?.payload?.token
  if (typeof token !== 'string') return false
  try {
    const params = protoField(base64Bytes(token), [2, 3])
    if (!(params instanceof Uint8Array)) return false
    return protoField(base64Bytes(new TextDecoder().decode(params)), [2, 18, 7, 3, 3]) === 1
  } catch {
    return false
  }
}

const findUnwatchedChip = (feed: SearchFeed) => feed.header?.chip_bar?.chips?.find(isUnwatchedChip)

// Upstream's display order, which is also the order the tab strip renders in. `path` is the last word of the tab's URL.
// Home has no opener: the browse lands on it.
const CHANNEL_TABS = [
  { tab: 'HOME', path: 'featured', has: 'has_home' },
  { tab: 'VIDEOS', path: 'videos', has: 'has_videos', open: 'getVideos' },
  { tab: 'SHORTS', path: 'shorts', has: 'has_shorts', open: 'getShorts' },
  { tab: 'LIVE', path: 'streams', has: 'has_live_streams', open: 'getLiveStreams' },
  { tab: 'RELEASES', path: 'releases', has: 'has_releases', open: 'getReleases' },
  { tab: 'PODCASTS', path: 'podcasts', has: 'has_podcasts', open: 'getPodcasts' },
  { tab: 'COURSES', path: 'courses', has: 'has_courses', open: 'getCourses' },
  { tab: 'SHOWS', path: 'shows', has: 'has_shows', open: 'getShows' },
  { tab: 'PLAYLISTS', path: 'playlists', has: 'has_playlists', open: 'getPlaylists' },
  { tab: 'COMMUNITY', path: 'posts', has: 'has_community', open: 'getCommunity' },
] as const satisfies readonly { tab: SourceChannelTab, path: string, has: keyof ChannelFeed, open?: keyof ChannelFeed }[]

const availableChannelTabs = (feed: ChannelFeed): SourceChannelTab[] => {
  // Annotated rather than inferred: CHANNEL_TABS is narrower than the tab union, so an inferred element type rejects the two appended tabs. Do not drop the annotation.
  const tabs: SourceChannelTab[] = CHANNEL_TABS
    .filter((entry) => feed[entry.has] === true)
    .map((entry) => entry.tab)
  // youtubei.js has no getter for the Store tab, which comes last in upstream's order
  if (feed.hasTabWithURL?.('store') === true) tabs.push('STORE')
  if (feed.has_about === true) tabs.push('ABOUT')
  if (feed.has_search === true) tabs.push('SEARCH')
  return tabs
}

const defaultChannelTab = (available: SourceChannelTab[]): SourceChannelTab =>
  available.find((tab) => tab === 'HOME') ?? available.find((tab) => tab === 'VIDEOS') ?? available[0] ?? 'HOME'

// The tab the browse landed on, which is the one youtube.com opens the channel on. A topic channel's Home has no URL
// (News's is /feed/news_destination, a game's /home), so youtubei.js cannot open it by the word 'featured' as it does a
// channel's: an unknown landing is the Home.
const landedTab = (feed: ChannelFeed): SourceChannelTab | undefined => {
  if (!feed.current_tab) return undefined
  const path = feed.current_tab.endpoint?.metadata?.url?.split('/').pop()
  return CHANNEL_TABS.find((entry) => entry.path === path)?.tab ?? 'HOME'
}

// youtube.com's addresses for a channel other than /channel/<UC id>, which have to be resolved to it first
const CHANNEL_PATH = /^(?:@|c\/|user\/)/

const HOME_SHELVES = new Set(['Shelf', 'ReelShelf', 'RichShelf', 'HorizontalCardList', 'ChannelFeaturedContent'])

type ShelfEndpointTitle = {
  endpoint?: { payload?: { browseId?: string } }
  runs?: { endpoint?: { payload?: { browseId?: string } } }[]
}

const shelfOwnerBrowseId = (node: unknown) => {
  const shelf = node as {
    endpoint?: { payload?: { browseId?: string } }
    title?: ShelfEndpointTitle
    header?: { title?: ShelfEndpointTitle }
  } | undefined
  const title = shelf?.title ?? shelf?.header?.title
  return shelf?.endpoint?.payload?.browseId
    ?? title?.endpoint?.payload?.browseId
    ?? title?.runs?.find((run) => run.endpoint?.payload?.browseId)?.endpoint?.payload?.browseId
}

// Walked rather than read off the memo, which files shelves and Shorts shelves under separate keys and so loses their order.
// A section list holds its rows in item sections, a topic channel's rich grid one row per rich section.
const channelHome = (
  sections: HomeSections = [],
  channelId?: string,
  readPost?: typeof normalizeCommunityPost,
): { home: SourceChannelHome, ownShelfVideos: SourceVideo[], otherShelfVideos: SourceVideo[], next?: EndpointNode } => {
  const home: SourceChannelHome = { shelves: [] }
  const ownShelfVideos: SourceVideo[] = []
  const otherShelfVideos: SourceVideo[] = []
  let next: EndpointNode | undefined
  for (const section of sections) {
    // the rows of a long Home go on behind this one (@NFL, 2026-12-25)
    if (section.type === 'ContinuationItem') next = findContinuation([section])
    for (const node of section.contents ?? [section.content]) {
      const type = (node as { type?: string } | undefined)?.type
      if (type === 'ChannelVideoPlayer') home.featured ??= normalizeFeaturedVideo(node)
      if (type === 'BackgroundPromo') home.message ??= (node as { body_text?: { text?: string } }).body_text?.text
      const shelf = type && HOME_SHELVES.has(type) ? normalizeChannelShelf(node, readPost) : undefined
      if (shelf) {
        home.shelves.push(shelf)
        const target = channelId && shelfOwnerBrowseId(node) === channelId ? ownShelfVideos : otherShelfVideos
        target.push(...shelf.videos)
      }
    }
  }
  // a "Live now" row has the same programme without its channel and its description, and the cache keeps one copy of a video
  const lead = home.shelves.find((shelf) => shelf.lead)?.videos[0]
  for (const shelf of home.shelves) shelf.videos = shelf.videos.map((video) => (video.id === lead?.id ? lead : video))
  // ChannelVideoPlayer carries no length or still of its own; borrow both when the same video sits in a Home row
  if (home.featured) {
    const match = home.shelves.flatMap((shelf) => shelf.videos).find((video) => video.id === home.featured!.id)
    if (match) {
      home.featured = {
        ...home.featured,
        durationSeconds: home.featured.durationSeconds ?? match.durationSeconds,
        thumbnail: match.thumbnail ?? home.featured.thumbnail,
        thumbnailSrcset: home.featured.thumbnailSrcset ?? match.thumbnailSrcset,
        isLive: home.featured.isLive ?? match.isLive,
        isMusic: home.featured.isMusic ?? match.isMusic,
        isUpcoming: home.featured.isUpcoming ?? match.isUpcoming,
      }
    }
  }
  return { home, ownShelfVideos, otherShelfVideos, next }
}

const enrichChannelLive = (
  channel: SourceChannel,
  candidates: readonly SourceVideo[],
  { allowMissingChannel = false }: { allowMissingChannel?: boolean } = {},
): SourceChannel => {
  if (channel.isLive && channel.liveVideoId) return channel
  const live = candidates.find(
    (video) => video.isLive === true && (video.channel?.id === channel.id || (allowMissingChannel && !video.channel?.id)),
  )
  if (!live) return channel
  return {
    ...channel,
    isLive: true,
    liveVideoId: channel.liveVideoId ?? live.id,
  }
}

const enrichHomeChannelLive = (channel: SourceChannel, feed: ChannelFeed, readPost?: typeof normalizeCommunityPost) => {
  const { home, ownShelfVideos, otherShelfVideos, next } = channelHome(feed.current_tab?.content?.contents, channel.id, readPost)
  const ownCandidates = [...(home.featured ? [home.featured] : []), ...ownShelfVideos]
  const featured = new Map<string, SourceChannel>()
  for (const shelf of home.shelves) {
    for (const creator of shelf.channels) {
      if (creator.id !== channel.id && !featured.has(creator.id)) featured.set(creator.id, creator)
    }
  }
  return {
    home,
    next,
    featuredChannels: [...featured.values()],
    channel: enrichChannelLive(
      enrichChannelLive(channel, ownCandidates, { allowMissingChannel: true }),
      otherShelfVideos,
    ),
  }
}

// The Videos, Shorts and Live tabs sort by a chip bar rather than the sort menu youtubei.js reads. A bar led by a dropdown
// (the Live tab's) holds the sorts inside the dropdown and filters with the chips after it (Members only, Public).
const tabChips = (feed: ChannelFeed) => {
  const chips = ((feed.memo?.get('ChipView') ?? []) as SortChip[])
    .filter((chip): chip is SortChip & { text: string } => Boolean(chip.text))
  if (!chips[0]?.display_type?.includes('DROP_DOWN')) return { sorts: chips, filters: [], menu: false }
  const sorts = (feed.filter_nodes?.primary_filters ?? []).flatMap((item) => {
    const text = item.title?.toString()
    return text ? [{ text, selected: item.is_selected === true }] : []
  })
  return { sorts, filters: chips.slice(1), menu: sorts.length > 0 }
}

const openChannelTab = async (
  feed: ChannelFeed,
  tab: SourceChannelTab,
  query: string | undefined,
): Promise<ChannelFeed> => {
  if (tab === 'ABOUT' || tab === 'CHANNELS') return feed
  if (tab === 'STORE') return feed.getTabByURL?.('store') ?? feed
  if (tab === 'SEARCH') {
    if (!query || !feed.search) return feed
    return feed.search(query)
  }
  const entry = CHANNEL_TABS.find((candidate) => candidate.tab === tab)
  const open = entry && 'open' in entry ? feed[entry.open] : undefined
  if (typeof open !== 'function') return feed
  // `.call(feed)` rather than `open()`: every one of these is a prototype method that reaches for `this.getTabByURL`.
  return (open as (this: ChannelFeed) => Promise<ChannelFeed>).call(feed)
}

const LIKE_ENDPOINT = {
  LIKE: '/like/like',
  DISLIKE: '/like/dislike',
  INDIFFERENT: '/like/removelike',
} as const satisfies Record<SourceLikeStatus, string>

// a group page reads one feed per channel, and two browses more for each feed that fails; the relay refuses more than
// 20 requests a second from one address
const FEED_INTERVAL_MS = 100

const MAX_PICKER_PAGES = 200

const upstreamCommentSort = (sort: SourceCommentSort | undefined) => sort === 'NEWEST' ? 'NEWEST_FIRST' : 'TOP_COMMENTS'

const requireSignIn = (client: { session: { logged_in: boolean } }, action: string) => {
  if (!client.session.logged_in) throw new Error(`youtube: sign in to ${action}`)
}

let postParsersInstalled = false

const attachMembersOnlyFields = (
  target: { is_members_only?: boolean, members_only_label?: string },
  data: unknown,
) => {
  const info = extractRawPostMembersOnly(data as Parameters<typeof extractRawPostMembersOnly>[0])
  if (!info) return
  target.is_members_only = true
  if (info.label) target.members_only_label = info.label
}

export const installPostMembersOnlyParsers = () => {
  if (postParsersInstalled) return
  postParsersInstalled = true

  class MembersAwareBackstagePost extends YTNodes.BackstagePost {
    static override type = 'BackstagePost'
    is_members_only?: boolean
    members_only_label?: string

    constructor(data: ConstructorParameters<typeof YTNodes.BackstagePost>[0]) {
      super(data)
      attachMembersOnlyFields(this, data)
    }
  }

  class MembersAwarePost extends YTNodes.Post {
    static override type = 'Post'
    is_members_only?: boolean
    members_only_label?: string

    constructor(data: ConstructorParameters<typeof YTNodes.Post>[0]) {
      super(data)
      attachMembersOnlyFields(this, data)
    }
  }

  class MembersAwareSharedPost extends YTNodes.SharedPost {
    static override type = 'SharedPost'
    is_members_only?: boolean
    members_only_label?: string

    constructor(data: ConstructorParameters<typeof YTNodes.SharedPost>[0]) {
      super(data)
      // youtubei.js leaves the sharer's picture out of its author
      this.author.thumbnails = this.thumbnail
      attachMembersOnlyFields(this, data)
      const original = this.original_post as { is_members_only?: boolean, members_only_label?: string } | undefined
      if (!this.is_members_only && original?.is_members_only) {
        this.is_members_only = true
        if (original.members_only_label) this.members_only_label = original.members_only_label
      }
    }
  }

  Parser.addRuntimeParser('BackstagePost', MembersAwareBackstagePost as never)
  Parser.addRuntimeParser('Post', MembersAwarePost as never)
  Parser.addRuntimeParser('SharedPost', MembersAwareSharedPost as never)
}

installPostMembersOnlyParsers()
// the header of the News topic where YouTube does not have it, as in South Korea, which youtubei.js takes for no channel's
Parser.addRuntimeParser('FeedTabbedHeader', YTNodes.InteractiveTabbedHeader as never)

// a row of the list beside the player, with what youtubei.js leaves out of it: the still's overlays, one of which marks
// a live stream, and the dialog that its names open where several channels made the video
class PanelVideo extends YTNodes.PlaylistPanelVideo {
  static override type = 'PlaylistPanelVideo'
  channel: Misc.Author
  thumbnail_overlays: unknown

  constructor(data: ConstructorParameters<typeof YTNodes.PlaylistPanelVideo>[0]) {
    super(data)
    this.channel = new Misc.Author(data.longBylineText)
    this.thumbnail_overlays = Parser.parseArray(data.thumbnailOverlays)
  }
}
Parser.addRuntimeParser('PlaylistPanelVideo', PanelVideo as never)

// the watch page, with how many videos its playlist has, which youtubei.js leaves out
class WatchResults extends YTNodes.TwoColumnWatchNextResults {
  static override type = 'TwoColumnWatchNextResults'

  constructor(data: ConstructorParameters<typeof YTNodes.TwoColumnWatchNextResults>[0]) {
    super(data)
    if (this.playlist) Object.assign(this.playlist, { total_videos: data.playlist.playlist.totalVideos })
  }
}
Parser.addRuntimeParser('TwoColumnWatchNextResults', WatchResults as never)

export const createYoutubeSource = (
  { fetch, anonymousFetch = fetch, createClient, signedIn, ownSession, homeSeen, onShortsSeed }: YoutubeSourceOptions,
): Source => {
  installPostMembersOnlyParsers()
  const client = createClient?.() ?? Innertube.create({ fetch, lang: INTERFACE_LANGUAGE, retrieve_player: false }) as unknown as Promise<YoutubeClient>
  const directoryContinuations = createContinuations<SourceSubscriptionDirectory>()
  const directoryPage = (feed: ChannelsFeed): SourceSubscriptionDirectory => {
    const channels = new Map<string, SourceChannel>()
    for (const node of feed.channels ?? []) {
      const channel = normalizeFeedChannel(node)
      if (channel && !channels.has(channel.id)) channels.set(channel.id, channel)
    }
    const items = [...channels.values()]
    if (!feed.has_continuation) return { items }
    if (!feed.getContinuation) throw new Error('youtube: missing subscription directory continuation')
    const cursor = directoryContinuations.register('directory', async () => directoryPage(await feed.getContinuation!()))
    return { items, cursor }
  }

  const subscriptionDirectory = async (cursor?: string) => {
    const active = await client
    requireSignIn(active, 'see your subscriptions')
    return cursor
      ? directoryContinuations.resolve('directory', cursor)
      : directoryPage(await active.getChannelsFeed())
  }

  const videoContinuations = createContinuations<SourceVideoPage>()
  const relatedContinuations = createContinuations<SourceVideoPage>()
  const sectionContinuations = createContinuations<SourceSectionedVideoPage>()
  const commentContinuations = createContinuations<SourceCommentPage>()
  const playlistContinuations = createContinuations<SourcePlaylistPage>()
  const playlistListContinuations = createContinuations<SourcePlaylistListPage>()
  const searchContinuations = createContinuations<SourceSearchPage>()
  const hashtagContinuations = createContinuations<SourceHashtagPage>()
  const homeContinuations = createContinuations<SourceHomePage>()
  // Home filter tokens rotate per getHomeFeed() response, so remember each chip's owning feed instead of re-fetching Home to match the id.
  const homeFilters = new Map<string, { feed: HomeFeedResponse, filter: FilterChip, chips: SourceFeedChip[] }>()
  let homeFiltersSignedIn = signedIn?.()
  let lastHomeBatchIds: string[] = []
  const rememberHomeFilters = (feed: HomeFeedResponse, raw: FilterChip[], chips: SourceFeedChip[]) => {
    for (const candidate of raw) {
      const id = chipId(candidate)
      if (!id) continue
      homeFilters.delete(id)
      homeFilters.set(id, { feed, filter: candidate, chips })
      while (homeFilters.size > HOME_FILTER_LIMIT) {
        const oldest = homeFilters.keys().next().value
        if (oldest === undefined) break
        homeFilters.delete(oldest)
      }
    }
  }
  const shortsContinuations = createContinuations<SourceShortsPage>()
  const postContinuations = createContinuations<SourcePostPage>()
  const communityContinuations = createContinuations<SourceCommunityPage>()
  const commentActions = createActionRegistry<CommentActions>(
    'youtube:comment',
    'youtube: this comment is no longer available, reload the page and try again',
    rebuiltActions,
  )
  const postActions = createActionRegistry<PostActionTokens>(
    'youtube:post',
    'youtube: this post is no longer available, reload the page and try again',
    rebuiltPostActions,
  )
  const notificationContinuations = createContinuations<SourceNotificationPage>()
  const notificationTargets = new Map<string, NotificationIdentity>()
  const liveChatContinuations = createContinuations<SourceLiveChatPage>()
  const accountSettingActions = createActionRegistry<AccountSettingAction>(
    'youtube:account-setting',
    'youtube: this setting expired, reload the settings page and try again',
  )
  const paceFeed = createPacer(FEED_INTERVAL_MS)
  const VIDEO_DESCRIPTION_TTL_MS = 15 * 60_000
  const VIDEO_DESCRIPTION_CACHE_MAX = 500
  const paceDescription = createPacer(150)
  const videoDescriptions = new Map<string, { at: number, text: string }>()
  const cacheVideoDescription = (id: string, text: string) => {
    if (videoDescriptions.size >= VIDEO_DESCRIPTION_CACHE_MAX && !videoDescriptions.has(id)) {
      const oldest = videoDescriptions.keys().next().value
      if (oldest !== undefined) videoDescriptions.delete(oldest)
    }
    videoDescriptions.set(id, { at: Date.now(), text })
  }

  const liveChat = createLiveChatManager({
    getClient: () => client,
    requireSignIn,
    continuations: liveChatContinuations,
  })

  const safeDecodeParam = (value: string) => {
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }

  // the token that starts each view of a video's replay at any point: /next names TOP's, and every first page's header both
  const chatReplayViews = new Map<string, { TOP: string, ALL?: string }>()
  const chatReplayContinuations = createContinuations<SourceLiveChatPage>()

  const chatReplayPage = async (videoId: string, token: string, offsetMs: number): Promise<SourceLiveChatPage> => {
    const response = await (await client).actions.execute('live_chat/get_live_chat_replay', {
      continuation: token,
      currentPlayerState: { playerOffsetMs: String(Math.max(0, Math.round(offsetMs))) },
      parse: true,
    }) as LiveChatReplayResponse
    const contents = response.continuation_contents
    // in youtube.com's order, which is also how youtubei.js's own applyFilter tells them apart
    const [top, all] = (contents?.header?.view_selector?.sub_menu_items ?? []).map((item) => item.continuation)
    if (top) chatReplayViews.set(videoId, { TOP: top, ALL: all })
    const items = (contents?.actions ?? []).flatMap((replay) => {
      const at = Number(replay.video_offset_time_msec)
      return (replay.actions ?? []).flatMap((action) => {
        const message = action.type === 'AddChatItemAction' ? normalizeLiveChatMessage(action.item) : undefined
        // the opening notice and the placeholders of removed lines carry no author
        return message?.author && Number.isFinite(at) ? [{ ...message, offsetMs: at }] : []
      })
    })
    const page: SourceLiveChatPage = { items }
    const next = contents?.continuation?.token
    if (next) {
      const reached = items.at(-1)?.offsetMs ?? offsetMs
      page.cursor = chatReplayContinuations.register(`replay:${videoId}`, () => chatReplayPage(videoId, next, reached))
    }
    return page
  }

  // Short-lived rather than permanent, and dropped on a subscription write: the header carries subscribe state, and a kept browse would serve the pre-write value.
  // Memoizes one browse per channel: every tab switch used to re-browse it, with About and Community each browsing a SECOND time, and that burst of overlapping POSTs to /browse is what surfaced as an intermittent 405 from the endpoint.
  const CHANNEL_TTL_MS = 60_000
  const channelFetches = new Map<string, { at: number, result: Promise<ChannelFeed> }>()

  const resolveChannelPath = async (path: string) => {
    const active = await client
    const resolve = async (url: string) => {
      const endpoint = await active.resolveURL(url).catch((error: unknown) => {
        // youtubei.js names only the status of a failed request
        throw error instanceof Error && error.message.endsWith('status code 404') ? new Error(CHANNEL_NOT_FOUND, { cause: error }) : error
      })
      return (endpoint as { payload?: { browseId?: string, url?: string } }).payload
    }
    const found = await resolve(`https://www.youtube.com/${path}`)
    // about one well-known handle in fifteen (@CNN, @Minecraft) answers with the channel's older address, which then names the channel (2026-12-25)
    const browseId = found?.browseId ?? (found?.url ? (await resolve(found.url))?.browseId : undefined)
    if (!browseId) throw new Error(`youtube: /${path} does not resolve to a channel`)
    return browseId
  }

  const fetchChannel = async (id: string) => {
    const cached = channelFetches.get(id)
    if (cached && Date.now() - cached.at < CHANNEL_TTL_MS) return cached.result
    const result = CHANNEL_PATH.test(id)
      ? resolveChannelPath(id).then((browseId) => (client).then((active) => active.getChannel(browseId)))
      : (await client).getChannel(id)
    channelFetches.set(id, { at: Date.now(), result })
    void result.catch(() => {
      if (channelFetches.get(id)?.result === result) channelFetches.delete(id)
    })
    return result
  }

  const videosNow = async (ids: readonly string[]): Promise<SourceVideo[]> => {
    const { actions } = await client
    const { data } = await actions.execute(MAKE_VIDEO_LIST, { videoId: ids[0], params: encodeVideoListParams([...ids, NO_SHORT]) })
    const { contents_memo: memo } = await actions.execute(VIDEO_LIST_ROWS, { browseId: `VL${madeListId(data)}`, parse: true })
    return (memo?.get('LockupView') ?? []).flatMap((node) => normalizeLockupVideo(node) ?? []).filter(({ id }) => ids.includes(id))
  }

  // YouTube's feed server answers 404 to every feed for hours at a time (public reports since 2025-12), so the Videos
  // tab stands in, dated only as finely as its '6d ago'
  const tabUploads = async (channelId: string): Promise<SourceVideo[]> => {
    const result = await paceFeed(() => fetchChannel(channelId))
    if (result.has_videos !== true) return []
    const tab = await paceFeed(() => openChannelTab(result, 'VIDEOS', undefined))
    const now = Date.now()
    return pageItems(tab, { own: true }).map((video) => {
      const views = approximateCount(video.viewCount)
      return { ...video, viewCount: views === undefined ? undefined : String(views), publishedAt: timeFromAgo(video.publishedText, now) }
    })
  }

  type CommunityMeta = { channelId?: string, title?: string, avatar?: string, sortOptions: string[], appliedSort?: string }
  const channels = new Map<string, SourceChannel>()
  const channelPages = new Map<string, Omit<SourceChannelPage, 'channel' | 'videos'>>()
  const communityMeta = new Map<string, CommunityMeta>()
  const rememberChannelPage = (kind: string, pageMeta: Omit<SourceChannelPage, 'channel' | 'videos'>) => {
    channelPages.delete(kind)
    channelPages.set(kind, pageMeta)
    while (channelPages.size > CONTINUATION_LIMIT) {
      const oldest = channelPages.keys().next().value
      if (oldest === undefined) break
      channelPages.delete(oldest)
    }
  }
  const rememberCommunityMeta = (kind: string, meta: CommunityMeta) => {
    communityMeta.delete(kind)
    communityMeta.set(kind, meta)
    while (communityMeta.size > CONTINUATION_LIMIT) {
      const oldest = communityMeta.keys().next().value
      if (oldest === undefined) break
      communityMeta.delete(oldest)
    }
  }
  // keyed by what the page was opened with, so one channel can sit under its UC id and a handle at once
  const updateChannel = (channelId: string, change: Partial<SourceChannel>) => {
    for (const [key, channel] of channels) {
      if (channel.id === channelId) channels.set(key, { ...channel, ...change })
    }
  }
  const knownPlaylists = new Map<string, SourcePlaylist>()

  const extractHomePage = (feed: Feed): SourceHomePage => {
    const { shelves: newsShelves, excludedIds } = homeNewsShelves(feed)
    return {
      playlists: pagePlaylists(feed),
      newsShelves,
      items: pageItems(feed, { includeShorts: false, excludeIds: excludedIds }),
      shorts: shortsItems(feed),
    }
  }

  const homePage = (kind: string, feed: Feed): SourceHomePage => {
    const result = extractHomePage(feed)
    if (feed.has_continuation) {
      result.cursor = homeContinuations.register(kind, async () => homePage(kind, await feed.getContinuation()))
    }
    return result
  }

  const page = (kind: string, feed: Feed, { own = false } = {}): SourceVideoPage => {
    const result: SourceVideoPage = { items: pageItems(feed, { own }), playlists: pagePlaylists(feed, { own }) }
    if (kind === 'subscriptions') {
      result.posts = feedPosts(feed)
      rememberNotificationTargets(notificationTargets, result)
    }
    if (feed.has_continuation) {
      result.cursor = videoContinuations.register(
        kind,
        async () => {
          try {
            return page(kind, await feed.getContinuation(), { own })
          } catch (error) {
            if (isEmptyContinuationError(error)) return { items: [], playlists: [] }
            throw error
          }
        },
        continuationTail(feedContinuationEndpoint(feed as FeedWithPage)),
      )
    }
    return result
  }

  const browseFeedPage = (kind: string, response: { contents_memo?: Map<string, unknown[]> }): SourceVideoPage => {
    const memo = response.contents_memo
    const seen = new Set<string>()
    const items: SourceVideo[] = []
    for (const node of [
      ...(memo?.get('Video') ?? []),
      ...(memo?.get('GridVideo') ?? []),
      ...(memo?.get('LockupView') ?? []),
    ]) {
      const video = normalizeFeedVideo(node) ?? normalizeLockupVideo(node, { own: true })
      if (video && !seen.has(video.id)) {
        seen.add(video.id)
        items.push(video)
      }
    }
    const continuation = findContinuation(memo?.get('ContinuationItem') ?? [])
    const result: SourceVideoPage = { items, playlists: [] }
    if (continuation) {
      result.cursor = videoContinuations.register(kind, async () => {
        const next = await continuation.call((await client).actions, { parse: true }) as {
          contents_memo?: Map<string, unknown[]>
          continuation_contents_memo?: Map<string, unknown[]>
        }
        return browseFeedPage(kind, { contents_memo: next.continuation_contents_memo ?? next.contents_memo })
      })
    }
    return result
  }

  // Search rows are read off `results` rather than the `videos` getter, which emits only videos and would drop channel and playlist hits.
  const searchPage = (kind: string, feed: SearchFeed, unwatchedChip: boolean): SourceSearchPage => {
    const rawResults = [...(feed.results ?? [])]
    const results: SourceSearchResult[] = []
    const seen = new Set<string>()
    for (const node of rawResults) {
      const video = normalizeFeedVideo(node) ?? normalizeLockupVideo(node)
      if (video) {
        if (seen.has(`video:${video.id}`)) continue
        seen.add(`video:${video.id}`)
        results.push({ ...video, kind: 'video' })
        continue
      }
      const playlist = normalizePlaylistLockup(node) ?? normalizeGridPlaylist(node)
      if (playlist) {
        if (seen.has(`playlist:${playlist.id}`)) continue
        seen.add(`playlist:${playlist.id}`)
        results.push({ ...playlist, kind: 'playlist' })
        continue
      }
      const channel = normalizeSearchChannel(node) ?? normalizeChannelLockup(node, feed.page?.entity_mutations)
      if (channel) {
        if (seen.has(`channel:${channel.id}`)) continue
        seen.add(`channel:${channel.id}`)
        results.push({ ...channel, kind: 'channel' })
        continue
      }
      const card = normalizeSearchCard(node, feed.page?.entity_mutations)
      if (card) {
        results.push({ ...card, kind: 'card' })
        continue
      }
      const shelf = normalizeSearchShelf(node)
      if (shelf) results.push({ ...shelf, kind: 'shelf' })
    }
    const knownChannels = new Map<string, Pick<SourceChannel, 'avatar' | 'isVerified' | 'isVerifiedArtist'>>()
    const rememberChannelMeta = (entry: SourceChannel | undefined) => {
      if (!entry?.id) return
      const existing = knownChannels.get(entry.id)
      const avatar = existing?.avatar ?? entry.avatar
      const isVerified = existing?.isVerified || entry.isVerified || undefined
      const isVerifiedArtist = existing?.isVerifiedArtist || entry.isVerifiedArtist || undefined
      if (avatar || isVerified || isVerifiedArtist) {
        knownChannels.set(entry.id, { avatar, isVerified, isVerifiedArtist })
      }
    }
    for (const cached of channels.values()) rememberChannelMeta(cached)
    for (const row of results) {
      if (row.kind === 'channel') rememberChannelMeta(row)
      else if (row.kind === 'video') {
        rememberChannelMeta(row.channel)
        for (const collaborator of row.collaborators ?? []) rememberChannelMeta(collaborator)
      } else if (row.kind === 'playlist') rememberChannelMeta(row.channel)
      else if (row.kind === 'card') {
        rememberChannelMeta(row.channel)
        for (const video of row.videos) {
          rememberChannelMeta(video.channel)
          for (const collaborator of video.collaborators ?? []) rememberChannelMeta(collaborator)
        }
      } else if (row.kind === 'shelf') {
        for (const video of row.videos) {
          rememberChannelMeta(video.channel)
          for (const collaborator of video.collaborators ?? []) rememberChannelMeta(collaborator)
        }
      }
    }
    const hydrateChannel = (entry: SourceChannel | undefined): SourceChannel | undefined => {
      if (!entry) return undefined
      const known = knownChannels.get(entry.id)
      if (!known) return entry
      const avatar = entry.avatar ?? known.avatar
      const isVerified = entry.isVerified === true || known.isVerified === true ? true : entry.isVerified
      const isVerifiedArtist = entry.isVerifiedArtist === true || known.isVerifiedArtist === true ? true : entry.isVerifiedArtist
      if (avatar === entry.avatar && isVerified === entry.isVerified && isVerifiedArtist === entry.isVerifiedArtist) {
        return entry
      }
      return {
        ...entry,
        ...(avatar ? { avatar } : {}),
        ...(isVerified ? { isVerified } : {}),
        ...(isVerifiedArtist ? { isVerifiedArtist } : {}),
      }
    }
    const hydrateVideo = <T extends SourceVideo>(video: T): T => {
      const nextChannel = hydrateChannel(video.channel)
      let collaboratorsChanged = false
      const nextCollaborators = video.collaborators?.map((collaborator) => {
        const next = hydrateChannel(collaborator)!
        if (next !== collaborator) collaboratorsChanged = true
        return next
      })
      if (nextChannel === video.channel && !collaboratorsChanged) return video
      return {
        ...video,
        channel: nextChannel,
        ...(nextCollaborators ? { collaborators: nextCollaborators } : {}),
      }
    }
    const hydrateVideoList = <T extends SourceVideo>(videos: T[]): T[] => {
      let changed = false
      const mapped = videos.map((video) => {
        const next = hydrateVideo(video)
        if (next !== video) changed = true
        return next
      })
      return changed ? mapped : videos
    }
    for (let i = 0; i < results.length; i++) {
      const row = results[i]!
      if (row.kind === 'video') {
        const next = hydrateVideo(row)
        if (next !== row) results[i] = next
      } else if (row.kind === 'playlist' && row.channel) {
        const nextChannel = hydrateChannel(row.channel)
        if (nextChannel && nextChannel !== row.channel) {
          results[i] = { ...row, channel: nextChannel }
        }
      } else if (row.kind === 'card') {
        const nextChannel = hydrateChannel(row.channel) ?? row.channel
        const nextVideos = hydrateVideoList(row.videos)
        if (nextChannel !== row.channel || nextVideos !== row.videos) {
          results[i] = { ...row, channel: nextChannel, videos: nextVideos }
        }
      } else if (row.kind === 'shelf') {
        const nextVideos = hydrateVideoList(row.videos)
        if (nextVideos !== row.videos) {
          results[i] = { ...row, videos: nextVideos }
        }
      }
    }
    const correction = normalizeSearchCorrection(rawResults)
    const emptyNotice = results.length === 0 ? normalizeSearchEmptyNotice(rawResults, feed.page?.contents_memo) : undefined
    const result: SourceSearchPage = {
      results,
      help: normalizeSearchHelp(rawResults),
      topic: normalizeSearchTopic(feed.watch_card),
      ...(correction ? { correction } : {}),
      ...(emptyNotice ? { emptyNotice } : {}),
      refinements: feed.refinements ?? [],
      estimatedResults: feed.estimated_results,
      unwatchedChip,
    }
    if (feed.has_continuation) {
      result.cursor = searchContinuations.register(
        kind,
        async () => searchPage(kind, await feed.getContinuation() as SearchFeed, unwatchedChip),
      )
    }
    return result
  }

  type ParsedSearchResponse = {
    contents_memo?: Map<string, unknown[]>
    on_response_received_commands_memo?: Map<string, unknown[]>
    header?: { item?: () => { chip_bar?: { chips?: SearchChip[] } } }
    refinements?: string[]
    estimated_results?: number
    entity_mutations?: EntityMutation[]
  }

  const parsedSearchFeed = (activeClient: YoutubeClient, raw: unknown): SearchFeed => {
    const response = raw as ParsedSearchResponse
    const memo = response.contents_memo ?? response.on_response_received_commands_memo
    const sections = (memo?.get('ItemSection') ?? []) as { contents?: unknown[] }[]
    const continuation = findContinuation(memo?.get('ContinuationItem') ?? [])
    const headerItem = response.header?.item?.()
    return {
      videos: [],
      results: sections.flatMap((section) => section.contents ?? []),
      refinements: response.refinements ?? [],
      estimated_results: response.estimated_results,
      watch_card: memo?.get('UniversalWatchCard')?.[0],
      header: headerItem,
      page: { entity_mutations: response.entity_mutations, contents_memo: memo },
      has_continuation: continuation !== undefined,
      getContinuation: async () => parsedSearchFeed(activeClient, await continuation!.call(activeClient.actions, { parse: true })),
      applyRefinement: async (chip) => {
        if (!chip.endpoint?.call) return parsedSearchFeed(activeClient, response)
        return parsedSearchFeed(activeClient, await chip.endpoint.call(activeClient.actions, { parse: true }))
      },
    }
  }

  const hashtagHeader = (headerNode: unknown, fallbackTag: string) => {
    const item = (headerNode as { item?: () => unknown } | undefined)?.item?.() as {
      type?: string
      page_title?: string
      hashtag?: unknown
      hashtag_info?: unknown
      content?: {
        title?: { text?: unknown }
        metadata?: { metadata_rows?: { metadata_parts?: { text?: unknown }[] }[] }
      }
    } | undefined
    if (!item) return { title: `#${fallbackTag}` }
    if (item.type === 'HashtagHeader') {
      return {
        title: text(item.hashtag) ?? `#${fallbackTag}`,
        stats: text(item.hashtag_info),
      }
    }
    const stats = (item.content?.metadata?.metadata_rows ?? [])
      .flatMap((row) => (row.metadata_parts ?? []).map((part) => text(part.text)).filter((value): value is string => Boolean(value)))
      .join(' • ')
    return {
      title: item.page_title ?? text(item.content?.title?.text) ?? `#${fallbackTag}`,
      stats: stats || undefined,
    }
  }

  const continuationMemo = (response: ContinuationResponse) =>
    (response.on_response_received_actions_memo?.size ? response.on_response_received_actions_memo : undefined)
    ?? response.on_response_received_endpoints_memo

  const hashtagPage = (
    kind: string,
    meta: { tag: string, title: string, stats?: string, tab: SourceHashtagTab, availableTabs: SourceHashtagTab[] },
    memo: Map<string, unknown[]> | undefined,
  ): SourceHashtagPage => {
    const feed = { videos: memo?.get('Video') ?? [], memo }
    const result: SourceHashtagPage = {
      ...meta,
      items: meta.tab === 'SHORTS' ? shortsItems(feed) : pageItems(feed),
    }
    const next = findContinuation(memo?.get('ContinuationItem') ?? [])
    if (next) {
      const load = async () => {
        const continuation = await next.call((await client).actions, { parse: true }) as ContinuationResponse
        return hashtagPage(kind, meta, continuationMemo(continuation))
      }
      result.cursor = hashtagContinuations.register(kind, async () => {
        const page = await load()
        if (page.items.length > 0 || page.cursor) return page
        // for up to 0.8 s after a hashtag's first page YouTube answers the next one with nothing (measured 2026-12-26)
        await new Promise((resolve) => { setTimeout(resolve, 1_000) })
        return load()
      })
    }
    return result
  }

  type NotificationEndpoint = EndpointNode & {
    type?: string
    name?: string
    payload?: Record<string, unknown>
    metadata?: { api_url?: unknown, apiUrl?: unknown }
    commands?: NotificationEndpoint[]
    command?: {
      getApiPath?: () => string
      buildRequest?: () => Record<string, unknown>
      commands?: { getApiPath?: () => string, buildRequest?: () => Record<string, unknown> }[]
    }
  }

  const notificationClicks = new Map<string, NotificationEndpoint>()
  const notificationDismissals = new Map<string, NotificationEndpoint>()

  const REJECT_DISMISS_ICONS = new Set(['NOTIFICATIONS_OFF', 'BELL_OFF', 'MUTE', 'VOLUME_OFF', 'UNSUBSCRIBE'])
  const HIDE_DISMISS_ICONS = new Set(['HIDE', 'EYE_OFF', 'VISIBILITY_OFF', 'NOT_INTERESTED', 'REMOVE_CIRCLE_OUTLINE', 'DO_NOT_DISTURB', 'CLOSE'])

  const endpointApiUrl = (endpoint?: {
    metadata?: { api_url?: unknown, apiUrl?: unknown }
    commandMetadata?: { webCommandMetadata?: { apiUrl?: unknown } }
  }): string => {
    const raw = endpoint?.metadata?.api_url ?? endpoint?.metadata?.apiUrl ?? endpoint?.commandMetadata?.webCommandMetadata?.apiUrl
    return typeof raw === 'string' ? raw : ''
  }

  const isRejectedRawCommand = (value: unknown, seen = new Set<unknown>()): boolean => {
    if (!value || typeof value !== 'object' || seen.has(value)) return false
    seen.add(value)
    if (Array.isArray(value)) return value.some(entry => isRejectedRawCommand(entry, seen))
    const obj = value as Record<string, unknown>
    const apiUrl = endpointApiUrl(obj as NotificationEndpoint)
    if (apiUrl.includes('modify_channel_preference') || apiUrl.includes('notification/opt_out')) return true
    if (obj.name === 'modifyChannelNotificationPreferenceEndpoint' || obj.name === 'notificationOptOutEndpoint') return true
    if ('modifyChannelNotificationPreferenceEndpoint' in obj || 'notificationOptOutEndpoint' in obj) return true
    const payload = obj.payload as Record<string, unknown> | undefined
    if (payload && ('serializedOptOut' in payload || 'undo' in payload)) return true
    for (const key of ['commands', 'innertubeCommand', 'serviceEndpoint', 'commandExecutorCommand', 'serialCommand', 'parallelCommand'] as const) {
      if (isRejectedRawCommand(obj[key], seen)) return true
    }
    if (payload && isRejectedRawCommand(payload.commands, seen)) return true
    return false
  }

  const isRejectedNotificationEndpoint = (endpoint?: NotificationEndpoint): boolean => isRejectedRawCommand(endpoint)

  const readInteractionToken = (payload: unknown): string | undefined => {
    if (!payload || typeof payload !== 'object') return undefined
    const obj = payload as Record<string, unknown>
    if ('serializedOptOut' in obj || 'undo' in obj) return undefined
    const raw = obj.serializedRecordNotificationInteractionsRequest ?? obj.serializedInteractionsRequest
    return typeof raw === 'string' && raw.length > 0 ? raw : undefined
  }

  // YouTube Web sends serializedInteractionsRequest in recordNotificationInteractionsEndpoint payloads, while
  // POST /youtubei/v1/notification/record_interactions requires serializedRecordNotificationInteractionsRequest
  // with client UI fields (like actions) omitted. Also unwrap raw CommandExecutorCommand payloads that youtubei.js
  // drops from parsed command.commands.
  const extractRecordInteractionsTokens = (value: unknown, seen = new Set<unknown>(), out: string[] = []): string[] => {
    if (!value || typeof value !== 'object' || seen.has(value)) return out
    seen.add(value)
    if (Array.isArray(value)) {
      for (const entry of value) extractRecordInteractionsTokens(entry, seen, out)
      return out
    }
    const obj = value as Record<string, unknown>
    const direct = readInteractionToken(obj.recordNotificationInteractionsEndpoint)
    if (direct && !out.includes(direct)) out.push(direct)

    const apiUrl = endpointApiUrl(obj as NotificationEndpoint)
    if (obj.name === 'recordNotificationInteractionsEndpoint' || apiUrl.includes('notification/record_interactions')) {
      const fromPayload = readInteractionToken(obj.payload)
      if (fromPayload && !out.includes(fromPayload)) out.push(fromPayload)
    }

    const payload = obj.payload as Record<string, unknown> | undefined
    for (const nested of [
      obj.commands,
      payload?.commands,
      obj.commandExecutorCommand,
      obj.serialCommand,
      obj.parallelCommand,
      obj.innertubeCommand,
      obj.serviceEndpoint,
    ]) {
      extractRecordInteractionsTokens(nested, seen, out)
    }
    const cmd = obj.command as { commands?: unknown } | undefined
    if (cmd && typeof cmd === 'object') extractRecordInteractionsTokens(cmd.commands, seen, out)
    return out
  }

  const isNotificationInteractionEndpoint = (endpoint?: NotificationEndpoint): boolean => {
    if (!endpoint || isRejectedNotificationEndpoint(endpoint)) return false
    if (extractRecordInteractionsTokens(endpoint).length > 0) return true
    if (endpointApiUrl(endpoint).includes('notification/record_interactions')) return true
    if (endpoint.name === 'recordNotificationInteractionsEndpoint') return true
    if (endpoint.commands?.some(child => isNotificationInteractionEndpoint(child))) return true
    return Boolean(endpoint.command?.commands?.some(sub => typeof sub.getApiPath === 'function' && sub.getApiPath().includes('notification/record_interactions')))
  }

  const invokeNotificationEndpoint = async (actions: YoutubeClient['actions'], endpoint: NotificationEndpoint): Promise<void> => {
    if (isRejectedNotificationEndpoint(endpoint)) return
    const interactionTokens = extractRecordInteractionsTokens(endpoint)
    const subcommands = endpoint.command?.commands
    let ranAction = false
    if (Array.isArray(subcommands) && subcommands.length > 0) {
      for (const sub of subcommands) {
        if (typeof sub?.getApiPath !== 'function') continue
        const path = sub.getApiPath()
        if (interactionTokens.length > 0 && path.includes('notification/record_interactions')) continue
        await actions.execute(path, sub.buildRequest?.() ?? {})
        ranAction = true
      }
    }
    for (const token of interactionTokens) {
      await actions.execute('notification/record_interactions', {
        serializedRecordNotificationInteractionsRequest: token,
      })
      ranAction = true
    }
    if (ranAction) return
    if (Array.isArray(endpoint.commands) && endpoint.commands.length > 0) {
      for (const child of endpoint.commands) await invokeNotificationEndpoint(actions, child)
      return
    }
    if (endpoint.command && typeof endpoint.command.getApiPath === 'function') {
      await endpoint.call(actions)
      return
    }
    const apiUrl = endpointApiUrl(endpoint)
    if (apiUrl) {
      if (apiUrl.includes('notification/record_interactions')) {
        // Real NavigationEndpoints without an extractable serializedInteractionsRequest must not POST unknown keys.
        if (endpoint.type === 'NavigationEndpoint') return
        await endpoint.call(actions)
        return
      }
      if (endpoint.command) {
        const path = apiUrl.replace(/^\/?(?:youtubei\/v1\/)?/, '')
        await actions.execute(path, endpoint.payload ?? {})
        return
      }
      await endpoint.call(actions)
      return
    }
    if (endpoint.type === 'NavigationEndpoint') return
    await endpoint.call(actions)
  }

  const notificationDismissEndpoint = (node: unknown): NotificationEndpoint | undefined => {
    type MenuItemNode = {
      text?: unknown
      label?: unknown
      tooltip?: unknown
      icon_type?: unknown
      endpoint?: NotificationEndpoint
    }
    const items = (node as { menu?: { items?: MenuItemNode[] } }).menu?.items
    if (!Array.isArray(items)) return undefined
    let interactionFallback: NotificationEndpoint | undefined
    for (const item of items) {
      const endpoint = item?.endpoint
      if (!endpoint || typeof endpoint.call !== 'function') continue
      if (isRejectedNotificationEndpoint(endpoint)) continue
      const iconType = typeof item.icon_type === 'string' ? item.icon_type.toUpperCase() : ''
      if (REJECT_DISMISS_ICONS.has(iconType)) continue
      const label = [item.text, item.label, item.tooltip]
        .map((part) => (typeof part === 'string' ? part : (part as { text?: string } | undefined)?.text ?? ''))
        .join(' ')
        .trim()
        .toLowerCase()
      if (/\b(turn off|unsubscribe|mute)\b/.test(label)) continue
      if (HIDE_DISMISS_ICONS.has(iconType) || /\b(hide|dismiss|remove)\b/.test(label)) {
        return endpoint
      }
      if (!interactionFallback && label.length > 0 && isNotificationInteractionEndpoint(endpoint)) {
        interactionFallback = endpoint
      }
    }
    return interactionFallback
  }

  const notificationPage = (feed: NotificationsFeed): SourceNotificationPage => {
    const items = [...(feed.contents ?? [])].flatMap((node) => {
      const notification = normalizeNotification(node, notificationTargets)
      if (!notification) return []
      const click = (node as { record_click_endpoint?: EndpointNode }).record_click_endpoint
      if (click) notificationClicks.set(notification.id, click)
      const dismiss = notificationDismissEndpoint(node)
      if (dismiss) notificationDismissals.set(notification.id, dismiss)
      return [notification]
    })
    const result: SourceNotificationPage = { items }
    const memo = feed.page?.actions_memo
    const hasContinuation = memo && typeof memo.get === 'function'
      ? (memo.get('ContinuationItem')?.length ?? 0) > 0
      : items.length > 0 && typeof feed.getContinuation === 'function'
    if (hasContinuation) {
      result.cursor = notificationContinuations.register(
        'notifications',
        async () => {
          try {
            return notificationPage(await feed.getContinuation())
          } catch (error) {
            if (error instanceof Error && /Continuation not found/i.test(error.message)) {
              return { items: [] }
            }
            throw error
          }
        },
      )
    }
    return result
  }

  const relatedPage = (kind: string, memo: Map<string, unknown[]> | undefined): SourceVideoPage => {
    const seen = new Set<string>()
    const items: SourceVideo[] = []
    const add = (video: SourceVideo | undefined) => {
      if (video && !seen.has(video.id)) {
        seen.add(video.id)
        items.push(video)
      }
    }
    for (const node of memo?.get('CompactVideo') ?? []) add(normalizeFeedVideo(node))
    for (const node of memo?.get('LockupView') ?? []) add(normalizeLockupVideo(node))
    const result: SourceVideoPage = { items, playlists: [] }
    const next = findContinuation(memo?.get('ContinuationItem') ?? [])
    if (next) result.cursor = registerRelated(kind.replace(/^related:/, ''), next)
    return result
  }

  // The reel sequence PAGES BY MUTATION: getWatchNextContinuation() overwrites watch_next_feed on the same object and returns `this`.
  const shortsPage = (info: ShortsSequence, seed?: SourceShort): SourceShortsPage => {
    const seen = new Set<string>()
    const items: SourceShort[] = []
    const add = (short: SourceShort | undefined) => {
      if (short && !seen.has(short.id)) {
        seen.add(short.id)
        items.push(short)
      }
    }
    // The seed's still comes off basic_info, the 16:9 letterboxed frame; when the sequence also lists the seed it carries the true portrait frame.
    const own = (info.watch_next_feed ?? []).find((entry) => entry.payload?.videoId === seed?.id)
    add(seed && { ...seed, poster: normalizeReelEntry(own ?? {})?.poster ?? seed.poster })
    for (const entry of info.watch_next_feed ?? []) add(normalizeReelEntry(entry))
    const result: SourceShortsPage = { items }
    if (info.wn_has_continuation) {
      result.cursor = shortsContinuations.register('shorts', async () => {
        return shortsPage(await info.getWatchNextContinuation())
      })
    }
    return result
  }

  // An anonymous home carries no shorts, so a signed-out pager starts where youtube.com's own guide entry does: a reel watch with no video, which upstream answers with one.
  const seedShort = async (active: YoutubeClient) => {
    if (active.session.logged_in) {
      const seed = shortsItems(await active.getHomeFeed())[0]?.id
      if (seed) return seed
    }
    const reel = await active.actions.execute('/reel/reel_item_watch', SEEDLESS_REEL)
    return reel.data?.replacementEndpoint?.reelWatchEndpoint?.videoId
  }

  const registerRelated = (videoId: string, endpoint: EndpointNode): string => {
    const kind = `related:${videoId}`
    return relatedContinuations.register(kind, async () => {
      const response = await endpoint.call((await client).actions, { parse: true }) as ContinuationResponse
      return relatedPage(kind, continuationMemo(response))
    })
  }

  const withPostActionToken = (post: SourcePost, actions: PostActionTokens | undefined): SourcePost => {
    if (!actions) return post
    return {
      ...post,
      actionsToken: postActions.register(post.id, actions, post.likeStatus, postActionsTail(post.id, actions, post.likeStatus)),
    }
  }

  const buildCommunityPage = (
    kind: string,
    meta: { channelId?: string, title?: string, avatar?: string, sortOptions: string[], appliedSort?: string },
    parsedPosts: ParsedCommunityPost[],
    continuationToken?: string,
  ): SourceCommunityPage => {
    rememberCommunityMeta(kind, meta)
    const posts: SourcePostPage = {
      items: parsedPosts.map(({ post, actions }) => withPostActionToken(post, actions)),
    }
    const result: SourceCommunityPage = {
      available: true,
      ...(meta.channelId ? { channelId: meta.channelId } : {}),
      ...(meta.title ? { title: meta.title } : {}),
      ...(meta.avatar ? { avatar: meta.avatar } : {}),
      sortOptions: meta.sortOptions,
      ...(meta.appliedSort ? { appliedSort: meta.appliedSort } : {}),
      posts,
    }
    if (continuationToken) {
      posts.cursor = communityContinuations.register(
        kind,
        async () => {
          const active = await client
          const next = await active.actions.execute('/browse', { continuation: continuationToken, parse: false })
          const cont = parseCommunityContinuationResponse(next.data, meta.channelId)
          return buildCommunityPage(kind, meta, cont.posts, cont.continuationToken)
        },
        `CONTINUATION_REQUEST_TYPE_BROWSE|${continuationToken}`,
      )
    }
    return result
  }

  const mergeMembersOnly = (post: SourcePost, membersMap: Map<string, string | undefined>): SourcePost => {
    if (!membersMap.has(post.id)) return post
    const label = membersMap.get(post.id)
    return {
      ...post,
      isMembersOnly: true,
      ...(label ? { membersOnlyLabel: label } : {}),
    }
  }

  const readFeedPost = (node: unknown): SourcePost | undefined => {
    const post = normalizeCommunityPost(node)
    if (!post) return undefined
    const shared = readFeedPost((node as SharingNode).original_post)
    return withPostActionToken(shared ? { ...post, shared } : post, extractParsedPostActions(node))
  }

  // youtubei.js lists a shared post in the place of the one that shares it, and that one behind all others
  const feedPosts = (feed: PostsFeed) => {
    const nodes = [...(feed.posts ?? [])] as SharingNode[]
    const sharing = new Map(nodes.flatMap((node) => node.original_post ? [[node.original_post, node]] : []))
    return nodes.filter((node) => !node.original_post).flatMap((node) => readFeedPost(sharing.get(node) ?? node) ?? [])
  }

  const postPage = (kind: string, feed: PostsFeed): SourcePostPage => {
    const result: SourcePostPage = { items: feedPosts(feed) }
    if (feed.has_continuation) {
      result.cursor = postContinuations.register(
        kind,
        async () => {
          try {
            return postPage(kind, await feed.getContinuation() as PostsFeed)
          } catch (error) {
            if (isEmptyContinuationError(error)) return { items: [] }
            throw error
          }
        },
        continuationTail(feedContinuationEndpoint(feed as FeedWithPage)),
      )
    }
    return result
  }

  const sectionedPage = (kind: string, feed: SectionedFeed, includeActions = false): SourceSectionedVideoPage => {
    const sections = (feed.sections ?? []).flatMap((section) => {
      const items = historyVideos(section.contents)
      if (items.length === 0) return []
      return [{ title: text(section.header?.title), items }]
    })
    const result: SourceSectionedVideoPage = {
      sections: sections.length > 0 ? sections : [{ items: pageItems(feed) }],
      ...(includeActions ? extractHistoryActions(feed) : {}),
    }
    if (feed.has_continuation) {
      result.cursor = sectionContinuations.register(
        kind,
        async () => sectionedPage(kind, await feed.getContinuation() as SectionedFeed),
      )
    }
    return result
  }

  const actionsToken = (node: unknown, commentId: string) => {
    const commands = node as CommentActionNode | undefined
    const unlike = commands?.unlike_command
    const actions: CommentActions = {
      like: commands?.like_command,
      dislike: commands?.dislike_command,
      remove: unlike && !isEmptyEndpoint(unlike as ParsedEndpoint) ? unlike : commands?.undislike_command,
      // Resolved through the reply command's DIALOG, mirroring CommentView.reply(): the command endpoint alone opens a dialog instead of posting.
      reply: commands?.reply_command?.dialog?.reply_button?.endpoint,
    }
    if (!actions.like && !actions.dislike && !actions.reply) return undefined
    return commentActions.register(commentId, actions, undefined, actionsTail(commentId, actions))
  }

  const extractCommentNode = (node: unknown): SourceComment | undefined => {
    const thread = node as { comment?: unknown, comment_replies_data?: CommentThreadNode['comment_replies_data'] } | undefined
    if (thread?.comment) {
      const base = normalizeCommentThread(node)
      if (!base) return undefined
      const token = actionsToken(thread.comment, base.id)
      const repliesData = thread.comment_replies_data
      const nestedReplies: SourceComment[] = []
      const seenIds = new Set<string>()
      let continuationEndpoint: EndpointNode | undefined
      for (const item of [...(repliesData?.sub_threads ?? []), ...(repliesData?.contents ?? [])]) {
        const child = extractCommentNode(item)
        if (child) {
          if (!seenIds.has(child.id)) {
            seenIds.add(child.id)
            nestedReplies.push(child)
          }
          continue
        }
        if (!continuationEndpoint) {
          continuationEndpoint = findContinuation([item])
        }
      }
      const repliesCursor = continuationEndpoint
        ? commentContinuations.register(`replies:${base.id}`, async () => {
          const response = await continuationEndpoint.call((await client).actions, { parse: true }) as ContinuationResponse
          return repliesPage(`replies:${base.id}`, response)
        }, continuationTail(continuationEndpoint))
        : undefined
      return {
        ...base,
        actionsToken: token,
        ...(nestedReplies.length > 0 ? { replies: nestedReplies } : {}),
        ...(repliesCursor ? { repliesCursor } : {}),
      }
    }
    const comment = normalizeCommentView(node)
    if (!comment) return undefined
    return { ...comment, actionsToken: actionsToken(node, comment.id) }
  }

  const repliesPage = (kind: string, response: ContinuationResponse): SourceCommentPage => {
    const items: SourceComment[] = []
    let nextEndpoint: EndpointNode | undefined
    if (response.on_response_received_endpoints) {
      for (const action of response.on_response_received_endpoints) {
        for (const entry of action.contents ?? []) {
          const item = extractCommentNode(entry)
          if (item) {
            items.push(item)
            continue
          }
          if (!nextEndpoint) {
            nextEndpoint = findContinuation([entry])
          }
        }
      }
    } else {
      const memo = response.on_response_received_endpoints_memo
      for (const node of memo?.get('CommentView') ?? []) {
        const item = extractCommentNode(node)
        if (item) items.push(item)
      }
      const next = (memo?.get('ContinuationItem') ?? [])[0] as ContinuationNode | undefined
      nextEndpoint = next?.button?.endpoint ?? next?.endpoint
    }
    const result: SourceCommentPage = { items }
    if (nextEndpoint) {
      result.cursor = commentContinuations.register(kind, async () => {
        const nextResponse = await nextEndpoint.call((await client).actions, { parse: true }) as ContinuationResponse
        return repliesPage(kind, nextResponse)
      }, continuationTail(nextEndpoint))
    }
    return result
  }

  const extractCommentCustomEmojis = (header: CommentsFeed['header']): SourceLiveChatEmoji[] => {
    const entries = header?.custom_emojis ?? []
    const emojiCategoryMeta = collectEmojiCategoryMeta(header?.create_renderer?.emoji_picker?.categories)
    const out: SourceLiveChatEmoji[] = []
    const seen = new Set<string>()
    for (const entry of entries) {
      const shortcut = entry.shortcuts?.find(item => item.length > 0)
      if (!shortcut) continue
      const thumbs = Array.isArray(entry.image)
        ? entry.image
        : (entry.image as { thumbnails?: { url?: string, width?: number }[] } | undefined)?.thumbnails
      const rawUrl = thumbnail(thumbs, EMOJI_WIDTH)
      const url = httpsUrl(rawUrl)
      if (!url) continue
      const id = entry.emoji_id ?? shortcut
      if (seen.has(id) || seen.has(shortcut)) continue
      seen.add(id)
      seen.add(shortcut)
      out.push({
        id,
        shortcut,
        url,
        ...classifyCustomEmoji(id, emojiCategoryMeta, entry.is_locked === true),
      })
    }
    return out
  }

  const commentPage = (kind: string, comments: CommentsFeed): SourceCommentPage => {
    const customEmojis = extractCommentCustomEmojis(comments.header)
    const result: SourceCommentPage = {
      items: [...comments.contents].flatMap((node) => {
        const item = extractCommentNode(node)
        return item ? [item] : []
      }),
      // `count` is the full '2,461,151 Comments' youtube.com heads the list with, `comments_count` only the rounded '2.4M'
      countText: text(comments.header?.count) ?? text(comments.header?.comments_count),
      ...(customEmojis.length > 0 ? { customEmojis } : {}),
    }
    if (comments.has_continuation) {
      result.cursor = commentContinuations.register(
        kind,
        async () => commentPage(kind, await comments.getContinuation()),
        continuationTail(pageContinuation(comments)),
      )
    }
    return result
  }

  const nextCommentPage = async (kind: string, cursor: string) => {
    const reopened = commentContinuations.kindOf(cursor) === undefined ? reopenedContinuation(cursor) : undefined
    if (reopened?.kind !== kind) return commentContinuations.resolve(kind, cursor)
    const { actions } = await client
    const answer = await reopened.endpoint.call(actions, { parse: true }) as { on_response_received_endpoints?: readonly unknown[] }
    // A continuation answer is the body alone, and Comments reads its threads from slot 1, where getContinuation() puts the body.
    const endpoints = answer.on_response_received_endpoints && [undefined, answer.on_response_received_endpoints[0]]
    return commentPage(kind, new YT.Comments(actions as never, { ...answer, on_response_received_endpoints: endpoints } as never, true) as unknown as CommentsFeed)
  }

  const postCommentEndpoints = new Map<string, EndpointNode>()
  const hypeAwardParams = new Map<string, string>()

  const rememberHypeAwardParams = (videoId: string, params: string | undefined) => {
    hypeAwardParams.delete(videoId)
    if (!params) return
    hypeAwardParams.set(videoId, params)
    while (hypeAwardParams.size > 64) {
      const oldest = hypeAwardParams.keys().next().value
      if (oldest === undefined) break
      hypeAwardParams.delete(oldest)
    }
  }

  // A post's createCommentParams are minted by upstream inside the post's comments header, unlike a video comment whose params youtubei.js builds from the video id.
  const rememberPostCommentEndpoint = (postId: string, channelId: string, feed: CommentsFeed) => {
    const button = feed.header?.create_renderer?.submit_button
    const endpoint = button?.endpoint ?? button?.on_tap
    if (!endpoint) return
    const key = `${postId}:${channelId}`
    postCommentEndpoints.delete(key)
    postCommentEndpoints.set(key, endpoint)
    while (postCommentEndpoints.size > 64) {
      const oldest = postCommentEndpoints.keys().next().value
      if (oldest === undefined) break
      postCommentEndpoints.delete(oldest)
    }
  }

  const firstCommentPage = async (kind: string, read: () => Promise<CommentsFeed>): Promise<SourceCommentPage> => {
    try {
      return commentPage(kind, await read())
    } catch (error) {
      if (error instanceof Error && /did not have any content/i.test(error.message)) {
        return { items: [], disabled: true }
      }
      throw error
    }
  }

  // Read off the memo rather than the `items` getter, which throws on any node outside its union. YouTube serves the rows as LockupView now; PlaylistVideo is the older renderer.
  const playlistItems = (id: string, feed: PlaylistFeed) => [
    ...(feed.memo?.get('PlaylistVideo') ?? []).map(normalizePlaylistItem),
    ...(feed.memo?.get('LockupView') ?? []).map((node) => normalizePlaylistLockupItem(node, id)),
    // a playlist of nothing but Shorts comes as their tiles
    ...shortsItems(feed).map((video): SourcePlaylistItem => ({ video })),
  ].filter((item) => item !== undefined)

  // The playlist entity is threaded through every page rather than re-read: a continuation response carries no header and no sidebar.
  const playlistPage = (id: string, playlist: SourcePlaylist, feed: PlaylistFeed, items: SourcePlaylistItem[]): SourcePlaylistPage => {
    const result: SourcePlaylistPage = { playlist, items }
    if (feed.has_continuation) {
      result.cursor = playlistContinuations.register(`playlist:${id}`, async () => {
        try {
          const next = await feed.getContinuation()
          return playlistPage(id, playlist, next, playlistItems(id, next))
        } catch (error) {
          if (isEmptyContinuationError(error)) return { playlist, items: [] }
          throw error
        }
      })
    }
    return result
  }

  const rememberPlaylist = (playlist: SourcePlaylist) => {
    knownPlaylists.set(playlist.id, playlist)
    return playlist
  }

  // Only the changed fields are real; none of the edit endpoints hands back a parseable playlist.
  const writtenPlaylist = (id: string, changed: Partial<SourcePlaylist>): SourcePlaylist => {
    const known = knownPlaylists.get(id)
    // `title: known?.title ?? ''` mirrors how setSubscribed fills Channel.name: the schema forbids null there, and the mutation document is not supposed to select it unless the write set it.
    const next: SourcePlaylist = { ...known, id, title: known?.title ?? '', ...changed }
    // Guarded deliberately: a write must not mint a stub that a later read of the library would then be merged into.
    if (known) knownPlaylists.set(id, next)
    return next
  }

  // youtubei.js's PlaylistManager wrappers pay a browse to translate video ids into set video ids, and one of them ships a broken body, so the endpoint is called directly.
  const editPlaylist = async (id: string, reason: string, actions: PlaylistEditAction[]) => {
    const active = await client
    requireSignIn(active, reason)
    const result = await active.actions.execute('browse/edit_playlist', { playlistId: id, actions })
    if (result?.success === false || result?.data?.status === 'STATUS_FAILED') throw new Error('youtube: editing the playlist failed')
    return result
  }

  const playlistListPage = (feed: PlaylistsFeed): SourcePlaylistListPage => {
    const result: SourcePlaylistListPage = {
      items: [...(feed.playlists ?? [])]
        .map((node) => normalizePlaylistLockup(node) ?? normalizeGridPlaylist(node))
        .filter((playlist) => playlist !== undefined)
        .map(rememberPlaylist),
    }
    if (feed.has_continuation) {
      result.cursor = playlistListContinuations.register(
        'playlists',
        async () => {
          try {
            return playlistListPage(await feed.getContinuation())
          } catch (error) {
            if (isEmptyContinuationError(error)) return { items: [] }
            throw error
          }
        },
      )
    }
    return result
  }

  const callReopenedFeed = async (actions: YoutubeClient['actions'], endpoint: EndpointNode): Promise<Feed & PostsFeed> => {
    try {
      const nextResponse = await endpoint.call(actions, { parse: true })
      return continuationFeedFromResponse(actions, nextResponse)
    } catch (error) {
      if (isEmptyContinuationError(error)) return EMPTY_CONTINUATION_FEED
      throw error
    }
  }

  const longHomes = createContinuations<SourceChannelPage>()
  const laterRows = async (next: EndpointNode) =>
    channelHome((await callReopenedFeed((await client).actions, next)).contents?.contents, undefined, readFeedPost)
  // Each answer for a long Home holds all of its rows so far. `id` is the channel's while they are the first ones.
  const longHome = (kind: string, answer: SourceChannelPage, next: EndpointNode | undefined, id?: string): SourceChannelPage => ({
    ...answer,
    videos: {
      items: [],
      playlists: [],
      cursor: next && longHomes.register(kind, async () => {
        let more = await laterRows(next)
        // youtube.com gives them only to the visitor it gave the first ones, and a first visit gets its own visitor after
        // those (measured 2026-12-26), so it asks for the first ones again
        if (id && more.home.shelves.length === 0) {
          channelFetches.delete(id)
          const { home } = await openChannelState(id)
          if (home?.next) more = await laterRows(home.next)
        }
        return longHome(kind, { ...answer, home: { ...answer.home, shelves: [...answer.home!.shelves, ...more.home.shelves] } }, more.next)
      }),
    },
  })

  // Every tab shares the initial browse. Keep the parsed Home alongside it for the same lifetime.
  const channelHomes = new WeakMap<ChannelFeed, ReturnType<typeof enrichHomeChannelLive>>()
  const openChannelState = async (
    id: string,
    tab?: SourceChannelTab,
    sort?: string,
    query?: string,
    filter?: string,
    applyChips = true,
  ) => {
    // youtubei.js throws upstream's alert as a ChannelError
    const result = await fetchChannel(id).catch((error: unknown) => {
      throw error instanceof Utils.ChannelError ? new Error(`${CHANNEL_UNAVAILABLE}${error.message}`, { cause: error }) : error
    })
    const channel = normalizeChannel(result, id)
    const availableTabs = availableChannelTabs(result)
    const landing = landedTab(result) ?? defaultChannelTab(availableTabs)
    let home = channelHomes.get(result)
    if (!home && landing === 'HOME') {
      home = enrichHomeChannelLive(channel, result, readFeedPost)
      channelHomes.set(result, home)
    }
    if (home?.featuredChannels.length) {
      const playlists = availableTabs.indexOf('PLAYLISTS')
      const details = availableTabs.findIndex(entry => entry === 'ABOUT' || entry === 'SEARCH')
      const index = playlists >= 0 ? playlists + 1 : details >= 0 ? details : availableTabs.length
      availableTabs.splice(index, 0, 'CHANNELS')
    }
    const selected = tab && (availableTabs.includes(tab) || tab === 'ABOUT') ? tab : landing
    if (selected === 'ABOUT' || selected === 'CHANNELS' || selected === 'HOME') {
      const rest: Omit<SourceChannelPage, 'channel' | 'videos'> = {
        availableTabs, tab: selected, sortOptions: [], sortMenu: false, filterOptions: [],
      }
      return { channel: home?.channel ?? channel, feed: result, selected, rest, home }
    }
    let feed = await openChannelTab(result, selected, query)
    const chips = tabChips(feed)
    const sortOptions = feed.sort_filters?.length ? feed.sort_filters : chips.sorts.map((chip) => chip.text)
    const appliedSort = sort && sortOptions.includes(sort) ? sort : undefined
    const filterOptions = chips.filters.map((chip) => chip.text)
    const appliedFilter = filter && filterOptions.includes(filter) ? filter : undefined
    if (applyChips) {
      const chip = chips.sorts.find((candidate) => candidate.text === appliedSort)
      const filterChip = chips.filters.find((candidate) => candidate.text === appliedFilter)
      if (chip && !chip.selected && feed.applyFilter) {
        // a dropdown's sort goes by its label, then the filter chip of the answer it brings, as youtube.com sends them
        feed = await (chips.menu ? feed.applyFilter(chip.text, appliedFilter) : feed.applyFilter(chip))
      } else if (filterChip && !filterChip.selected && feed.applyFilter) {
        feed = await feed.applyFilter(filterChip)
      } else if (!chip && appliedSort && feed.applySort) {
        feed = await feed.applySort(appliedSort)
      }
    }
    const rest: Omit<SourceChannelPage, 'channel' | 'videos'> = {
      availableTabs,
      tab: selected,
      sortOptions,
      appliedSort,
      sortMenu: chips.menu,
      filterOptions,
      appliedFilter,
    }
    return { channel, feed, selected, rest }
  }

  const loadCommunityHeader = async (channelId: string) => {
    const active = await client
    const communityUrl = CHANNEL_PATH.test(channelId)
      ? `https://www.youtube.com/${channelId}/community`
      : `https://www.youtube.com/channel/${encodeURIComponent(channelId)}/community`
    const resolvedHostId = CHANNEL_PATH.test(channelId)
      ? await resolveChannelPath(channelId).catch((error: unknown) => {
        if (error instanceof Error && error.message === CHANNEL_NOT_FOUND) throw error
        return undefined
      })
      : isChannelId(channelId) ? channelId : undefined
    const endpoint = await active.resolveURL(communityUrl).catch((error: unknown) => {
      if (String(error).includes('status code 404')) return undefined
      throw error
    })
    const { browseId, params } = (endpoint as { payload?: { browseId?: string, params?: string } } | undefined)?.payload ?? {}
    if (!browseId) return { resolvedHostId }
    const raw = await active.actions.execute('/browse', {
      browseId,
      ...(params ? { params } : {}),
      parse: false,
    })
    return { resolvedHostId, parsed: parseCommunityBrowseResponse(raw.data, resolvedHostId) }
  }

  return {
    id: 'youtube',
    home: async (chip, cursor) => {
      const kind = chip ? `home:${chip}` : 'home'
      if (cursor) {
        const next = await homeContinuations.resolve(kind, cursor)
        return { ...next, chips: [] }
      }
      const currentSignedIn = signedIn?.()
      if (currentSignedIn !== homeFiltersSignedIn) {
        homeFilters.clear()
        homeFiltersSignedIn = currentSignedIn
        lastHomeBatchIds = []
      }
      if (chip) {
        const remembered = homeFilters.get(chip)
        if (remembered) {
          homeFilters.delete(chip)
          try {
            const filtered = remembered.feed.applyFilter
              ? await remembered.feed.applyFilter(remembered.filter)
              : remembered.feed
            homeFilters.set(chip, remembered)
            const result = homePage(kind, filtered)
            return {
              ...result,
              chips: remembered.chips.map((entry) => ({ ...entry, selected: entry.id === chip })),
            }
          } catch {
            // Stale or expired filter continuation: fall through to a fresh Home fetch.
          }
        }
      }
      const feed = await (await client).getHomeFeed()
      const { raw, chips } = extractHomeChips(feed)
      rememberHomeFilters(feed, raw, chips)
      const filter = chip ? raw.find((candidate) => chipId(candidate) === chip) : undefined
      const filtered = filter && feed.applyFilter ? await feed.applyFilter(filter) : feed
      if (!chip && homeSeen) {
        const seenIds = homeSeen.read()
        if (seenIds.length === 0) lastHomeBatchIds = []
        const initialPage: SourceHomeFeed = { ...extractHomePage(filtered), chips }
        const selected = await selectFreshHomeFeed({
          initialFeed: filtered,
          initialPage,
          seenIds,
          lastBatchIds: lastHomeBatchIds,
          extractPage: extractHomePage,
        })
        lastHomeBatchIds = selected.lastBatchIds
        const returnedIds = [...selected.page.items.map(item => item.id), ...selected.page.shorts.map(short => short.id)]
        const returnedSet = new Set(returnedIds)
        const combinedSeen = [...seenIds.filter(id => !returnedSet.has(id)), ...returnedIds]
        homeSeen.write(combinedSeen)
        const nextCursor = selected.finalFeed.has_continuation
          ? homeContinuations.register(kind, async () => homePage(kind, await selected.finalFeed.getContinuation()))
          : undefined
        return {
          ...selected.page,
          ...(nextCursor ? { cursor: nextCursor } : { cursor: undefined }),
          chips,
        }
      }
      const result = homePage(kind, filtered)
      return {
        ...result,
        // Chips come from the unfiltered response: the filtered one echoes back a reduced set that would make the rail collapse after one click.
        chips: chip ? chips.map((entry) => ({ ...entry, selected: entry.id === chip })) : chips,
      }
    },
    // Playback is deliberately NOT taken from the sequence even though it prefetches a player response: that would trade a proven path for a preview-tier one.
    shorts: async (seed, cursor, sequence) => {
      if (cursor) return shortsContinuations.resolve('shorts', cursor)
      const active = await client
      const from = seed ?? await seedShort(active)
      if (!from) return { items: [] }
      if (!seed) onShortsSeed?.(from)
      const info = await active.getShortsVideoInfo(from, undefined, sequence)
      const details = (info.basic_info ?? {}) as { id?: string, title?: string, thumbnail?: { url?: string, width?: number }[] }
      const seeded: SourceShort | undefined = details.id
        ? {
            id: details.id,
            title: details.title,
            poster: [...(details.thumbnail ?? [])].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url,
          }
        : undefined
      const page = shortsPage(info, seeded)
      // YouTube answers the list that a tile came with often with none, and a Short's own list always (measured 2026-12-26)
      const alone = !page.cursor && page.items.every(({ id }) => id === from)
      return sequence && alone ? shortsPage(await active.getShortsVideoInfo(from), seeded) : page
    },
    shortOverlay: async (id) => {
      const { data } = await (await client).actions.execute(SHORT_OVERLAY, { playerRequest: { videoId: id }, disablePlayerResponse: true })
      return { pills: shortPills(data), howThisWasMade: normalizeHowThisWasMade(Parser.parseResponse(data as never)) }
    },
    subscriptions: async (cursor) => {
      if (cursor) return videoContinuations.resolve('subscriptions', cursor)
      const active = await client
      requireSignIn(active, 'see your subscriptions')
      return page('subscriptions', await active.getSubscriptionsFeed())
    },
    history: async (cursor, query) => {
      const term = query?.trim() || undefined
      const kind = term ? `history:${term}` : 'history'
      if (cursor) return sectionContinuations.resolve(kind, cursor)
      const active = await client
      requireSignIn(active, 'see your history')
      const feed = await active.getHistory()
      if (term && !feed.search) throw new Error('youtube: this history feed cannot be searched')
      return sectionedPage(kind, term ? await feed.search!(term) : feed, true)
    },
    clips: async (cursor) => {
      if (cursor) return videoContinuations.resolve('clips', cursor)
      const active = await client
      requireSignIn(active, 'see your clips')
      const response = await active.actions.execute('/browse', { browseId: 'FEclips', parse: true }) as {
        contents_memo?: Map<string, unknown[]>
      }
      return browseFeedPage('clips', response)
    },
    subscribedChannels: async (all) => {
      const active = await client
      requireSignIn(active, 'see your subscriptions')
      if (!all && typeof active.actions?.execute === 'function') {
        try {
          const response = await active.actions.execute('/guide', { parse: false })
          const parsed = parseGuideSubscriptions(response?.data ?? response)
          if (parsed.length > 0) return sortGuideSubscriptions(parsed)
        } catch {
          // fall back to channels feed below
        }
      }
      let page = directoryPage(await active.getChannelsFeed())
      if (!all) return page.items
      const channels = new Map<string, SourceChannel>()
      for (let pages = 1; pages <= MAX_PICKER_PAGES; pages++) {
        const before = channels.size
        for (const channel of page.items) {
          if (!channels.has(channel.id)) channels.set(channel.id, channel)
        }
        if (!page.cursor) return [...channels.values()]
        if (pages === MAX_PICKER_PAGES || (pages > 1 && channels.size === before)) break
        page = await subscriptionDirectory(page.cursor)
      }
      throw new Error('youtube: incomplete subscription list')
    },
    subscriptionDirectory,
    channelUploads: async (channelId, includeDurations = true, everyKind = false) => {
      if (!isChannelId(channelId)) throw new Error(`youtube: ${channelId} is not a channel id`)
      const response = await paceFeed(() => fetch(channelFeedUrl(channelId, Date.now(), { everyKind })))
      if (response.ok) {
        const xml = await response.text()
        const feedVideos = parseChannelFeed(xml)
        // Directory checks can lead to bulk unsubscribe. A truncated feed or a skipped entry is not evidence of inactivity.
        if (!includeDurations && (
          !/^\s*(?:<\?xml[^>]*>\s*)?<feed(?:\s[^>]*)?>/.test(xml)
          || !/<\/feed>\s*$/.test(xml)
          || (xml.match(/<entry\b/g)?.length ?? 0) !== feedVideos.length
        )) throw new Error('youtube: incomplete upload history')
        if (feedVideos.length === 0 || !includeDurations) return feedVideos
        // The XML feed carries exact timestamps and view counts, never durations, and still stands on its own without them.
        const rows = await videosNow(feedVideos.map(({ id }) => id)).catch(() => [])
        const durations = new Map(rows.map(({ id, durationSeconds }) => [id, durationSeconds]))
        return feedVideos.map((video) => ({ ...video, durationSeconds: durations.get(video.id) }))
      }
      void response.body?.cancel().catch(() => {})
      if (everyKind) throw new Error(`youtube: no feed of all that ${channelId} uploads`)
      return tabUploads(channelId)
    },
    videosNow,
    channelPicture: async (id) => channelPicture(id, (await (await client).actions.execute(CHANNEL_PICTURE, { browseId: id })).data),
    search: async (query, filters, cursor) => {
      const kind = `search:${query}:${filterKey(filters)}`
      if (cursor) return searchContinuations.resolve(kind, cursor)
      const activeClient = await client
      const feed = filters?.exact || filters?.anyway || filters?.duration === 'UNDER_FOUR_MINS'
        ? parsedSearchFeed(
            activeClient,
            await activeClient.actions.execute('/search', {
              query,
              params: encodeSearchParams(filters),
              parse: true,
            }),
          )
        : await activeClient.search(query, upstreamFilters(filters))
      const chip = findUnwatchedChip(feed)
      const shown = filters?.unwatched && chip && feed.applyRefinement ? await feed.applyRefinement(chip) : feed
      return searchPage(kind, shown, chip !== undefined)
    },
    hashtag: async (rawTag, tab = 'ALL', cursor) => {
      const normalized = rawTag.trim().replace(/^#/, '').toLowerCase()
      const kind = `hashtag:${normalized}:${tab}`
      if (cursor) return hashtagContinuations.resolve(kind, cursor)
      if (!normalized) return { tag: '', title: '#', tab, availableTabs: ['ALL'], items: [] }
      const firstPage = async (): Promise<SourceHashtagPage> => {
        const active = await client
        const own = tab === 'SHORTS' ? ownSession?.() : undefined
        const response = await active.actions.execute('/browse', {
          browseId: 'FEhashtag',
          params: encodeHashtagParams(normalized, tab),
          parse: true,
        })
        const header = hashtagHeader(response.header, normalized)
        const tabs = (response.contents_memo?.get('Tab') ?? []) as { endpoint?: { metadata?: { url?: string } } }[]
        const availableTabs: SourceHashtagTab[] = ['ALL']
        if (tab === 'SHORTS' || tabs.some((entry) => entry.endpoint?.metadata?.url?.endsWith('/shorts'))) {
          availableTabs.push('SHORTS')
        }
        const page = hashtagPage(
          kind,
          { tag: normalized, title: header.title, stats: header.stats, tab, availableTabs },
          response.contents_memo,
        )
        // YouTube goes on in this tab only for a visitor id that it gave out itself, and that asked for the first page too
        // (measured 2026-12-25). Waiting for that id would show the first Shorts a second later, so they are asked for again
        if (own && page.cursor) page.cursor = hashtagContinuations.register(kind, async () => {
          await own
          const again = await firstPage()
          return again.cursor ? hashtagContinuations.resolve(kind, again.cursor) : again
        })
        return page
      }
      return firstPage()
    },
    searchSuggestions: async (query, previousQuery) => {
      if (query.trim() === '') return []
      try {
        // YouTube goes by the address without a country, that of FKN's relay, and also with 'es-419', which it knows as none (2026-12-26)
        const gl = new Intl.Locale(navigator.language.replace(/-\d+$/, '')).maximize().region
        return await readSearchSuggestions(await fetch(searchSuggestionsUrl(query, previousQuery, { hl: INTERFACE_LANGUAGE, gl })))
      } catch {
        return []
      }
    },
    video: async (id) => normalizeVideoDetails((await (await client).getBasicInfo(id)).basic_info),
    videoTitles: (ids) => ownTitles(anonymousFetch, ids),
    videoDescription: async (id) => {
      const cached = videoDescriptions.get(id)
      if (cached && Date.now() - cached.at < VIDEO_DESCRIPTION_TTL_MS) return cached.text || undefined
      const response = await paceDescription(async () => (await client).actions.execute('/next', {
        videoId: id,
        racyCheckOk: true,
        contentCheckOk: true,
        parse: true,
      }))
      const description = normalizeWatchDescription(response) ?? ''
      cacheVideoDescription(id, description)
      return description || undefined
    },
    channel: async (id, tab, sort, query, cursor, filter) => {
      const kind = `channel:${id}:${tab ?? 'DEFAULT'}:${sort ?? ''}:${query ?? ''}:${filter ?? ''}`
      const homeKind = `home:${kind}`
      if (cursor && longHomes.kindOf(cursor)) {
        const answer = await longHomes.resolve(homeKind, cursor)
        return { ...answer, channel: channels.get(id) ?? answer.channel }
      }
      // one that an engine before this one gave starts the Home anew, as an answer holds all of the rows
      if (cursor && !cursor.startsWith(`youtube:${homeKind}:`)) {
        const existingKind = videoContinuations.kindOf(cursor)
        const reopened = existingKind === undefined ? reopenedContinuation(cursor) : undefined
        if (reopened && reopened.kind !== kind) {
          throw new Error(`youtube: continuation ${cursor} belongs to ${reopened.kind}, not ${kind}`)
        }
        if (reopened) {
          const cachedChannel = channels.get(id)
          const cachedPage = channelPages.get(kind)
          const [{ actions }, restored] = await Promise.all([
            client,
            (!cachedChannel || !cachedPage)
              ? openChannelState(id, tab, sort, query, filter, false)
              : Promise.resolve(undefined),
          ])
          const videos = page(kind, await callReopenedFeed(actions, reopened.endpoint), { own: true })
          const baseChannel = cachedChannel ?? restored!.channel
          const liveChannel = enrichChannelLive(baseChannel, videos.items, { allowMissingChannel: true })
          if (!channels.has(id) || liveChannel !== baseChannel) channels.set(id, liveChannel)
          const knownPage = cachedPage ?? restored!.rest
          if (!channelPages.has(kind)) rememberChannelPage(kind, knownPage)
          return {
            ...knownPage,
            channel: liveChannel,
            videos,
          }
        }
        const cachedChannel = channels.get(id)
        const cachedPage = channelPages.get(kind)
        const videos = await videoContinuations.resolve(kind, cursor)
        const knownChannel = cachedChannel ?? channels.get(id)
        if (!knownChannel) throw new Error(`youtube: channel ${id} is not loaded`)
        const knownPage = cachedPage ?? {
          availableTabs: [],
          tab: tab ?? 'VIDEOS',
          sortOptions: [],
          sortMenu: false,
          filterOptions: [],
        }
        return {
          ...knownPage,
          channel: knownChannel,
          videos,
        }
      }
      const { channel, feed, selected, rest, home } = await openChannelState(id, tab, sort, query, filter, true)
      if (selected === 'HOME' || selected === 'CHANNELS' || selected === 'ABOUT') {
        channels.set(id, channel)
        rememberChannelPage(kind, rest)
        const answer: SourceChannelPage = {
          ...rest, channel, videos: { items: [], playlists: [] },
          home: selected === 'HOME' ? home?.home : undefined,
          featuredChannels: selected === 'CHANNELS' ? home?.featuredChannels : undefined,
        }
        return selected === 'HOME' ? longHome(homeKind, answer, home?.next, id) : answer
      }
      if (selected === 'STORE') {
        channels.set(id, channel)
        rememberChannelPage(kind, rest)
        const store = (feed.memo?.get('Shelf') ?? []).flatMap((shelf) => normalizeStoreShelf(shelf) ?? [])
        return { ...rest, channel, videos: { items: [], playlists: [] }, store }
      }
      if (selected === 'COMMUNITY') {
        channels.set(id, channel)
        rememberChannelPage(kind, rest)
        return { ...rest, channel, videos: { items: [], playlists: [] }, posts: postPage(`community:${id}`, feed as PostsFeed) }
      }
      const videos = page(kind, feed, { own: true })
      const liveChannel = enrichChannelLive(channel, videos.items, { allowMissingChannel: true })
      channels.set(id, liveChannel)
      rememberChannelPage(kind, rest)
      return { ...rest, channel: liveChannel, videos }
    },
    channelLiveVideo: async (channelId) => {
      const liveUrl = CHANNEL_PATH.test(channelId)
        ? `https://www.youtube.com/${channelId}/live`
        : `https://www.youtube.com/channel/${encodeURIComponent(channelId)}/live`
      const active = await client
      const resolved = await active.resolveURL(liveUrl).catch(() => undefined)
      const directId = resolved?.payload?.videoId
      if (directId) return directId
      try {
        const result = await fetchChannel(channelId)
        const channel = normalizeChannel(result, channelId)
        if (channel.liveVideoId) return channel.liveVideoId
        const tabs = availableChannelTabs(result)
        if (tabs.includes('HOME') && landedTab(result) === 'HOME') {
          const { channel: homeChannel } = enrichHomeChannelLive(channel, result)
          if (homeChannel.liveVideoId) return homeChannel.liveVideoId
        }
        if (tabs.includes('LIVE')) {
          const livePage = page(`channel:${channelId}:LIVE:::`, await openChannelTab(result, 'LIVE', undefined), { own: true })
          const liveVideo = livePage.items.find((video) => video.isLive === true)
          if (liveVideo) return liveVideo.id
        }
      } catch {
        return undefined
      }
      return undefined
    },
    channelAbout: async (id) => {
      const result = await fetchChannel(id)
      if (result.has_about !== true || !result.getAbout) return undefined
      return normalizeChannelAbout(await result.getAbout.call(result))
    },
    channelTags: async (id) => normalizeChannelTags(await fetchChannel(id)),
    communityPosts: async (channelId, cursor) => {
      const kind = `community:${channelId}`
      if (cursor) {
        const existingKind = postContinuations.kindOf(cursor)
        const reopened = existingKind === undefined ? reopenedContinuation(cursor) : undefined
        if (reopened && reopened.kind !== kind) {
          throw new Error(`youtube: continuation ${cursor} belongs to ${reopened.kind}, not ${kind}`)
        }
        if (reopened) {
          const { actions } = await client
          return postPage(kind, await callReopenedFeed(actions, reopened.endpoint))
        }
        return postContinuations.resolve(kind, cursor)
      }
      const result = await fetchChannel(channelId)
      if (result.has_community !== true || !result.getCommunity) return { items: [] }
      return postPage(kind, await result.getCommunity.call(result) as PostsFeed)
    },
    channelCommunity: async (channelId, sort, cursor) => {
      const kind = `channel-community:${channelId}:${sort ?? ''}`
      if (cursor) {
        const existingKind = communityContinuations.kindOf(cursor)
        const reopened = existingKind === undefined ? reopenedContinuation(cursor) : undefined
        if (reopened && reopened.kind !== kind) {
          throw new Error(`youtube: continuation ${cursor} belongs to ${reopened.kind}, not ${kind}`)
        }
        if (reopened) {
          const cachedMeta = communityMeta.get(kind)
          const [{ actions }, restored] = await Promise.all([
            client,
            !cachedMeta ? loadCommunityHeader(channelId) : Promise.resolve(undefined),
          ])
          const parsed = restored?.parsed
          const resolvedHostId = restored?.resolvedHostId ?? (isChannelId(channelId) ? channelId : undefined)
          const sortOptions = parsed?.available ? parsed.sortChips.map((chip) => chip.label) : []
          const selectedChip = parsed?.available ? parsed.sortChips.find((chip) => chip.selected) : undefined
          const targetChip = sort && parsed?.available
            ? parsed.sortChips.find((chip) => chip.label.toLowerCase() === sort.toLowerCase())
            : undefined
          const meta = cachedMeta ?? (parsed?.available
            ? {
                channelId: parsed.channelId ?? resolvedHostId,
                title: parsed.title,
                avatar: parsed.avatar,
                sortOptions,
                appliedSort: targetChip?.label ?? selectedChip?.label ?? sortOptions[0],
              }
            : {
                ...(resolvedHostId ? { channelId: resolvedHostId } : {}),
                sortOptions: [],
                ...(sort ? { appliedSort: sort } : {}),
              })
          const next = await actions.execute('/browse', { continuation: reopened.token, parse: false })
          const cont = parseCommunityContinuationResponse(next.data, meta.channelId)
          return buildCommunityPage(kind, meta, cont.posts, cont.continuationToken)
        }
        return communityContinuations.resolve(kind, cursor)
      }
      const { resolvedHostId, parsed } = await loadCommunityHeader(channelId)
      if (!parsed?.available) {
        return {
          available: false,
          ...(resolvedHostId ? { channelId: resolvedHostId } : {}),
          sortOptions: [],
          posts: { items: [] },
        }
      }
      const sortOptions = parsed.sortChips.map((chip) => chip.label)
      const selectedChip = parsed.sortChips.find((chip) => chip.selected)
      const targetChip = sort
        ? parsed.sortChips.find((chip) => chip.label.toLowerCase() === sort.toLowerCase())
        : undefined
      if (targetChip && !targetChip.selected && targetChip.token) {
        const active = await client
        const sortedRaw = await active.actions.execute('/browse', { continuation: targetChip.token, parse: false })
        const sorted = parseCommunityContinuationResponse(sortedRaw.data, resolvedHostId)
        return buildCommunityPage(
          kind,
          {
            channelId: parsed.channelId ?? resolvedHostId,
            title: parsed.title,
            avatar: parsed.avatar,
            sortOptions,
            appliedSort: targetChip.label,
          },
          sorted.posts,
          sorted.continuationToken,
        )
      }
      return buildCommunityPage(
        kind,
        {
          channelId: parsed.channelId ?? resolvedHostId,
          title: parsed.title,
          avatar: parsed.avatar,
          sortOptions,
          appliedSort: selectedChip?.label ?? sortOptions[0],
        },
        parsed.posts,
        parsed.continuationToken,
      )
    },
    post: async (id) => {
      const active = await client
      // a post's browse is keyed by its channel too, which only youtube.com's own address for it resolves
      const endpoint = await active.resolveURL(`https://www.youtube.com/post/${encodeURIComponent(id)}`).catch((error: unknown) => {
        if (String(error).includes('status code 404')) return undefined
        throw error
      })
      const { browseId, params } = endpoint?.payload ?? {}
      if (!browseId) return undefined
      const raw = await active.actions.execute('/browse', { browseId, params, parse: false }) as {
        data?: unknown
        contents_memo?: Map<string, unknown[]>
      }
      const parsed = raw?.data !== undefined ? Parser.parseResponse(raw.data as never) : raw
      const memo = parsed?.contents_memo
      const nodes = ['BackstagePost', 'Post', 'SharedPost'].flatMap((type) => memo?.get(type) ?? []) as { id?: string }[]
      const post = readFeedPost(nodes.find((node) => node.id === id))
      return post && mergeMembersOnly(post, collectMembersOnlyPosts(raw?.data))
    },
    clip: async (id) => {
      const endpoint = await (await client).resolveURL(`https://www.youtube.com/clip/${encodeURIComponent(id)}`)
      const { videoId, params } = endpoint.payload ?? {}
      // a clip that is gone leads to youtube.com's Home
      if (!videoId) return undefined
      const clip = base64Bytes(params ?? '')
      // in milliseconds, and a clip from the very start has no start
      const seconds = (field: number) => Number(protoField(clip, [50, field]) ?? 0) / 1000
      const line = (field: number) => {
        const bytes = protoField(clip, [50, field])
        return bytes instanceof Uint8Array ? new TextDecoder().decode(bytes) : ''
      }
      return {
        videoId,
        start: seconds(2),
        end: seconds(3),
        title: line(4).replace(/^✂️ /u, '') || undefined,
        // '25 seconds · Clipped by A viewer · Original video "Its title" by Its channel' (measured 2026-12-25)
        author: line(5).match(/ · Clipped by (.+?) · Original video "/)?.[1],
      }
    },
    watch: async (id, playlistId, playlistIndex) => {
      const ownText = ownLanguage() ? ownPageText(anonymousFetch, id).catch(() => undefined) : undefined
      const response = await (await client).actions.execute('/next', {
        videoId: id,
        racyCheckOk: true,
        contentCheckOk: true,
        // Omitted rather than sent as undefined: a 0 index is meaningful and must survive.
        ...(playlistId ? { playlistId } : {}),
        ...(playlistIndex === undefined ? {} : { playlistIndex }),
        parse: true,
      })
      const meta = normalizeWatchMeta(response, id)
      if (!meta) return undefined
      rememberHypeAwardParams(id, extractWatchHype(response, id, meta.channel?.id).awardParams)
      cacheVideoDescription(id, meta.description ?? '')
      liveChat.seedFromWatch(id, meta.channel?.id, liveChatToken(response))
      const replay = chatReplayToken(response)
      if (replay && !chatReplayViews.has(id)) chatReplayViews.set(id, { TOP: replay })
      // Read off secondary_results rather than the memo, which also holds the comments entry's ContinuationItem.
      const watchNext = (response as WatchNextContainer).contents_memo?.get('TwoColumnWatchNextResults')?.[0]
      const secondary = (watchNext as { secondary_results?: unknown[] } | undefined)?.secondary_results ?? []
      const nested = secondary.flatMap((node) => [...((node as { contents?: unknown[] })?.contents ?? [])])
      const continuation = findContinuation([...secondary, ...nested])
      const extractedChips = extractRelatedChips(
        secondary,
        (response as WatchNextContainer).contents_memo as Map<string, unknown[]> | undefined,
      )
      let selectedUsed = false
      const mappedChips: SourceFeedChip[] = []
      for (const chip of extractedChips) {
        if (chip.selected && !selectedUsed) {
          selectedUsed = true
          mappedChips.push({ id: '', label: chip.label, selected: true })
        } else if (typeof (chip.endpoint as EndpointNode | undefined)?.call === 'function') {
          mappedChips.push({ id: registerRelated(id, chip.endpoint as EndpointNode), label: chip.label, selected: false })
        }
      }
      const relatedChips = mappedChips.length >= 2 ? mappedChips : []
      return {
        ...meta,
        ...(ownText && await inTime(ownText)),
        ...(continuation ? { relatedCursor: registerRelated(id, continuation) } : {}),
        relatedChips,
      }
    },
    hypeInfo: async (panelId, params) => {
      const response = await (await client).actions.execute('/get_panel', { panelId, params, parse: false }) as { data?: unknown }
      return parseHypeInfoPanel(response?.data)
    },
    hypeLeaderboard: async () => {
      const response = await (await client).actions.execute('/browse', {
        browseId: 'FEhype_leaderboard',
        parse: false,
      }) as { data?: unknown }
      return parseHypeLeaderboard(response?.data)
    },
    transcript: async (panelId, params) =>
      normalizeTranscript((await (await client).actions.execute('/get_panel', { panelId, params })).data),
    transcriptSearch: async (token, query) => normalizeTranscript((await (await client).actions.execute('/get_panel', {
      continuation: token,
      formData: { searchInputFormData: { query } },
    })).data),
    relatedVideos: async (cursor) => {
      const otherKind = videoContinuations.kindOf(cursor)
      if (otherKind !== undefined) {
        throw new Error(`youtube: continuation ${cursor} belongs to ${otherKind}, not a watch sidebar`)
      }
      return relatedContinuations.resolve(relatedContinuations.kindOf(cursor) ?? 'related:unknown', cursor)
    },
    commentReplies: async (cursor) => {
      const kind = commentContinuations.kindOf(cursor)
      if (kind !== undefined && !kind.startsWith('replies:')) {
        throw new Error(`youtube: continuation ${cursor} belongs to ${kind}, not a reply thread`)
      }
      const reopened = kind === undefined ? reopenedContinuation(cursor) : undefined
      if (reopened?.kind.startsWith('replies:')) {
        return repliesPage(reopened.kind, await reopened.endpoint.call((await client).actions, { parse: true }) as ContinuationResponse)
      }
      return commentContinuations.resolve(kind ?? 'replies:unknown', cursor)
    },
    translateComment: async (text, targetLanguage) => {
      const trimmed = text.trim()
      if (!trimmed) return ''
      const lang = targetLanguage.trim() || 'en'
      const active = await client
      const runTranslate = async (bodyText: string): Promise<string> => {
        const action = encodeCommentTranslateAction(bodyText, lang)
        const response = await active.actions.execute('/comment/perform_comment_action', {
          actions: [action],
        }) as {
          data?: {
            frameworkUpdates?: {
              entityBatchUpdate?: {
                mutations?: {
                  payload?: {
                    commentEntityPayload?: {
                      translatedContent?: { content?: string }
                    }
                  }
                }[]
              }
            }
          }
        }
        const mutations = response?.data?.frameworkUpdates?.entityBatchUpdate?.mutations ?? []
        for (const mutation of mutations) {
          const translated = mutation?.payload?.commentEntityPayload?.translatedContent?.content
          if (typeof translated === 'string' && translated.length > 0) return translated
        }
        throw new Error('youtube: comment translation unavailable')
      }
      try {
        return await runTranslate(trimmed)
      } catch (firstError) {
        const stripped = trimmed.replace(/[^\p{L}\p{M}\p{N}\p{P}\p{Z}\n]/gu, '').trim()
        if (stripped && stripped !== trimmed) {
          return runTranslate(stripped)
        }
        throw firstError
      }
    },
    comments: async (videoId, sort, cursor) => {
      const kind = `comments:${videoId}:${sort ?? 'TOP'}`
      if (cursor) return nextCommentPage(kind, cursor)
      return firstCommentPage(kind, async () => (await client).getComments(videoId, upstreamCommentSort(sort)))
    },
    postComments: async (postId, channelId, sort, cursor) => {
      const kind = `post-comments:${postId}:${sort ?? 'TOP'}`
      if (cursor) return nextCommentPage(kind, cursor)
      return firstCommentPage(kind, async () => {
        const feed = await (await client).getPostComments(postId, channelId, upstreamCommentSort(sort))
        rememberPostCommentEndpoint(postId, channelId, feed)
        return feed
      })
    },
    playlists: async (cursor) => {
      if (cursor) return playlistListContinuations.resolve('playlists', cursor)
      const active = await client
      requireSignIn(active, 'see your playlists')
      return playlistListPage(await active.getPlaylists())
    },
    // Deliberately not sign-in gated: a public playlist opens signed out.
    playlist: async (id, cursor) => {
      if (cursor) return playlistContinuations.resolve(`playlist:${id}`, cursor)
      const active = await client
      // youtubei.js throws upstream's alert as an InnertubeError carrying it
      const feed = await active.getPlaylist(id).catch((error: unknown) => {
        throw error instanceof Utils.InnertubeError && error.info instanceof YTNodes.Alert
          ? new Error(`${PLAYLIST_UNAVAILABLE}${error.message}`, { cause: error })
          : error
      })
      const items = playlistItems(id, feed)
      const details = normalizePlaylistDetails(feed, id)
      const editable = details.isEditable ?? (active.session?.logged_in && items.some((item) => item.setVideoId !== undefined) ? true : undefined)
      // The cover has to be resolved before the continuation closure captures the playlist: page two would otherwise hand back the same entity with its cover cleared.
      const playlist = rememberPlaylist({
        ...details,
        ...(editable !== undefined ? { isEditable: editable } : {}),
        thumbnail: details.thumbnail ?? items[0]?.video.thumbnail,
      })
      return playlistPage(id, playlist, feed, items)
    },
    // youtubei.js's InteractionManager issues like/dislike with client: 'TV', but this frame pins a WEB session, and a context swap mid-session produces FAILED_PRECONDITION.
    rateVideo: async (id, status) => {
      const active = await client
      requireSignIn(active, 'rate a video')
      await active.actions.execute(LIKE_ENDPOINT[status], { target: { videoId: id } })
      return { id, likeStatus: status, related: [], relatedChips: [], descriptionRuns: [], hashtags: [], chapters: [], heatmap: [], cardTeasers: [] }
    },
    removeFromHistory: async (videoId) => {
      const active = await client
      requireSignIn(active, 'change your history')
      const history = await active.getHistory()
      if (!history.removeVideo) throw new Error('youtube: this history feed cannot be edited')
      // youtubei.js 18 answers a removal YouTube did not process with false rather than a throw
      if (await history.removeVideo(videoId, HISTORY_REMOVAL_PAGES) === false) throw new Error('youtube: the video was not removed from your history')
      return videoId
    },
    clearHistory: async () => {
      const active = await client
      requireSignIn(active, 'change your history')
      const history = await active.getHistory()
      if (!history.clearWatchHistory) throw new Error('youtube: this history feed cannot be cleared')
      if (await history.clearWatchHistory() === false) throw new Error('youtube: watch history was not cleared')
      return true
    },
    setHistoryPaused: async (paused) => {
      const active = await client
      requireSignIn(active, 'change your history')
      const history = await active.getHistory() as SectionedFeed
      if (typeof history.is_watch_history_paused === 'boolean' && history.is_watch_history_paused === paused) {
        return paused
      }
      if (paused) {
        if (!history.pauseWatchHistory) throw new Error('youtube: watch history pause is unavailable')
        if (await history.pauseWatchHistory() === false) throw new Error('youtube: watch history was not paused')
      } else {
        if (!history.resumeWatchHistory) throw new Error('youtube: watch history resume is unavailable')
        if (await history.resumeWatchHistory() === false) throw new Error('youtube: watch history was not turned on')
      }
      return paused
    },
    hypeVideo: async (videoId) => {
      const active = await client
      requireSignIn(active, 'hype a video')
      let params = hypeAwardParams.get(videoId)
      if (!params) {
        const next = await active.actions.execute('/next', {
          videoId,
          racyCheckOk: true,
          contentCheckOk: true,
          parse: true,
        })
        params = extractWatchHype(next, videoId).awardParams
        rememberHypeAwardParams(videoId, params)
      }
      if (!params) throw new Error('youtube: this video cannot be hyped')
      const response = await active.actions.execute('/pdg/get_pdg_buy_flow', { params, parse: false }) as { data?: unknown }
      const result = parseHypeAwardResponse(videoId, response?.data)
      if (result.canHypeAgain === false) hypeAwardParams.delete(videoId)
      return result
    },
    submitFeedback: async (token) => {
      const active = await client
      requireSignIn(active, 'update your recommendations')
      const response = await active.actions.execute('/feedback', {
        feedbackTokens: [token],
        shouldMerge: false,
        isFeedbackTokenUnencrypted: false,
        parse: false,
      }) as { data?: { feedbackResponses?: { isProcessed?: boolean }[] } }
      if (response.data?.feedbackResponses?.[0]?.isProcessed === false) {
        throw new Error('youtube: could not update your recommendations')
      }
      return true
    },
    liveChat: (videoId, cursor, view = 'TOP') => liveChat.poll(videoId, cursor, view),

    closeLiveChat: async (videoId) => liveChat.close(videoId),

    liveChatLeaderboard: async (panelId, params) => {
      const response = await (await client).actions.execute('/get_panel', {
        panelId,
        params: safeDecodeParam(params),
        parse: false,
      })
      return parseLiveChatLeaderboard(response.data)
    },

    liveChatReplay: async (videoId, offsetMs, view = 'TOP', cursor) => {
      if (cursor) return chatReplayContinuations.resolve(`replay:${videoId}`, cursor)
      if (!chatReplayViews.has(videoId)) {
        const token = chatReplayToken(await (await client).actions.execute('/next', { videoId, racyCheckOk: true, contentCheckOk: true, parse: true }))
        if (!token) return { items: [], disabled: true }
        chatReplayViews.set(videoId, { TOP: token })
      }
      const views = chatReplayViews.get(videoId)!
      // ALL's token comes only in a first page's header, so an engine that has not asked TOP yet asks it first
      if (!views[view]) await chatReplayPage(videoId, views.TOP, offsetMs)
      const token = chatReplayViews.get(videoId)?.[view]
      if (!token) return { items: [], disabled: true }
      return chatReplayPage(videoId, token, offsetMs)
    },

    sendLiveChatMessage: (videoId, textBody) => liveChat.sendMessage(videoId, textBody),

    voteLiveChatPoll: (videoId, pollId, voteParams) => liveChat.votePoll(videoId, pollId, voteParams),

    postComment: async (videoId, textBody) => {
      const active = await client
      requireSignIn(active, 'post a comment')
      await active.interact.comment(videoId, textBody)
      return true
    },
    commentOnPost: async (postId, channelId, textBody) => {
      const active = await client
      requireSignIn(active, 'post a comment')
      const key = `${postId}:${channelId}`
      let endpoint = postCommentEndpoints.get(key)
      if (!endpoint) {
        const feed = await active.getPostComments(postId, channelId)
        rememberPostCommentEndpoint(postId, channelId, feed)
        endpoint = postCommentEndpoints.get(key)
      }
      if (!endpoint) throw new Error('youtube: comments are turned off for this post')
      // `commentText` is the key the create-comment button's endpoint reads.
      await endpoint.call(active.actions, { commentText: textBody })
      return true
    },
    replyToComment: async (token, textBody) => {
      const active = await client
      requireSignIn(active, 'reply to a comment')
      const { actions } = commentActions.resolve(token)
      if (!actions.reply) throw new Error('youtube: replies are turned off for this comment')
      // `commentText` is the key the reply button's endpoint reads.
      await actions.reply.call(active.actions, { commentText: textBody })
      return true
    },
    rateComment: async (token, status) => {
      const active = await client
      requireSignIn(active, 'rate a comment')
      const { id: commentId, actions } = commentActions.resolve(token)
      const endpoint = status === 'LIKE'
        ? actions.like
        : status === 'DISLIKE'
          ? actions.dislike
          : actions.remove
      if (!endpoint) throw new Error('youtube: this comment cannot be rated')
      await endpoint.call(active.actions)
      return {
        id: commentId,
        text: '',
        runs: [],
        isLiked: status === 'LIKE' ? true : undefined,
        isDisliked: status === 'DISLIKE' ? true : undefined,
      }
    },
    ratePost: async (token, status, currentStatus) => {
      const active = await client
      requireSignIn(active, 'rate a post')
      const entry = postActions.resolve(token)
      const prior = currentStatus ?? entry.status
      const action = status === 'LIKE'
        ? entry.actions.like
        : status === 'DISLIKE'
          ? entry.actions.dislike
          : prior === 'DISLIKE'
            ? (entry.actions.undislike ?? entry.actions.unlike)
            : (entry.actions.unlike ?? entry.actions.undislike)
      if (!action) throw new Error('youtube: this post cannot be rated')
      await active.actions.execute('/comment/perform_comment_action', { actions: [action] })
      entry.status = status
      return { id: entry.id, text: '', likeStatus: status }
    },
    setSubscribed: async (channelId, subscribed) => {
      const active = await client
      requireSignIn(active, 'change a subscription')
      await (subscribed ? active.interact.subscribe(channelId) : active.interact.unsubscribe(channelId))
      // the memo is keyed by what the page was opened with, a handle included, so all of it goes
      channelFetches.clear()
      const known = channels.get(channelId)
      const next: SourceChannel = { ...known, id: channelId, name: known?.name ?? '', isSubscribed: subscribed }
      updateChannel(channelId, { isSubscribed: subscribed })
      return next
    },
    setNotificationLevel: async (channelId, level) => {
      const active = await client
      requireSignIn(active, 'change notifications')
      const result = await active.interact.setNotificationPreferences(channelId, level) as { success?: boolean } | undefined
      if (result?.success === false) throw new Error('youtube: notification preference was refused')
      channelFetches.clear()
      const known = channels.get(channelId)
      const next: SourceChannel = { ...known, id: channelId, name: known?.name ?? '', notificationLevel: level }
      updateChannel(channelId, { notificationLevel: level })
      return next
    },
    addToPlaylist: async (playlistId, videoIds) => {
      if (videoIds.length === 0) return writtenPlaylist(playlistId, {})
      const response = await editPlaylist(playlistId, 'save to a playlist', videoIds.map((videoId) => ({
        action: 'ACTION_ADD_VIDEO',
        addedVideoId: videoId,
      })))
      const addedSetVideoId = response?.data?.playlistEditResults?.find(
        (entry) => entry.playlistEditVideoAddedResultData?.setVideoId,
      )?.playlistEditVideoAddedResultData?.setVideoId
      const result = writtenPlaylist(playlistId, {})
      return addedSetVideoId ? { ...result, addedSetVideoId } : result
    },
    // Takes setVideoIds rather than video ids because youtubei.js's removeVideos translates video ids by browsing and paging until it has matched as many rows as ids given: an id not in the playlist makes it walk every page then throw, and a single Shorts lockup on any page throws a ParsingError before the edit is attempted (core/managers/PlaylistManager.js:129).
    removeFromPlaylist: async (playlistId, setVideoIds) => {
      if (setVideoIds.length === 0) return writtenPlaylist(playlistId, {})
      await editPlaylist(playlistId, 'change a playlist', setVideoIds.map((setVideoId) => ({
        action: 'ACTION_REMOVE_VIDEO',
        setVideoId,
      })))
      return writtenPlaylist(playlistId, {})
    },
    // youtubei.js's create() refuses a call with no video ids, which an empty playlist is.
    createPlaylist: async (title, videoIds, privacy, description) => {
      const active = await client
      requireSignIn(active, 'create a playlist')
      const response = await active.actions.execute('playlist/create', {
        title,
        videoIds: videoIds ?? [],
        ...(privacy ? { privacyStatus: privacy } : {}),
        ...(description ? { description } : {}),
      })
      if (response.success === false) throw new Error('youtube: creating the playlist failed')
      const id = response.data?.playlistId
      if (!id) throw new Error('youtube: the playlist was created but its id did not come back')
      return rememberPlaylist({ id, title, description, privacy })
    },
    // Calls the endpoint path directly, and must not switch back to the manager: youtubei.js's delete() throws before the network, building the raw key `deletePlaylistServiceEndpoint` (core/managers/PlaylistManager.js:45) that parser/nodes.js registers no class for, while the registered DeletePlaylistEndpoint guards on `playlistId` but assigns from `sourcePlaylistId` (parser/classes/endpoints/DeletePlaylistEndpoint.js:15) and so emits a body only when both keys are passed.
    deletePlaylist: async (id) => {
      const active = await client
      requireSignIn(active, 'delete a playlist')
      await active.actions.execute('playlist/delete', { playlistId: id })
      knownPlaylists.delete(id)
      return id
    },
    // Goes through browse/edit_playlist directly because youtubei.js's setName builds `{ playlist_id, actions }` in snake_case (core/managers/PlaylistManager.js:204, the only snake_case payload in that manager) while PlaylistEditEndpoint copies only `actions`, `playlistId` and `params` (parser/classes/endpoints/PlaylistEditEndpoint.js:13), so the id is dropped and the POST says which name to set but not on what.
    renamePlaylist: async (id, title) => {
      await editPlaylist(id, 'rename a playlist', [{ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: title }])
      return writtenPlaylist(id, { title })
    },
    setPlaylistDescription: async (id, description) => {
      await editPlaylist(id, 'change a playlist description', [{
        action: 'ACTION_SET_PLAYLIST_DESCRIPTION',
        playlistDescription: description,
      }])
      return writtenPlaylist(id, { description })
    },
    // The one action name here that youtubei.js 18.3.0 does not attest: the package has no privacy edit path at all.
    setPlaylistPrivacy: async (id, privacy) => {
      await editPlaylist(id, 'change a playlist privacy', [{
        action: 'ACTION_SET_PLAYLIST_PRIVACY',
        playlistPrivacy: privacy,
      }])
      return writtenPlaylist(id, { privacy })
    },
    // The destination is a predecessor, not an index: the moved entry lands immediately AFTER `afterSetVideoId`, and omitting it asks for the first position.
    movePlaylistItem: async (playlistId, setVideoId, afterSetVideoId) => {
      await editPlaylist(playlistId, 'reorder a playlist', [{
        action: 'ACTION_MOVE_VIDEO_AFTER',
        setVideoId,
        ...(afterSetVideoId ? { movedSetVideoIdPredecessor: afterSetVideoId } : {}),
      }])
      return writtenPlaylist(playlistId, {})
    },
    notifications: async (cursor) => {
      if (cursor) return notificationContinuations.resolve('notifications', cursor)
      const active = await client
      requireSignIn(active, 'see your notifications')
      return notificationPage(await active.getNotifications())
    },
    unseenNotificationCount: async () => {
      const active = await client
      if (!active.session.logged_in) return 0
      try {
        return await active.getUnseenNotificationsCount()
      } catch {
        return 0
      }
    },
    markNotificationRead: async (id) => {
      const active = await client
      requireSignIn(active, 'update a notification')
      const endpoint = notificationClicks.get(id)
      if (endpoint) await invokeNotificationEndpoint(active.actions, endpoint)
      return id
    },
    dismissNotifications: async (ids) => {
      const active = await client
      requireSignIn(active, 'dismiss notifications')
      const uniqueIds = [...new Set(ids.filter(Boolean))]
      if (uniqueIds.length === 0) return []
      const remaining = [...uniqueIds]
      const succeeded = new Set<string>()
      let firstError: unknown
      const workers = Array.from({ length: Math.min(4, remaining.length) }, async () => {
        while (remaining.length > 0) {
          const id = remaining.shift()!
          const endpoint = notificationDismissals.get(id) ?? notificationClicks.get(id)
          try {
            if (endpoint) await invokeNotificationEndpoint(active.actions, endpoint)
            notificationDismissals.delete(id)
            notificationClicks.delete(id)
            succeeded.add(id)
          } catch (error) {
            firstError ??= error
          }
        }
      })
      await Promise.all(workers)
      if (succeeded.size === 0 && firstError !== undefined) throw firstError
      return uniqueIds.filter((id) => succeeded.has(id))
    },
    session: async () => {
      if (!signedIn?.()) return { signedIn: false, accounts: [] }
      try {
        // WEB's list holds every channel of the Google account; TV's, which account.getInfo() reads, only the current one (measured 2026-11-06)
        const list = await (await client).actions.execute('/account/accounts_list', { client: 'WEB', parse: true })
        const sections = list.actions_memo?.get('AccountItemSection')
        return signedIn() ? normalizeSession(sections?.length ? sections : list.actions_memo?.get('AccountItem')) : { signedIn: false, accounts: [] }
      } catch (error) {
        if (isEngineFailure(error) || (error instanceof Error && error.name === 'AbortError')) throw error
        // The session lane can confirm sign-out before the client rejects a 401.
        // Otherwise let the header retry without exposing the upstream response.
        if (!signedIn()) return { signedIn: false, accounts: [] }
        throw new Error('youtube: account check unavailable')
      }
    },
    accountSettings: async (page: SourceAccountSettingsPageKind) => {
      const active = await client
      requireSignIn(active, 'manage your YouTube settings')
      const browseId = page === 'PRIVACY' ? 'SPaccount_privacy' : 'SPaccount_notifications'
      const response = await active.actions.execute('/browse', { browseId, parse: false })
      return normalizeAccountSettings(response, page, (id, action) => accountSettingActions.register(id, action))
    },
    setAccountSetting: async (token: string) => {
      const active = await client
      requireSignIn(active, 'change your YouTube settings')
      const entry = accountSettingActions.resolve(token)
      if (entry.actions.endpoint?.call) {
        await entry.actions.endpoint.call(active.actions, { parse: false })
      } else {
        await active.actions.execute(entry.actions.apiUrl, { ...entry.actions.payload, parse: false })
      }
      return true
    },
  }
}
