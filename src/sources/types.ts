import type { SavedVideo } from '../playlists/store'

export type SourceLikeStatus = 'LIKE' | 'DISLIKE' | 'INDIFFERENT'

export type SourceNotificationLevel = 'ALL' | 'PERSONALIZED' | 'NONE'

// `SourcePlaylist.privacy` stays a plain string because it echoes whatever the playlist header carries
export type SourcePlaylistPrivacy = 'PUBLIC' | 'UNLISTED' | 'PRIVATE'

export type SourceChannel = {
  id: string
  name: string
  avatar?: string
  handle?: string
  // "she/her", as the header of the channel's page has them
  pronouns?: string
  subscriberCountText?: string
  videoCountText?: string
  banner?: string
  description?: string
  tags?: string[]
  isSubscribed?: boolean
  isOwnChannel?: boolean
  hasCommunityPage?: boolean
  isLive?: boolean
  liveVideoId?: string
  hasNewContent?: boolean
  notificationLevel?: SourceNotificationLevel
  isVerified?: boolean
  // the music-note badge an official artist channel carries in place of the check
  isVerifiedArtist?: boolean
}

/** A single account directory browse. A cursor means the total is still unknown. */
export type SourceSubscriptionDirectory = {
  items: SourceChannel[]
  cursor?: string
}

export type SourceVideo = {
  id: string
  title: string
  description?: string
  // a channel's featured video description as runs, with outbound links unwrapped
  descriptionRuns?: SourceTextRun[]
  descriptionSnippet?: string
  // a search row's excerpt, with the query's words as bold runs
  snippetRuns?: SourceTextRun[]
  thumbnail?: string
  thumbnailSrcset?: string
  animatedThumbnail?: string
  /** Optional parameters from this card's inline-playback endpoint, carried from preview to Watch. */
  inlinePlayerParams?: string
  // the label youtube.com draws in the still's top corner, such as New
  thumbnailBadge?: string
  durationSeconds?: number
  // youtube.com draws a music note before a song's length
  isMusic?: boolean
  viewCount?: string
  // youtube.com draws a play arrow before this row's view count
  viewCountIcon?: boolean
  publishedText?: string
  // what youtube.com draws between this row's view count and date, sent with a lockup (a space today); a bullet otherwise
  metaDelimiter?: string
  // ISO 8601, only on a channel's uploads: exact off its feed, about right off its Videos tab's '6d ago'
  publishedAt?: string
  isLive?: boolean
  progressPercent?: number
  isUpcoming?: boolean
  isMostRelevant?: boolean
  isMembersOnly?: boolean
  isShort?: boolean
  // a Shorts tile's reel sequence, which the pager reads to move through that tile's channel or search as youtube.com does
  shortsSequence?: string
  badges: string[]
  // a film's picture stands upright
  verticalPoster?: boolean
  // a collaboration's first channel, when the answer lists them
  channel?: SourceChannel
  /** Only a search row carries them, with upstream's heading for the list ('3 chapters in this video'). */
  chapters?: SourceChapter[]
  chaptersTitle?: string
  /** The one of them that fits the search, where upstream names it. */
  matchingChapter?: SourceChapter
  /**
   * Set only on a video two or more channels made (a collaboration): its byline as youtube.com prints it, one part per
   * name ('Cleo Abram', 'and Marques Brownlee', or 'and 2 more'). And on a film whose maker has no page.
   */
  byline?: SourceBylinePart[]
  // a collaboration's channels, as the choice youtube.com opens from its avatars lists them; a channel's Videos tab has none
  collaborators?: SourceChannel[]
  notInterestedToken?: string
  dontRecommendToken?: string
}

export type SourceBylinePart = {
  text: string
  isVerified?: boolean
  isVerifiedArtist?: boolean
}

export type SourceVideoPage = {
  items: SourceVideo[]
  /** Community posts delivered alongside the videos on a subscriptions page. */
  posts?: SourcePost[]
  // Required rather than optional so the compiler names every page builder
  playlists: SourcePlaylist[]
  cursor?: string
}

export type SourceVideoSection = {
  title?: string
  items: SourceVideo[]
}

// Deliberately NOT a SourceVideo: a SourceVideo would need a fabricated title for every slide after the first
export type SourceShort = {
  id: string
  poster?: string
  title?: string
}

export type SourceShortsPage = {
  items: SourceShort[]
  cursor?: string
}

export type SourceShortPill = {
  text: string
  /** A path of youtube.com, which the app's routes take as it is. None where the pill opens nothing here. */
  url?: string
  /** The song or sound of the Short. */
  isSound?: boolean
}

/** What youtube.com's Shorts player says of a Short beyond its watch page. */
export type SourceShortOverlay = {
  pills: SourceShortPill[]
  howThisWasMade?: SourceHowThisWasMade
}

export type SourceHistoryActivityLink = {
  label: string
  url: string
}

export type SourceSectionedVideoPage = {
  sections: SourceVideoSection[]
  cursor?: string
  isPaused?: boolean
  manageUrl?: string
  activityLinks?: SourceHistoryActivityLink[]
}

export type SourceFeedChip = {
  id: string
  label: string
  selected: boolean
}

export type SourceHomeNewsShelf = {
  title: string
  videos: SourceVideo[]
}

export type SourceHomePage = {
  posts?: SourcePost[]
  playlists?: SourcePlaylist[]
  newsShelves?: SourceHomeNewsShelf[]
  items: SourceVideo[]
  shorts: SourceVideo[]
  cursor?: string
}

export type SourceHomeFeed = SourceHomePage & {
  chips: SourceFeedChip[]
}

export type SourceSearchUploadDate = 'ALL' | 'TODAY' | 'WEEK' | 'MONTH' | 'YEAR'

export type SourceSearchType = 'ALL' | 'VIDEO' | 'SHORTS' | 'CHANNEL' | 'PLAYLIST' | 'MOVIE'

export type SourceSearchDuration = 'ALL' | 'UNDER_THREE_MINS' | 'UNDER_FOUR_MINS' | 'THREE_TO_TWENTY_MINS' | 'OVER_TWENTY_MINS'

export type SourceSearchSort = 'RELEVANCE' | 'POPULARITY'

export type SourceSearchFeature =
  | 'HD' | 'SUBTITLES' | 'CREATIVE_COMMONS' | 'THREE_D' | 'LIVE'
  | 'PURCHASED' | 'FOUR_K' | 'THREE_SIXTY' | 'LOCATION' | 'HDR' | 'VR180'

export type SourceSearchFilters = {
  uploadDate?: SourceSearchUploadDate
  type?: SourceSearchType
  duration?: SourceSearchDuration
  sortBy?: SourceSearchSort
  features?: SourceSearchFeature[]
  // youtube.com's Unwatched chip
  unwatched?: boolean
  // youtube.com's "Search instead for" verbatim override (sp=QgIIAQ==)
  exact?: boolean
  // youtube.com's "Show anyway" (sp=8AEB), for the results it holds back behind `SourceSearchPage.help`
  anyway?: boolean
}

export type SourceSearchCorrectionKind = 'SHOWING_RESULTS_FOR' | 'DID_YOU_MEAN'

/** Spelling correction or verbatim "Search instead for" notice emitted by YouTube search. */
export type SourceSearchCorrection = {
  kind: SourceSearchCorrectionKind
  label: string
  correctedQuery: string
  originalLabel?: string
  originalQuery?: string
}

/** Explicit empty-search notice emitted by YouTube (BackgroundPromo) when no matches exist. */
export type SourceSearchNotice = {
  title: string
  body?: string
}

// A mix has no playlist page: it plays at /watch on `videoId` inside its list
export type SourceMix = {
  id: string
  title: string
  thumbnail?: string
  videoId: string
}

// The card youtube.com puts above the results of an artist or channel search
export type SourceSearchCard = {
  channel: SourceChannel
  mix?: SourceMix
  videos: SourceVideo[]
}

// "Latest from" a channel as result rows, a row of video cards ("People also search for"), or a row of Shorts
export type SourceSearchShelf = {
  title: string
  // the line under a row of cards' title: 'People also search for'
  subtitle?: string
  videos: SourceVideo[]
  // `videos` scroll sideways as cards rather than stacking as result rows
  horizontal?: boolean
  // how many of `videos` upstream shows before the rest fold behind a button
  collapsedCount?: number
  shorts: SourceVideo[]
}

export type SourceTopicVideo = {
  id: string
  title: string
  thumbnail?: string
  durationSeconds?: number
  // as upstream prints it: 'Minecraft • 172K • 11h ago' under the newest video, '301K • 3d ago' in the list
  subtitle?: string
  channel?: SourceChannel
  // the names of a video by several channels, which open no one's page: 'Gordon Ramsay and Tilly Ramsay'
  byline?: string
  // ISO 8601, on a video not yet out, whose date upstream leaves for the page to print
  scheduledAt?: string
}

// The card youtube.com puts in the right column of a broad search, a game or channel for one: the topic, its newest video and more
export type SourceSearchTopic = {
  title: string
  // 'Video game • Released: 2009' or '@mkbhd'
  subtitle?: string
  // the topic's own channel, which the title and View all open. An album's open its playlist
  channelId?: string
  playlistId?: string
  // an album's picture, and the button on it: 'Play album'
  cover?: string
  playLabel?: string
  avatar?: string
  // true when the header is a channel card (left avatar and Subscribe) rather than a game or league topic
  isChannel?: boolean
  isVerified?: boolean
  isVerifiedArtist?: boolean
  hero?: SourceTopicVideo
  videos: SourceTopicVideo[]
}

// The tag sits ALONGSIDE the entity's own fields rather than wrapping them, and `kind` is not in the schema
export type SourceSearchResult =
  | (SourceVideo & { kind: 'video' })
  | (SourceChannel & { kind: 'channel' })
  | (SourcePlaylist & { kind: 'playlist' })
  | (SourceSearchCard & { kind: 'card' })
  | (SourceSearchShelf & { kind: 'shelf' })

/** A helpline's website, chat or telephone number. Without a url the label is all there is. */
export type SourceSearchHelpLink = {
  kind: 'WEBSITE' | 'CHAT' | 'PHONE'
  label: string
  url?: string
}

/** The panel with a helpline that youtube.com puts first on a search about self-harm and the like. */
export type SourceSearchHelp = {
  title: string
  body?: string
  links: SourceSearchHelpLink[]
  // 'Free · Confidential · Hours: Available 24 hours'
  details?: string
  // only while the results are held back: upstream's sentence about them, and the label of the link that shows them
  notice?: string
  showLabel?: string
}

export type SourceSearchPage = {
  results: SourceSearchResult[]
  help?: SourceSearchHelp
  // only on a search's first page
  topic?: SourceSearchTopic
  correction?: SourceSearchCorrection
  emptyNotice?: SourceSearchNotice
  refinements: string[]
  estimatedResults?: number
  cursor?: string
}

export type SourceHashtagTab = 'ALL' | 'SHORTS'

export type SourceHashtagPage = {
  tag: string
  title: string
  stats?: string
  tab: SourceHashtagTab
  availableTabs: SourceHashtagTab[]
  items: SourceVideo[]
  cursor?: string
}

/**
 * One suggestion for the search box, `query` being what it searches for. `name` is set when upstream ties it to a
 * person, a thing or a channel (then `channelId`), with what that is in `description` and its `photo`.
 */
export type SourceSearchSuggestion = {
  query: string
  name?: string
  description?: string
  photo?: string
  channelId?: string
}

export type SourceChannelTab =
  | 'HOME' | 'VIDEOS' | 'SHORTS' | 'LIVE' | 'RELEASES'
  | 'PODCASTS' | 'COURSES' | 'SHOWS' | 'PLAYLISTS' | 'COMMUNITY' | 'STORE' | 'CHANNELS' | 'ABOUT' | 'SEARCH'

export type SourceNotification = {
  id: string
  message: string
  sentText?: string
  avatar?: string
  thumbnail?: string
  videoId?: string
  channelId?: string
  contentType?: 'VIDEO' | 'LIVESTREAM' | 'POST' | 'OTHER'
  read?: boolean
}

export type SourceNotificationPage = {
  items: SourceNotification[]
  cursor?: string
}

export type SourceChannelLink = {
  title: string
  // where the link goes, never upstream's redirect page
  url: string
  displayUrl?: string
}

export type SourceChannelAbout = {
  description?: string
  biography?: string
  country?: string
  joinedDateText?: string
  viewCountText?: string
  subscriberCountText?: string
  videoCountText?: string
  canonicalUrl?: string
  links: SourceChannelLink[]
}

export type SourcePostPollChoice = {
  text: string
  votePercentage?: string
  image?: string
}

export type SourcePostPoll = {
  totalVotesText?: string
  choices: SourcePostPollChoice[]
}

/** The part of a video that a clip made on youtube.com plays, in seconds. */
export type SourceClip = { videoId: string, start: number, end: number, title?: string, author?: string }

export type SourcePost = {
  id: string
  author?: SourceChannel
  text: string
  runs?: SourceTextRun[]
  publishedText?: string
  voteCountText?: string
  likeStatus?: SourceLikeStatus
  actionsToken?: string
  isCreator?: boolean
  isMembersOnly?: boolean
  membersOnlyLabel?: string
  // as the Posts tab shows it ("1K"); absent where youtube.com shows none, as on the post's own page
  commentCountText?: string
  // upstream's spoken form of the count ("1K comments")
  commentCountLabel?: string
  attachedVideo?: SourceVideo
  attachedPlaylist?: SourcePlaylist
  attachedImage?: string
  attachedImages?: string[]
  // what stands in place of a video that is not public any more ("This video isn't publicly available")
  unavailableVideoText?: string
  // a quiz too, whose choices have no percentages
  poll?: SourcePostPoll
  // the post that this one shares, which alone has likes and comments
  shared?: SourcePost
}

export type SourcePostPage = {
  items: SourcePost[]
  cursor?: string
}

export type SourceCommunityPage = {
  available: boolean
  channelId?: string
  title?: string
  avatar?: string
  sortOptions: string[]
  appliedSort?: string
  posts: SourcePostPage
}

// a game's own channel, which youtube.com pictures by the game's box art
export type SourceGame = {
  id: string
  title: string
  boxArt?: string
  viewersText?: string
}

// One kind of item per row upstream, but nothing stops a row mixing them, so each list is kept rather than a tagged union.
// Shorts among videos stand in `videos` too, each in its place, and Shorts alone only in `shorts`.
export type SourceChannelShelf = {
  title: string
  subtitle?: string
  // upstream's own path, which the app's routes take as they are
  url?: string
  // starts the playlist that the row shows, at its first video
  playAllUrl?: string
  // a row of full-size cards that opens to all of them, as youtube.com draws a topic channel's rows; otherwise it scrolls
  expandable?: boolean
  // the channel's own uploads, whose rows youtube.com prints without the channel's name
  uploads?: boolean
  // one video across the column with its description and no heading, as the live programme that leads a news channel's Home
  lead?: boolean
  videos: SourceVideo[]
  shorts: SourceVideo[]
  playlists: SourcePlaylist[]
  channels: SourceChannel[]
  games: SourceGame[]
  posts: SourcePost[]
}

export type SourceChannelHome = {
  featured?: SourceVideo
  shelves: SourceChannelShelf[]
  // upstream's own line for a Home it does not serve in this region ("This page is not available.")
  message?: string
}

export type SourceChannelPage = {
  channel: SourceChannel
  videos: SourceVideoPage
  availableTabs: SourceChannelTab[]
  tab: SourceChannelTab
  sortOptions: string[]
  appliedSort?: string
  // the sorts sit in one dropdown chip, as on the Live tab, and `filterOptions` are the chips after it
  sortMenu: boolean
  filterOptions: string[]
  appliedFilter?: string
  // only on the Home tab
  home?: SourceChannelHome
  // Creator tiles from Home, in first appearance order, only on the Channels tab.
  featuredChannels?: SourceChannel[]
  // only on the Store tab
  store?: SourceStoreShelf[]
  // only on the Posts tab; later pages continue through communityPosts with its cursor
  posts?: SourcePostPage
}

export type SourceProduct = {
  title: string
  // the product's page on its store, never upstream's redirect page
  url: string
  thumbnail?: string
  // "Unavailable" in place of the price when upstream prints that
  price?: string
  // the price of a reduced product before
  oldPrice?: string
  priceNote?: string
  merchant?: string
}

export type SourceStoreShelf = {
  title: string
  scrolls?: boolean
  products: SourceProduct[]
}

/**
 * Leads the message `channel` rejects with when upstream answers with its own line in place of the channel, such as
 * "This channel does not exist.", which follows it word for word. Only an error's message crosses the realms.
 */
export const CHANNEL_UNAVAILABLE = 'youtube: channel unavailable: '

/** The message `channel` rejects with when a handle names no channel, where youtube.com answers with its 404 page. */
export const CHANNEL_NOT_FOUND = 'youtube: no channel has this handle'

/**
 * Leads the message `playlist` rejects with when upstream answers with its own line in place of the playlist, such as
 * "The playlist does not exist.", which follows it word for word.
 */
export const PLAYLIST_UNAVAILABLE = 'youtube: playlist unavailable: '

export type SourceWatchPlaylist = {
  id: string
  title?: string
  author?: string
  items: SourceVideo[]
  /** The place in `items` of the one that plays. */
  currentIndex?: number
  /** How many videos of the playlist stand before the first of `items`: YouTube sends 200 on each side of the one that plays. */
  offset?: number
  /** How many videos the whole playlist has. */
  total?: number
  isInfinite?: boolean
}

export type SourceWatchMeta = {
  id: string
  /** Upstream's own line for a video that no longer exists, which youtube.com shows in place of the whole page. */
  unavailableText?: string
  /** What it takes to watch a film, as YouTube's label under its title says it: "Buy or rent", "Free with ads". */
  offerText?: string
  /** Set on the page stored with a kept video, which stands in while YouTube gives none. */
  isStored?: true
  isLive?: boolean
  isMembersOnly?: boolean
  /** youtube.com's other labels under the title: "AI", "Auto-dubbed", "Fundraiser", a film's "Buy or rent" and "PG-13". */
  badges?: string[]
  /** True when youtube.com's watch page has no comments section at all, as on a members-only or private video. */
  commentsHidden?: boolean
  /** True where youtube.com says "Comments are turned off". */
  commentsOff?: boolean
  /** A finished stream or premiere whose chat can be replayed with `liveChatReplay`. */
  hasChatReplay?: boolean
  /** A live stream or a coming one whose chat is turned off. */
  isChatOff?: boolean
  concurrentViewers?: number
  title?: string
  /** Set for a title with a link in it, which is a hashtag. */
  titleRuns?: SourceTextRun[]
  viewCountText?: string
  publishedDateText?: string
  shortViewCountText?: string
  relativeDateText?: string
  hashtags: string[]
  /** What else upstream names beside the counts, each with its address: a podcast, a place, a rank in a chart. */
  superTitle?: SourceTextRun[]
  likeCount?: number
  likeCountText?: string
  commentCountText?: string
  /** YouTube's line on who a broadcaster is, with the link to its source. */
  publisherNote?: SourceTextRun[]
  description?: string
  descriptionRuns: SourceTextRun[]
  likeStatus?: SourceLikeStatus
  // a collaboration's first channel
  channel?: SourceChannel
  /** Set only on a video two or more channels made, as on SourceVideo; its channels carry their subscribe state. */
  byline?: SourceBylinePart[]
  collaborators?: SourceChannel[]
  related: SourceVideo[]
  /** The mixes, playlists, albums and courses that youtube.com has among them. */
  relatedPlaylists?: SourcePlaylist[]
  relatedCursor?: string
  relatedChips: SourceFeedChip[]
  /** The video youtube.com's own autoplay moves on to, often not the first related one. */
  autoplayId?: string
  playlist?: SourceWatchPlaylist
  /** In playback order, and empty when the video has none. */
  chapters: SourceChapter[]
  /** Normalized engagement heat markers spanning the timeline, empty when unavailable. */
  heatmap: SourceHeatMarker[]
  /** What youtube.com's description section "Transcript" opens, absent for a video without one. */
  transcriptPanel?: SourceTranscriptPanel
  /** YouTube-supplied AI video summary shown in the expanded description, absent when unavailable. */
  summary?: SourceVideoSummary
  /** YouTube's "How this was made" disclosure section (e.g. Auto-dubbed, Altered or synthetic content), absent when unavailable. */
  howThisWasMade?: SourceHowThisWasMade
  /** youtube.com's description section "Music", absent for a video without one. */
  music?: SourceMusicSection
  /** The other boxes of youtube.com's description: an album, a podcast, a game, people, a course. */
  shelves?: SourceDescriptionShelf[]
  /** What youtube.com's details say beside the date and the counts: an official song's artist, a film's rating, a notice. */
  details?: SourceDetailRow[]
  /** The card for the video's channel that ends youtube.com's expanded description. */
  channelCard?: SourceChannelCard
  /** What youtube.com slides over the player at set times, each opening the channel card's info cards; empty without. */
  cardTeasers: SourceCardTeaser[]
  /** YouTube Hype points, leaderboard rank, and award eligibility, omitted when unavailable. */
  hype?: SourceWatchHype
}

export type SourceVideoSummary = {
  title: string
  label?: string
  subtitle?: string
  paragraphs: string[]
}

export type SourceHowThisWasMade = {
  title: string
  header?: string
  body: string
  bodyRuns: SourceTextRun[]
}

export type SourceHypeInfoPanel = {
  panelId: string
  params: string
}

export type SourceWatchHype = {
  pointsText?: string
  exactPointsText?: string
  rankText?: string
  leaderboardUrl?: string
  canHype: boolean
  infoPanel?: SourceHypeInfoPanel
}

export type SourceHypeStat = {
  value: string
  label: string
}

export type SourceHypeInfoSection = {
  title?: string
  body: string
}

export type SourceHypeInfo = {
  stats: SourceHypeStat[]
  sections: SourceHypeInfoSection[]
  remainingText?: string
  requiresSignIn?: boolean
}

export type SourceHypeLeaderboardEntry = {
  rankBadge?: string
  video: SourceVideo
}

export type SourceHypeShelf = {
  title: string
  playlistId?: string
  entries: SourceHypeLeaderboardEntry[]
}

export type SourceHypeLeaderboard = {
  title: string
  shelves: SourceHypeShelf[]
}

export type SourceHypeAwardResult = {
  videoId: string
  pointsText?: string
  exactPointsText?: string
  pointsAddedText?: string
  remainingText?: string
  canHypeAgain?: boolean
  infoPanel?: SourceHypeInfoPanel
}

export type SourceCardTeaser = {
  text: string
  /** Where in the video it slides in. */
  startMs: number
  /** How long it stays before it collapses to the player's "i". */
  durationMs: number
}

export type SourceDescriptionShelf = {
  title: string
  /** "1 person" */
  subtitle?: string
  /** Each opens its url, if anything. */
  cards: SourceInfoCard[]
}

export type SourceDetailRow = {
  label: string
  runs: SourceTextRun[]
}

/** A card a creator added, which youtube.com lists under the channel card; it opens one of the video, channel or url. */
export type SourceInfoCard = {
  title: string
  /** "by BeckyGVEVO" for a video, the subscriber count for a channel, the call to action for a link. */
  subtitle?: string
  thumbnail?: string
  /** A video's length, or how many a course has ("10 lessons"), as its thumbnail shows it. */
  duration?: string
  videoId?: string
  channelId?: string
  /** A page outside youtube.com, past its redirect page. In a shelf a path of youtube.com. */
  url?: string
}

export type SourceSong = {
  title: string
  artist?: string
  album?: string
  thumbnail?: string
  /** The song's own video, which its card opens; absent when the card opens nothing. */
  videoId?: string
}

export type SourceMusicSection = {
  /** As the section heads its songs, "1 song". */
  countText?: string
  songs: SourceSong[]
  /** The channel its Music button opens. */
  channelId?: string
}

export type SourceChannelCard = {
  id: string
  name: string
  avatar?: string
  subscriberCountText?: string
  /** youtube.com's addresses of the card's Videos and About buttons, such as /channel/UC.../videos. */
  videosUrl?: string
  aboutUrl?: string
  /** The channel's own links, such as its Instagram. */
  links: SourceChannelLink[]
  /** The info cards, which the player's "i" and its teasers open. */
  cards: SourceInfoCard[]
}

/** The get_panel arguments of a video's transcript, as youtube.com's description button sends them. */
export type SourceTranscriptPanel = {
  panelId: string
  params: string
}

export type SourceTranscriptLine = {
  startSeconds: number
  /** As youtube.com prints it, "1:02". */
  timestamp: string
  text: string
}

/** One per chapter, titled "Chapter 1: ...", or a single untitled one for a video without chapters. */
export type SourceTranscriptSection = {
  title?: string
  /** The chapter's start, which its heading seeks to; absent with the title. */
  startSeconds?: number
  lines: SourceTranscriptLine[]
}

export type SourceTranscript = {
  sections: SourceTranscriptSection[]
  /** What `transcriptSearch` takes with a query; absent on a search's own answer. */
  searchToken?: string
}

export type SourceChapter = {
  title: string
  startSeconds: number
  thumbnail?: string
}

export type SourceHeatMarker = {
  startMs: number
  durationMs: number
  intensity: number
}

export type SourceTextRun = {
  text: string
  bold?: boolean
  url?: string
  videoId?: string
  startSeconds?: number
  browseId?: string
  emojiUrl?: string
  emojiLabel?: string
}

export type SourceLiveChatMessageKind =
  | 'TEXT'
  | 'PAID'
  | 'STICKER'
  | 'MEMBERSHIP'
  | 'GIFT_MEMBERSHIP'
  | 'GIFT'
  | 'SYSTEM'

export type SourceLiveChatBadge = {
  label: string
  iconUrl?: string
  kind?: string
  backgroundColor?: string
  textColor?: string
}

export type SourceLiveChatMessage = {
  id: string
  kind?: SourceLiveChatMessageKind
  author?: SourceChannel
  text: string
  runs: SourceLiveChatRun[]
  timestampText?: string
  isOwner?: boolean
  isModerator?: boolean
  isMember?: boolean
  badges?: SourceLiveChatBadge[]
  purchaseAmountText?: string
  headerBackgroundColor?: string
  bodyBackgroundColor?: string
  headerPrimaryText?: string
  headerSubtext?: string
  stickerUrl?: string
  stickerLabel?: string
  iconType?: string
  /** On a replay only: the point of the video the line was said at, in milliseconds. */
  offsetMs?: number
}

export type SourceLiveChatInputStatus = 'ENABLED' | 'RESTRICTED' | 'SIGN_IN_REQUIRED'

export type SourceLiveChatInputState = {
  status: SourceLiveChatInputStatus
  restrictionMessage?: string
  restrictionMode?: string
  placeholder?: string
  maxLength?: number
  slowModeSeconds?: number
}

export type SourceLiveChatLeaderboardEntryPoint = {
  label: string
  panelId: string
  params: string
}

export type SourceLiveChatLeaderboardItem = {
  rank: string
  displayName: string
  avatar?: string
  points?: string
  badgeLabel?: string
  badgeBackgroundColor?: string
  badgeTextColor?: string
}

export type SourceLiveChatLeaderboard = {
  title: string
  items: SourceLiveChatLeaderboardItem[]
}

export type SourceLiveChatPollChoice = {
  id: string
  text: string
  runs: SourceLiveChatRun[]
  votePercentage?: string
  voteRatio?: number
  selected?: boolean
  voteParams?: string
}

export type SourceLiveChatPoll = {
  id: string
  question: string
  questionRuns: SourceLiveChatRun[]
  metadataText?: string
  choices: SourceLiveChatPollChoice[]
  finished?: boolean
}

export type SourceLiveChatTickerItem = {
  id: string
  label: string
  avatar?: string
  authorName?: string
  backgroundColor?: string
  textColor?: string
  durationSeconds?: number
  detailText?: string
}

/** youtube.com's two replays: TOP leaves out what upstream filters as likely spam, ALL keeps everything. */
export type SourceChatReplayView = 'TOP' | 'ALL'

export type SourceLiveChatRun = SourceTextRun & {
  emojiUrl?: string
  emojiLabel?: string
}

export type SourceLiveChatEmoji = {
  id: string
  shortcut: string
  url: string
  group?: 'channel' | 'youtube'
  locked?: boolean
  lockReason?: string
}

export type SourceLiveChatPinnedMessage = {
  id: string
  header?: string
  message: SourceLiveChatMessage
}

export type SourceLiveChatPage = {
  items: SourceLiveChatMessage[]
  cursor?: string
  // The client holds the transcript, so a removal has to travel as its own instruction
  removedIds?: string[]
  removedAuthorIds?: string[]
  disabled?: boolean
  pinned?: SourceLiveChatPinnedMessage
  pinnedCleared?: boolean
  customEmojis?: SourceLiveChatEmoji[]
  inputState?: SourceLiveChatInputState
  leaderboard?: SourceLiveChatLeaderboardEntryPoint
  poll?: SourceLiveChatPoll
  pollCleared?: boolean
  tickerItems?: SourceLiveChatTickerItem[]
  reactionBurst?: number
}

export type SourceComment = {
  id: string
  author?: SourceChannel
  text: string
  runs: SourceTextRun[]
  publishedText?: string
  likeCountText?: string
  /** Aggregate supplied for this comment ID. youtubei.js CommentView exposes only the viewer's isDisliked flag. */
  dislikeCount?: number
  replyCount?: number
  isPinned?: boolean
  pinnedText?: string
  isHearted?: boolean
  heartAvatar?: string
  heartTooltip?: string
  isLiked?: boolean
  isDisliked?: boolean
  isCreator?: boolean
  /** The mark of a paying member of the channel: its picture, and 'Member (6 months)'. */
  memberBadge?: { url: string, label?: string }
  repliesCursor?: string
  replies?: SourceComment[]
  // Opaque handle for this comment's like, dislike and reply endpoints; it carries YouTube's own action params, so any engine can act on it
  actionsToken?: string
}

export type SourceCommentSort = 'TOP' | 'NEWEST'

export type SourceCommentPage = {
  items: SourceComment[]
  cursor?: string
  disabled?: boolean
  countText?: string
  customEmojis?: SourceLiveChatEmoji[]
}

export type SourcePlaylist = {
  id: string
  title: string
  /** Whose it is as its card says it, which names every artist of an album. A text, as those names lead to one channel only. */
  maker?: string
  description?: string
  thumbnail?: string
  videoCountText?: string
  viewCountText?: string
  updatedText?: string
  privacy?: string
  isEditable?: boolean
  canDelete?: boolean
  canReorder?: boolean
  /** Set transiently on addToPlaylist results so callers can position the new entry. */
  addedSetVideoId?: string
  /** What an album has in place of a channel ('BLACKPINK • Album'). */
  bylineText?: string
  /** '28 unavailable videos are hidden': the count holds them, the rows do not. */
  hiddenVideosText?: string
  channel?: SourceChannel
  // what upstream calls its page: 'View full playlist', 'View full course' or 'View full podcast'
  pageLabel?: string
  // set on a mix, which has no page: the video it opens, with itself beside it
  mixVideoId?: string
  // who is in a mix: 'Ed Sheeran, Charlie Puth, Daddy Yankee, and more'
  mixNames?: string
}

// A playlist entry WRAPS its video instead of extending it: `setVideoId` identifies the slot, and the same video can sit in a playlist twice
export type SourcePlaylistItem = {
  video: SourceVideo
  setVideoId?: string
  // 1-BASED, unlike SourceWatchPlaylist.currentIndex and watch()'s playlistIndex
  index?: number
}

export type SourcePlaylistPage = {
  playlist: SourcePlaylist
  items: SourcePlaylistItem[]
  cursor?: string
}

export type SourcePlaylistListPage = {
  items: SourcePlaylist[]
  cursor?: string
}

/** One channel of a signed-in Google account. `authUser` is the multi-login session index ('1', '2', ...; absent for '0'). `brandPageId` is a brand channel's page ID, absent on the account's own. */
export type SourceAccount = {
  authUser?: string
  email?: string
  brandPageId?: string
  name?: string
  avatar?: string
  handle?: string
  selected?: boolean
  hasChannel?: boolean
}

export type SourceSession = {
  signedIn: boolean
  name?: string
  avatar?: string
  handle?: string
  accounts: SourceAccount[]
}

export type SourceAccountSettingsPageKind = 'NOTIFICATIONS' | 'PRIVACY'

export type SourceAccountSettingKind = 'TOGGLE' | 'DROPDOWN'

export type SourceAccountSettingDropdownOption = {
  label: string
  description?: string
  selected: boolean
  actionToken?: string
}

export type SourceAccountSettingItem = {
  id: string
  kind: SourceAccountSettingKind
  title: string
  description?: string
  enabled?: boolean
  disabled?: boolean
  enableToken?: string
  disableToken?: string
  options?: SourceAccountSettingDropdownOption[]
}

export type SourceAccountSettingSection = {
  id: string
  title?: string
  description?: string
  items: SourceAccountSettingItem[]
}

export type SourceAccountSettingsPage = {
  kind: SourceAccountSettingsPageKind
  title?: string
  description?: string
  sections: SourceAccountSettingSection[]
}

export type Source = {
  id: string
  /** Interface reads have separate continuations and must leave the viewer's Home refresh history alone. */
  home(chip?: string, cursor?: string, purpose?: 'interface'): Promise<SourceHomeFeed>
  // There is no Shorts DESTINATION feed to fall back on: `FEshorts` parses to an empty response
  // `sequence` is a Shorts tile's own, which keeps the feed in that tile's channel or search
  shorts(seed?: string, cursor?: string, sequence?: string): Promise<SourceShortsPage>
  shortOverlay(id: string): Promise<SourceShortOverlay>
  subscriptions(cursor?: string): Promise<SourceVideoPage>
  history(cursor?: string, query?: string): Promise<SourceSectionedVideoPage>
  clips(cursor?: string): Promise<SourceVideoPage>
  // `all` follows the list past its first page, at a cost of one request per page
  subscribedChannels(all?: boolean): Promise<SourceChannel[]>
  subscriptionDirectory(cursor?: string): Promise<SourceSubscriptionDirectory>
  // A channel's newest long uploads, read off its public feed, or its Videos tab when the feed fails; a channel id that is not of the `UC` form is refused
  // `everyKind` adds its Shorts and live streams, and fails for a channel that has no such feed
  channelUploads(channelId: string, includeDurations?: boolean, everyKind?: boolean): Promise<SourceVideo[]>
  // What a row of a list says of each video at the moment: its length, whether it is live or to come. One that is gone is left out
  videosNow(ids: readonly string[]): Promise<SourceVideo[]>
  // A channel's name and picture alone, in the smallest answer there is
  channelPicture(id: string): Promise<SourceChannel | undefined>
  search(query: string, filters?: SourceSearchFilters, cursor?: string): Promise<SourceSearchPage>
  hashtag(tag: string, tab?: SourceHashtagTab, cursor?: string): Promise<SourceHashtagPage>
  // Not an InnerTube call: every keystroke that reaches it is a tunneled round trip, so the caller is expected to debounce
  searchSuggestions(query: string, previousQuery?: string): Promise<SourceSearchSuggestion[]>
  video(id: string): Promise<SourceVideo | undefined>
  // In the browser's language, where all else is in English. A video that nobody can watch has none
  videoTitles(ids: readonly string[]): Promise<{ id: string, title: string }[]>
  videoDescription(id: string): Promise<string | undefined>
  // `id` is a UC id or a youtube.com channel path without its leading slash: `@handle`, `c/<name>` or `user/<name>`
  channel(id: string, tab?: SourceChannelTab, sort?: string, query?: string, cursor?: string, filter?: string): Promise<SourceChannelPage>
  channelLiveVideo(channelId: string): Promise<string | undefined>
  channelAbout(id: string): Promise<SourceChannelAbout | undefined>
  channelTags(id: string): Promise<string[]>
  communityPosts(channelId: string, cursor?: string): Promise<SourcePostPage>
  channelCommunity(channelId: string, sort?: string, cursor?: string): Promise<SourceCommunityPage>
  // undefined when youtube.com has no post under that id
  post(id: string): Promise<SourcePost | undefined>
  // undefined when youtube.com has no clip under that id
  clip(id: string): Promise<SourceClip | undefined>
  // `playlistIndex` is 0-based; the server corrects an out-of-range one, so the honoured position is the one on the result
  watch(id: string, playlistId?: string, playlistIndex?: number): Promise<SourceWatchMeta | undefined>
  hypeInfo(panelId: string, params: string): Promise<SourceHypeInfo>
  hypeLeaderboard(): Promise<SourceHypeLeaderboard>
  transcript(panelId: string, params: string): Promise<SourceTranscript>
  // the lines whose text matches `query`, by youtube.com's own search; `token` comes from the transcript's answer
  transcriptSearch(token: string, query: string): Promise<SourceTranscript>
  comments(videoId: string, sort?: SourceCommentSort, cursor?: string): Promise<SourceCommentPage>
  // `channelId` is the post's author: upstream keys a post's comments by both
  postComments(postId: string, channelId: string, sort?: SourceCommentSort, cursor?: string): Promise<SourceCommentPage>
  commentReplies(cursor: string): Promise<SourceCommentPage>
  translateComment(text: string, targetLanguage: string): Promise<string>
  // Polled rather than streamed: the session drains whatever actions arrived since the previous cursor
  liveChat(videoId: string, cursor?: string, view?: SourceChatReplayView): Promise<SourceLiveChatPage>
  liveChatLeaderboard(panelId: string, params: string): Promise<SourceLiveChatLeaderboard>
  /**
   * A finished stream's or premiere's chat, as pages of lines placed by `offsetMs`. Without a cursor it starts at
   * `offsetMs`, with some lines from before that point; a cursor continues past the previous page and ignores
   * `offsetMs`. A page with no cursor is the end of the replay, and `disabled` means the video has none.
   */
  liveChatReplay(videoId: string, offsetMs: number, view?: SourceChatReplayView, cursor?: string): Promise<SourceLiveChatPage>
  relatedVideos(cursor: string): Promise<SourceVideoPage>
  playlists(cursor?: string): Promise<SourcePlaylistListPage>
  playlist(id: string, cursor?: string): Promise<SourcePlaylistPage>
  notifications(cursor?: string): Promise<SourceNotificationPage>
  unseenNotificationCount(): Promise<number>
  /** Reject an unavailable check. A signed-in result with no rows is a completed account list. */
  session(): Promise<SourceSession>
  accountSettings(page: SourceAccountSettingsPageKind): Promise<SourceAccountSettingsPage>
  // Writes resolve to the affected entity: only identity and the changed fields are meaningful, the rest is placeholders
  rateVideo(id: string, status: SourceLikeStatus): Promise<SourceWatchMeta>
  removeFromHistory(videoId: string): Promise<string>
  clearHistory(): Promise<boolean>
  setHistoryPaused(paused: boolean): Promise<boolean>
  hypeVideo(videoId: string): Promise<SourceHypeAwardResult>
  submitFeedback(token: string): Promise<boolean>
  setAccountSetting(token: string): Promise<boolean>
  markNotificationRead(id: string): Promise<string>
  dismissNotifications(ids: string[]): Promise<string[]>
  postComment(videoId: string, text: string): Promise<boolean>
  commentOnPost(postId: string, channelId: string, text: string): Promise<boolean>
  sendLiveChatMessage(videoId: string, text: string): Promise<boolean>
  voteLiveChatPoll(videoId: string, pollId: string, voteParams: string): Promise<boolean>
  closeLiveChat(videoId: string): Promise<boolean>
  replyToComment(actionsToken: string, text: string): Promise<boolean>
  rateComment(actionsToken: string, status: SourceLikeStatus): Promise<SourceComment>
  ratePost(actionsToken: string, status: SourceLikeStatus, currentStatus?: SourceLikeStatus): Promise<SourcePost>
  setSubscribed(channelId: string, subscribed: boolean): Promise<SourceChannel>
  setNotificationLevel(channelId: string, level: SourceNotificationLevel): Promise<SourceChannel>
  /** `shown` is what their cards showed of the videos, for a playlist of FTube's own. */
  addToPlaylist(playlistId: string, videoIds: string[], shown?: SavedVideo[]): Promise<SourcePlaylist>
  removeFromPlaylist(playlistId: string, setVideoIds: string[]): Promise<SourcePlaylist>
  createPlaylist(title: string, videoIds?: string[], privacy?: SourcePlaylistPrivacy, description?: string, shown?: SavedVideo[]): Promise<SourcePlaylist>
  deletePlaylist(id: string): Promise<string>
  renamePlaylist(id: string, title: string): Promise<SourcePlaylist>
  setPlaylistDescription(id: string, description: string): Promise<SourcePlaylist>
  setPlaylistPrivacy(id: string, privacy: SourcePlaylistPrivacy): Promise<SourcePlaylist>
  movePlaylistItem(playlistId: string, setVideoId: string, afterSetVideoId?: string): Promise<SourcePlaylist>
}

export type SourceApi = Omit<Source, 'id'>

// The realm boundaries (app -> frame RPC, GraphQL worker -> source) forward calls by name, so they need the method list at runtime
export const SOURCE_METHODS = [
  'home',
  'shorts',
  'shortOverlay',
  'subscriptions',
  'history',
  'clips',
  'subscribedChannels',
  'subscriptionDirectory',
  'channelUploads',
  'videosNow',
  'channelPicture',
  'search',
  'hashtag',
  'searchSuggestions',
  'video',
  'videoTitles',
  'videoDescription',
  'channel',
  'channelLiveVideo',
  'channelAbout',
  'channelTags',
  'communityPosts',
  'channelCommunity',
  'post',
  'clip',
  'watch',
  'hypeInfo',
  'hypeLeaderboard',
  'transcript',
  'transcriptSearch',
  'comments',
  'postComments',
  'commentReplies',
  'translateComment',
  'liveChat',
  'liveChatLeaderboard',
  'liveChatReplay',
  'relatedVideos',
  'playlists',
  'playlist',
  'notifications',
  'unseenNotificationCount',
  'session',
  'accountSettings',
  'rateVideo',
  'removeFromHistory',
  'clearHistory',
  'setHistoryPaused',
  'hypeVideo',
  'submitFeedback',
  'setAccountSetting',
  'markNotificationRead',
  'dismissNotifications',
  'postComment',
  'commentOnPost',
  'sendLiveChatMessage',
  'voteLiveChatPoll',
  'closeLiveChat',
  'replyToComment',
  'rateComment',
  'ratePost',
  'setSubscribed',
  'setNotificationLevel',
  'addToPlaylist',
  'removeFromPlaylist',
  'createPlaylist',
  'deletePlaylist',
  'renamePlaylist',
  'setPlaylistDescription',
  'setPlaylistPrivacy',
  'movePlaylistItem',
] as const satisfies readonly (keyof SourceApi)[]

export type SourceMethod = (typeof SOURCE_METHODS)[number]

/** These failures belong to the engine. The source runtime can replay reads on its replacement. */
export const isEngineFailure = (error: unknown): error is Error =>
  error instanceof Error && error.message.startsWith('yt-client:')

export type Exhaustive<Unlisted extends never> = Unlisted

export type SourceMethodsAreExhaustive = Exhaustive<Exclude<keyof SourceApi, SourceMethod>>

// The index marks which argument carries a cursor: a call that passes one must fail rather than silently replay from the start
// Comment, channel video, and channel community post cursors are absent and always replay: one that carries YouTube's own token
// reopens on the new engine, and one without it fails there as an unknown continuation, so a replay never starts from page 1
export const SOURCE_CURSOR_ARGUMENT = {
  home: 1,
  shorts: 1,
  subscriptions: 0,
  subscriptionDirectory: 0,
  history: 0,
  clips: 0,
  search: 2,
  hashtag: 2,
  liveChat: 1,
  liveChatReplay: 3,
  relatedVideos: 0,
  notifications: 0,
  playlists: 0,
  playlist: 1,
} as const satisfies Partial<Record<SourceMethod, number>>

// src/sources/runtime.ts replays a failed call unless the policy forbids it: every write method MUST be 'never'
// Comment writes stay 'never' though their tokens rebuild on any engine: a replay after an engine death could post a reply twice or undo a newer rating
export const SOURCE_REPLAY = {
  home: 'unless-cursor',
  shorts: 'unless-cursor',
  shortOverlay: 'always',
  subscriptions: 'unless-cursor',
  history: 'unless-cursor',
  clips: 'unless-cursor',
  subscribedChannels: 'always',
  subscriptionDirectory: 'unless-cursor',
  channelUploads: 'always',
  videosNow: 'always',
  channelPicture: 'always',
  search: 'unless-cursor',
  hashtag: 'unless-cursor',
  searchSuggestions: 'always',
  video: 'always',
  videoTitles: 'always',
  videoDescription: 'always',
  channel: 'always',
  channelLiveVideo: 'always',
  channelAbout: 'always',
  channelTags: 'always',
  communityPosts: 'always',
  channelCommunity: 'always',
  post: 'always',
  clip: 'always',
  watch: 'always',
  hypeInfo: 'always',
  hypeLeaderboard: 'always',
  transcript: 'always',
  transcriptSearch: 'always',
  comments: 'always',
  postComments: 'always',
  commentReplies: 'always',
  translateComment: 'always',
  liveChat: 'unless-cursor',
  liveChatLeaderboard: 'always',
  liveChatReplay: 'unless-cursor',
  relatedVideos: 'unless-cursor',
  playlists: 'unless-cursor',
  playlist: 'unless-cursor',
  notifications: 'unless-cursor',
  unseenNotificationCount: 'always',
  session: 'always',
  accountSettings: 'always',
  rateVideo: 'never',
  removeFromHistory: 'never',
  clearHistory: 'never',
  setHistoryPaused: 'never',
  hypeVideo: 'never',
  submitFeedback: 'never',
  setAccountSetting: 'never',
  markNotificationRead: 'never',
  dismissNotifications: 'never',
  postComment: 'never',
  commentOnPost: 'never',
  sendLiveChatMessage: 'never',
  voteLiveChatPoll: 'never',
  closeLiveChat: 'never',
  replyToComment: 'never',
  rateComment: 'never',
  ratePost: 'never',
  setSubscribed: 'never',
  setNotificationLevel: 'never',
  addToPlaylist: 'never',
  removeFromPlaylist: 'never',
  createPlaylist: 'never',
  deletePlaylist: 'never',
  renamePlaylist: 'never',
  setPlaylistDescription: 'never',
  setPlaylistPrivacy: 'never',
  movePlaylistItem: 'never',
} as const satisfies Record<SourceMethod, 'always' | 'unless-cursor' | 'never'>
