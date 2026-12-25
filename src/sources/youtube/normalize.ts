import type { SourceBylinePart, SourceCardTeaser, SourceChannel, SourceChannelAbout, SourceChannelCard, SourceChannelShelf, SourceChapter, SourceDescriptionShelf, SourceDetailRow, SourceFeedChip, SourceGame, SourceHeatMarker, SourceHowThisWasMade, SourceInfoCard, SourceNotification, SourceTextRun, SourceComment, SourceLikeStatus, SourceLiveChatEmoji, SourceLiveChatMessage, SourceLiveChatPinnedMessage, SourceLiveChatRun, SourceMix, SourceMusicSection, SourcePost, SourceNotificationLevel, SourcePlaylist, SourcePlaylistItem, SourceSearchCard, SourceSearchCorrection, SourceSearchNotice, SourceSearchShelf, SourceSearchTopic, SourceSession, SourceStoreShelf, SourceTopicVideo, SourceTranscript, SourceTranscriptLine, SourceTranscriptPanel, SourceVideo, SourceVideoSummary, SourceWatchMeta, SourceWatchPlaylist } from '../types'
import type { NotificationIdentity } from './notification-target'

import { sanitizeHeatMarkers } from '../../player/heatmap'
import { classifyCustomEmoji } from './emoji'
import { extractWatchHype, isHypeSuperTitleRun } from './hype'
import { notificationTarget } from './notification-target'

type Thumbnail = {
  url?: string
  width?: number
}

type Text = {
  text?: string
  toString?: () => string
  endpoint?: { payload?: { browseId?: string, videoId?: string, playlistId?: string } }
  runs?: RunNode[]
}

type RunNode = {
  text?: string
  bold?: boolean
  emoji?: {
    image?: Thumbnail[]
    shortcuts?: string[]
    is_custom?: boolean
    is_custom_emoji?: boolean
  }
  attachment?: { element?: { type?: { imageType?: { image?: { sources?: { clientResource?: { imageName?: string }, customImageSource?: { youtubeIconSource?: { clientResource?: { icon?: string } } } }[] } } } } }
  endpoint?: {
    payload?: {
      url?: string
      videoId?: string
      startTimeSeconds?: number
      browseId?: string
    }
    metadata?: { url?: string }
  }
}

type Author = {
  id?: string
  name?: string
  thumbnails?: Thumbnail[]
  url?: string
  is_verified?: boolean
  is_verified_artist?: boolean
  endpoint?: CollaboratorsEndpoint
}

type ChoiceItem = {
  title?: Text
  subtitle?: Text
  leading_accessory?: { image?: Thumbnail[] }
  renderer_context?: { command_context?: { on_tap?: { payload?: { browseId?: string } } } }
  // only on a watch page's owner
  trailing_buttons?: { is_signed_out?: boolean, subscribe_button_content?: { subscribe_state_subscribed?: boolean } }[]
}

// the Collaborators dialog a collaboration's avatars open, and on a watch page its names and Subscribe too
type CollaboratorsEndpoint = { command?: { inline_content?: { custom_content?: { items?: ChoiceItem[] } } } }

type FeedVideo = {
  id?: string
  video_id?: string
  title?: string | Text
  description?: string
  description_snippet?: Text
  // a search row's description excerpt, with the words that matched the query as bold runs
  snippets?: { text?: Text }[]
  thumbnails?: Thumbnail[]
  best_thumbnail?: Thumbnail
  rich_thumbnail?: Thumbnail[]
  duration?: { seconds?: number, text?: string }
  length_text?: Text
  view_count?: Text
  short_view_count?: Text
  published?: Text
  // a film's kind and year ('Science fiction • 2014'), what it costs, and that its picture is upright
  top_metadata_items?: Text[]
  offer_buttons?: { text?: string }[]
  use_vertical_poster?: boolean
  author?: Author
  is_live?: boolean
  is_upcoming?: boolean
  upcoming?: Date
  upcoming_text?: Text
  badges?: { label?: string, text?: string, style?: string }[]
  thumbnail_overlays?: { type?: string, icon_type?: string, style?: string }[]
  endpoint?: { name?: string, metadata?: { url?: string } }
  expandable_metadata?: {
    header?: { collapsed_label?: Text, collapsed_title?: Text, expanded_title?: Text }
    expanded_content?: { cards?: { title?: Text, time_description?: Text, thumbnail?: Thumbnail[] }[] }
  }
  menu?: { items?: MenuServiceNode[] }
  inline_player_params?: string
}

type FeedbackEndpointNode = {
  feedback_token?: string
  payload?: { feedbackToken?: string }
  command?: FeedbackEndpointNode
  actions?: FeedbackEndpointNode[]
  commands?: FeedbackEndpointNode[]
}

type MenuServiceNode = {
  icon_type?: string
  text?: string | Text
  endpoint?: unknown
}

type LockupMenuItemNode = {
  title?: string | Text
  leading_image?: { client_resource?: { image_name?: string } }[] | { sources?: { client_resource?: { image_name?: string } }[] }
  renderer_context?: { command_context?: { on_tap?: FeedbackEndpointNode } }
}

type VideoDetails = {
  id?: string
  title?: string
  short_description?: string
  duration?: number
  view_count?: number
  channel_id?: string
  author?: string
  thumbnail?: Thumbnail[]
  is_live?: boolean
}

type LockupAvatarNode = {
  avatar?: { image?: Thumbnail[] }
  image?: Thumbnail[]
  renderer_context?: { command_context?: { on_tap?: CollaboratorsEndpoint & { payload?: { browseId?: string } } } }
}

type LockupAvatarStack = {
  avatars?: LockupAvatarNode[]
  text?: Text
}

type LockupSubscribeButton = {
  is_signed_out?: boolean
  state_entity_store_key?: string
  subscribe_button_content?: {
    subscribe_state_subscribed?: boolean
    endpoint?: { name?: string }
  }
}

type MetadataPartNode = {
  text?: Text
  label?: string
  avatar_stack?: LockupAvatarStack | null
  icon_name?: string
  leading_icon_name?: string
}

type MetadataParts = {
  metadata_rows?: {
    // label, icon_name and leading_icon_name are this repo's patch of youtubei.js (patches/), which otherwise drops them
    metadata_parts?: MetadataPartNode[]
    content_type?: string
    is_spacer?: boolean
    badges?: { text?: string, style?: string }[]
  }[]
  delimiter?: string
}

type ChannelHeader = {
  // a game channel's header: its name and its box art
  title?: Text
  box_art?: Thumbnail[]
  author?: { thumbnails?: Thumbnail[], is_verified?: boolean, is_verified_artist?: boolean }
  badges?: { style?: string, badge_style?: string, label?: string, is_live?: boolean }[]
  banner?: Thumbnail[]
  subscribers?: Text
  videos_count?: Text
  channel_handle?: Text
  content?: {
    title?: { text?: Text }
    banner?: { image?: Thumbnail[] }
    image?: {
      image?: Thumbnail[]
      avatar?: { image?: Thumbnail[] }
      a11y_label?: string
      renderer_context?: {
        command_context?: { on_tap?: { payload?: { videoId?: string }, metadata?: { url?: string } } }
        accessibility_context?: { label?: string }
      }
    }
    animated_image?: { image?: Thumbnail[] }
    metadata?: MetadataParts
    description?: { description?: Text }
  }
  // a carousel header's slides, then its TopicChannelDetails
  contents?: { type?: string, title?: Text, avatar?: Thumbnail[], subtitle?: Text }[]
}

// state_entity_store_key and entity_mutations are this repo's patch of youtubei.js (patches/), which otherwise drops both
export type EntityMutation = { payload?: { subscriptionStateEntity?: { key?: string, subscribed?: boolean } } }

type HeaderMemoEntry = {
  state_entity_store_key?: string
  on_tap?: { payload?: { url?: string }, metadata?: { url?: string } }
  renderer_context?: {
    command_context?: { on_tap?: { payload?: { videoId?: string }, metadata?: { url?: string } } }
    accessibility_context?: { label?: string }
  }
  a11y_label?: string
  style?: string
  badge_style?: string
  is_live?: boolean
  badges?: { style?: string, badge_style?: string, label?: string, is_live?: boolean }[]
  live_badge?: unknown
}

type ChannelDetails = {
  header?: ChannelHeader
  metadata?: {
    external_id?: string
    title?: string
    description?: string
    keywords?: string
    avatar?: Thumbnail[]
    thumbnail?: Thumbnail[]
  }
  microformat?: {
    tags?: string[]
  }
  subscribe_button?: {
    subscribed?: boolean
    notification_preference_button?: { current_state_id?: string | number }
  }
  page?: {
    header_memo?: Map<string, HeaderMemoEntry[]>
    entity_mutations?: EntityMutation[]
  }
}

type WatchNextMemo = {
  get(type: string): unknown[] | undefined
}

type WatchNextResponse = {
  contents_memo?: WatchNextMemo
}

type LockupOverlay = {
  type?: string
  badges?: { text?: string, badge_style?: string, icon_name?: string }[]
  position?: string
  progress_bar?: { start_percent?: number }
  thumbnail?: Thumbnail[]
}

type LockupVideo = {
  content_id?: string
  content_type?: string
  content_image?: {
    image?: Thumbnail[]
    avatar?: { image?: Thumbnail[] }
    overlays?: LockupOverlay[]
    renderer_context?: { command_context?: { on_tap?: { payload?: { browseId?: string } } } }
    primary_thumbnail?: {
      image?: Thumbnail[]
      overlays?: LockupOverlay[]
    }
  }
  metadata?: {
    title?: Text
    image?: {
      avatar?: { image?: Thumbnail[] }
      avatars?: LockupAvatarNode[]
      renderer_context?: { command_context?: { on_tap?: CollaboratorsEndpoint & { payload?: { browseId?: string } } } }
    }
    metadata?: MetadataParts
    menu_button?: {
      on_tap?: {
        command?: {
          inline_content?: {
            content?: {
              items?: LockupMenuItemNode[]
            }
          }
        }
      }
    }
  }
  subscribe_button?: LockupSubscribeButton | null
  renderer_context?: { command_context?: { on_tap?: { name?: string, metadata?: { url?: string }, payload?: { videoId?: string } } } }
  inline_player_params?: string
}

type PlaylistVideoNode = FeedVideo & {
  index?: Text
  set_video_id?: string
  video_info?: Text
  style?: string
}

type GridPlaylistNode = {
  id?: string
  title?: string | Text
  thumbnails?: Thumbnail[]
  sidebar_thumbnails?: Thumbnail[]
  thumbnail_renderer?: { thumbnail?: Thumbnail[] }
  thumbnail_overlays?: { text?: Text }[]
  video_count?: Text
  video_count_short?: Text
  author?: Author | Text
}

type PlaylistPanelVideoNode = {
  video_id?: string
  title?: Text
  thumbnail?: Thumbnail[]
  duration?: { text?: string, seconds?: number }
  // the class in ./index adds these two
  channel?: Author
  thumbnail_overlays?: { style?: string }[]
  selected?: boolean
  set_video_id?: string
  primary?: PlaylistPanelVideoNode
}

type WatchNextPlaylistPanel = {
  id?: string
  title?: string
  author?: Author | Text
  contents?: unknown[]
  current_index?: number
  // the class in ./index adds this one
  total_videos?: number
  is_infinite?: boolean
}

type PlaylistDetails = {
  page?: { alerts?: { text?: Text }[] }
  info?: {
    title?: string
    subtitle?: Text | null
    description?: string
    author?: Author
    thumbnails?: Thumbnail[]
    total_items?: string
    views?: string
    last_updated?: string
    privacy?: string
    is_editable?: boolean
    can_delete?: boolean
    can_reorder?: boolean
  }
}

type AccountItemNode = {
  type?: string
  account_name?: Text
  account_photo?: Thumbnail[]
  channel_handle?: Text
  is_selected?: boolean
  has_channel?: boolean
  // selectActiveIdentityEndpoint's: only a brand channel's row carries pageIdToken; accountSigninToken carries `?authuser=<N>` (measured 2026-11-06)
  endpoint?: {
    payload?: {
      supportedTokens?: {
        pageIdToken?: { pageId?: string }
        accountSigninToken?: { signinUrl?: string }
      }[]
    }
  }
}

type AccountItemSectionNode = {
  type?: string
  header?: { title?: Text } | null
  contents?: unknown[]
}

type CommentViewNode = {
  comment_id?: string
  content?: Text
  published_time?: string
  like_count?: string
  reply_count?: string
  is_pinned?: boolean
  pinned_text?: string | Text
  is_hearted?: boolean
  creator_thumbnail_url?: string
  heart_active_tooltip?: string
  is_liked?: boolean
  is_disliked?: boolean
  author_is_channel_owner?: boolean
  member_badge?: { url?: string, a11y?: string }
  author?: Author
}

type CommentThread = {
  comment?: CommentViewNode
}

const text = (value: string | Text | undefined) => {
  if (typeof value === 'string') return value
  if (value?.text) return value.text
  return value?.toString?.()
}

// youtubei.js Text instances stringify empty values as 'N/A': treat that as absent.
export const presentText = (value: string | Text | undefined) => {
  const result = text(value)
  return result === 'N/A' ? undefined : result
}

// `minWidth` is the narrowest candidate that covers the slot at 2x; omitting it takes the widest
export const thumbnail = (items: Thumbnail[] | undefined, minWidth?: number) => {
  const sorted = items
    ?.filter((item): item is Thumbnail & { url: string } => Boolean(item.url))
    .sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
  if (!sorted?.length) return undefined
  const covering = minWidth === undefined
    ? undefined
    : sorted.find((item) => (item.width ?? 0) >= minWidth)
  return httpsUrl((covering ?? sorted[sorted.length - 1])?.url)
}

// only widths upstream actually published are listed: a fabricated entry is a broken image
const srcset = (items: Thumbnail[] | undefined) => {
  const described = items?.filter(
    (item): item is Thumbnail & { url: string, width: number } =>
      Boolean(item.url) && Number.isFinite(item.width) && (item.width ?? 0) > 0,
  )
  if (!described || described.length < 2) return undefined
  // deduped by width: upstream publishes the same size more than once, and a repeated descriptor is invalid
  const byWidth = new Map(described.map((item) => [item.width, httpsUrl(item.url)!]))
  return [...byWidth]
    .sort((a, b) => a[0] - b[0])
    .map(([width, url]) => `${url} ${width}w`)
    .join(', ')
}

// a channel photo renders at 80px at most, so 160 covers it at 2x
export const AVATAR_WIDTH = 160

// a grid card is roughly 360px wide, so 720 covers it at 2x
const STILL_WIDTH = 720

// a cover in the description is 164px wide
const COVER_WIDTH = 328

const durationSeconds = (value: string | undefined) => {
  // a stream that ran for years has "20,843:43:51"
  const parts = value?.replaceAll(',', '').split(':').map(Number)
  if (!parts?.length || parts.some((part) => !Number.isFinite(part))) return undefined
  return parts.reduce((total, part) => total * 60 + part, 0)
}

const duration = (video: FeedVideo) => {
  if (Number.isFinite(video.duration?.seconds)) return video.duration?.seconds
  // a GridVideo's duration is the length's Text rather than a parsed one
  return durationSeconds(text(video.length_text) ?? video.duration?.text)
}

/** A count as upstream abbreviates it ('6.7K', '1,234 views'), as a whole number; undefined when the text does not start with one. */
export const approximateCount = (value: string | undefined) => {
  const match = value?.replaceAll(',', '').match(/^([\d.]+)\s*([KMB])?/i)
  if (!match) return undefined
  const base = Number(match[1])
  if (!Number.isFinite(base)) return undefined
  const scale = { K: 1_000, M: 1_000_000, B: 1_000_000_000 }[match[2]?.toUpperCase() ?? ''] ?? 1
  return Math.round(base * scale)
}

export const decodeHandle = (raw: string | undefined): string | undefined => {
  if (!raw) return undefined
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export const handleFromUrl = (url: string | undefined) => decodeHandle(url?.match(/\/(@[^/?#]+)/)?.[1])

export const httpsUrl = (url: string | undefined) => (url?.startsWith('//') ? `https:${url}` : url)

const LIKE_STATUSES: SourceLikeStatus[] = ['LIKE', 'DISLIKE', 'INDIFFERENT']

const likeStatus = (value: unknown): SourceLikeStatus | undefined =>
  LIKE_STATUSES.find((status) => status === value)

const NOTIFICATION_LEVELS: SourceNotificationLevel[] = ['ALL', 'PERSONALIZED', 'NONE']

// the state arrives as a style id whose tail is the level; an unknown one reads as absent, never as NONE
const notificationLevel = (value: unknown): SourceNotificationLevel | undefined => {
  if (typeof value !== 'string') return undefined
  const upper = value.toUpperCase()
  return NOTIFICATION_LEVELS.find((level) => upper.endsWith(level))
}

const SHORT_WORDS: Record<string, string> = {
  thousand: 'K', million: 'M', billion: 'B', minute: '\u00a0min', hour: 'h', day: 'd', week: 'w', month: 'mo', year: 'y',
}

/** A label for screen readers with its numbers and ages as YouTube writes them elsewhere: "1.26 million" as "1.26M", "2 days ago" as "2d ago". */
const inShort = (label: string) =>
  label.replace(/ (thousand|million|billion|(?:minute|hour|day|week|month|year)(?=s? ago))s?/g, (_, word: string) => SHORT_WORDS[word]!)

/* A channel's page can show its counts with icons in place of their words, all in one text: "1.26M1.5K". Only the label has
   the words then: "1.26 million subscribers, 1.5K videos" (measured 2026-12-25). */
const partTexts = (part: MetadataPartNode) => {
  const value = text(part.text)
  if (!value) return []
  if (!part.label || /[^\d.,KMB]/.test(value)) return [value]
  return inShort(part.label).split(', ')
}

const metadataTexts = (metadata: MetadataParts | undefined) =>
  metadata?.metadata_rows?.flatMap((row) => row.metadata_parts ?? []).flatMap(partTexts) ?? []

// a lockup or a page header names its badge by icon rather than by an author badge style, and in the form that about one
// visit in nine gets, by the icon's label or by another name (measured 2026-12-25)
const VERIFIED_ICONS = new Set(['CHECK_CIRCLE_FILLED', 'CHECK_CIRCLE_THICK', 'Verified', 'YTICON_FILL_VERIFIED_BADGE_S12'])
const ARTIST_ICONS = new Set(['AUDIO_BADGE', 'OFFICIAL_ARTIST_BADGE', 'Official Artist Channel'])

// the outlined play arrow youtube.com draws before a lockup's view count (measured 2026-11-10)
const VIEW_COUNT_ICONS = new Set(['PLAY_ARROW_OUTLINED'])

const iconBadges = (names: (string | undefined)[]): Pick<SourceChannel, 'isVerified' | 'isVerifiedArtist'> => ({
  isVerified: names.some((name) => name !== undefined && VERIFIED_ICONS.has(name)) ? true : undefined,
  isVerifiedArtist: names.some((name) => name !== undefined && ARTIST_ICONS.has(name)) ? true : undefined,
})

const authorBadges = (author: Pick<Author, 'is_verified' | 'is_verified_artist'> | undefined) => ({
  isVerified: author?.is_verified === true ? true : undefined,
  isVerifiedArtist: author?.is_verified_artist === true ? true : undefined,
})

const runIcons = (value: Text | undefined) =>
  (value?.runs ?? []).flatMap((run) => run.attachment?.element?.type?.imageType?.image?.sources ?? [])
    .map((source) => source.clientResource?.imageName ?? source.customImageSource?.youtubeIconSource?.clientResource?.icon)

const authorChannel = (author: Author | undefined): SourceChannel | undefined => {
  const id = presentText(author?.id)
  const name = presentText(author?.name)
  if (!id || !name) return undefined
  return {
    id,
    name,
    avatar: thumbnail(author?.thumbnails, AVATAR_WIDTH),
    handle: handleFromUrl(author?.url),
    ...authorBadges(author),
  }
}

const badgeTexts = (badges: { label?: string, text?: string }[] | undefined) =>
  (badges ?? [])
    .map((badge) => presentText(badge.label) ?? presentText(badge.text))
    .filter((value): value is string => Boolean(value))

const hasBadgeStyle = (badges: { style?: string }[] | undefined, fragment: string) =>
  (badges ?? []).some((badge) => badge.style?.includes(fragment))

// a choice row's subtitle is '@mkbhd • 21.4M subscribers', wrapped in direction marks
const DIRECTION_MARKS = /[\u200e\u200f\u2066-\u2069]/g

const collaboratorChannels = (endpoint: CollaboratorsEndpoint | undefined): SourceChannel[] =>
  (endpoint?.command?.inline_content?.custom_content?.items ?? []).flatMap((item) => {
    // a watch page's row links its name instead of the whole row
    const id = item.renderer_context?.command_context?.on_tap?.payload?.browseId ?? item.title?.endpoint?.payload?.browseId
    const name = presentText(item.title)
    if (!id || !name) return []
    const details = (text(item.subtitle) ?? '').replace(DIRECTION_MARKS, '').split(' • ')
    const subscribe = item.trailing_buttons?.[0]
    return [{
      id,
      name,
      avatar: thumbnail(item.leading_accessory?.image, AVATAR_WIDTH),
      handle: details.find((detail) => detail.startsWith('@')),
      subscriberCountText: details.find((detail) => detail.length > 0 && !detail.startsWith('@')),
      ...iconBadges(runIcons(item.title)),
      // signed out the state still reads false, which SubscribeButton would take for a signed-in answer
      isSubscribed: subscribe && subscribe.is_signed_out !== true ? subscribe.subscribe_button_content?.subscribe_state_subscribed : undefined,
    }]
  })

const bylinePart = (value: string, badges?: Pick<SourceChannel, 'isVerified' | 'isVerifiedArtist'>): SourceBylinePart => ({
  text: value,
  isVerified: badges?.isVerified,
  isVerifiedArtist: badges?.isVerifiedArtist,
})

type Byline = Pick<SourceVideo, 'channel' | 'byline' | 'collaborators'>

// A search row prints a collaboration's names as one run ('Cleo Abram and Marques Brownlee'), cut here after the first
// name so each name is badged as a lockup's parts are. A later name can hold 'and' ('Colin and Samir and 2 more').
const authorByline = (author: Author | undefined): Byline => {
  const collaborators = collaboratorChannels(author?.endpoint)
  const name = presentText(author?.name)
  const [first] = collaborators
  const last = collaborators.at(-1)
  if (!first || !last || collaborators.length < 2 || !name) {
    const channel = authorChannel(author)
    // 'YouTube Movies & TV', the maker of most films, has no page to open
    return channel || !name ? { channel } : { byline: [bylinePart(name, authorBadges(author))] }
  }
  const rest = name.startsWith(`${first.name} `) ? name.slice(first.name.length + 1) : undefined
  return {
    channel: first,
    byline: rest ? [bylinePart(first.name, first), bylinePart(rest, rest.endsWith(last.name) ? last : undefined)] : [bylinePart(name)],
    collaborators,
  }
}

const bylineChannel = (author: Author | Text | undefined): SourceChannel | undefined => {
  const fromAuthor = authorChannel(author as Author | undefined)
  if (fromAuthor) return fromAuthor
  const byline = author as Text | undefined
  const id = byline?.endpoint?.payload?.browseId
  const name = presentText(byline?.text)
  return id && name ? { id, name } : undefined
}

const lockupPartText = (part: MetadataPartNode | undefined): Text | undefined =>
  part?.text ?? part?.avatar_stack?.text ?? undefined

const lockupPartAvatar = (lockup: LockupVideo, part: MetadataPartNode | undefined): string | undefined => {
  const fromHeader = thumbnail(lockup.metadata?.image?.avatar?.image, AVATAR_WIDTH)
  if (fromHeader) return fromHeader
  for (const entry of lockup.metadata?.image?.avatars ?? []) {
    const url = thumbnail(entry.avatar?.image ?? entry.image, AVATAR_WIDTH)
    if (url) return url
  }
  for (const entry of part?.avatar_stack?.avatars ?? []) {
    const url = thumbnail(entry.avatar?.image ?? entry.image, AVATAR_WIDTH)
    if (url) return url
  }
  return undefined
}

const lockupRowText = (parts: readonly MetadataPartNode[]): string | undefined => {
  const joined = parts
    .map((part) => presentText(lockupPartText(part)))
    .filter((value): value is string => Boolean(value))
    .join(' ')
  return joined || undefined
}

type LockupRowEntry = {
  parts: MetadataPartNode[]
  contentType?: string
}

// a row with no parts carries only badges (CC, 4K) or is a layout spacer
const lockupRowEntries = (lockup: LockupVideo): LockupRowEntry[] =>
  (lockup.metadata?.metadata?.metadata_rows ?? [])
    .filter((row) => row.is_spacer !== true && (row.metadata_parts?.length ?? 0) > 0)
    .map((row) => ({ parts: row.metadata_parts!, contentType: row.content_type }))

const lockupRows = (lockup: LockupVideo) => lockupRowEntries(lockup).map((row) => row.parts)

type LockupPart = MetadataPartNode

const isAge = (part: LockupPart | undefined) => / ago$/.test(presentText(lockupPartText(part)) ?? '')

// Search lockups put byline + views + date on row 0, a spacer row, and the description on a DESCRIPTION row;
// watch-next / channel shelves put the byline on row 0 and views/date on row 1.
const lockupLines = (lockup: LockupVideo, own: boolean): { byline: LockupPart[], stats: LockupPart[], description?: string } => {
  const entries = lockupRowEntries(lockup)
  const descriptionLines = entries
    .filter((row) => row.contentType === 'DESCRIPTION')
    .map((row) => lockupRowText(row.parts))
    .filter((value): value is string => Boolean(value))
  const explicitDescription = descriptionLines.length > 0 ? descriptionLines.join('\n') : undefined
  const rows = entries.filter((row) => row.contentType !== 'DESCRIPTION').map((row) => row.parts)
  const first = rows[0] ?? []
  // a course's rows name no channel: they start with the views, or with the age where the views are hidden
  if (VIEW_COUNT_ICONS.has(first[0]?.leading_icon_name ?? '') || isAge(first[0])) return { byline: [], stats: first, description: explicitDescription }
  // a collaboration's later names are parts of their own ('and Invicta')
  const splitIndex = own ? -1 : first.findIndex((part, index) => index > 0 && !presentText(lockupPartText(part))?.startsWith('and '))
  if (rows.length > 1) {
    if (!own && splitIndex !== -1 && (Boolean(explicitDescription) || (first.length - splitIndex >= 2 && (Boolean(first[0]?.avatar_stack) || (rows[1]?.length ?? 0) === 1)))) {
      const trailingDescription = explicitDescription ?? rows.slice(1).map(lockupRowText).filter(Boolean).join('\n')
      return {
        byline: first.slice(0, splitIndex),
        stats: first.slice(splitIndex),
        description: trailingDescription || undefined,
      }
    }
    return { byline: first, stats: rows[1] ?? [], description: explicitDescription }
  }
  if (own) return { byline: first.slice(0, -2), stats: first.slice(-2), description: explicitDescription }
  const end = splitIndex === -1 ? first.length : splitIndex
  return { byline: first.slice(0, end), stats: first.slice(end), description: explicitDescription }
}

const lockupChannel = (lockup: LockupVideo, byline: LockupPart | undefined): SourceChannel | undefined => {
  const label = lockupPartText(byline)
  const name = text(label)
  const id = label?.endpoint?.payload?.browseId
    ?? byline?.avatar_stack?.avatars?.[0]?.renderer_context?.command_context?.on_tap?.payload?.browseId
    ?? lockup.metadata?.image?.renderer_context?.command_context?.on_tap?.payload?.browseId
  if (!id || !name) return undefined
  return {
    id,
    name,
    avatar: lockupPartAvatar(lockup, byline),
    ...iconBadges([byline?.icon_name, ...runIcons(label)]),
  }
}

const lockupCollaborators = (lockup: LockupVideo, part: MetadataPartNode | undefined): SourceChannel[] => {
  const candidates = [
    lockup.metadata?.image?.renderer_context?.command_context?.on_tap,
    part?.avatar_stack?.avatars?.[0]?.renderer_context?.command_context?.on_tap,
    part?.avatar_stack?.text?.endpoint as CollaboratorsEndpoint | undefined,
    part?.text?.endpoint as CollaboratorsEndpoint | undefined,
  ]
  for (const endpoint of candidates) {
    const list = collaboratorChannels(endpoint)
    if (list.length > 0) return list
  }
  return []
}

const mergeChannelBadges = (channel: SourceChannel, badges: ReturnType<typeof iconBadges>): SourceChannel => {
  const isVerified = channel.isVerified === true || badges.isVerified === true ? true : channel.isVerified
  const isVerifiedArtist = channel.isVerifiedArtist === true || badges.isVerifiedArtist === true ? true : channel.isVerifiedArtist
  if (isVerified === channel.isVerified && isVerifiedArtist === channel.isVerifiedArtist) return channel
  return {
    ...channel,
    ...(isVerified ? { isVerified } : {}),
    ...(isVerifiedArtist ? { isVerifiedArtist } : {}),
  }
}

// a collaboration's names are one part each ('Marques Brownlee', 'and Auto Focus'), and none of them links
const lockupByline = (lockup: LockupVideo, parts: LockupPart[]): Byline => {
  if (parts.length < 2) {
    const label = lockupPartText(parts[0])
    const collaborators = lockupCollaborators(lockup, parts[0])
    const name = presentText(label)
    const [first] = collaborators
    const last = collaborators.at(-1)
    if (first && last && collaborators.length >= 2 && name) {
      const rest = name.startsWith(`${first.name} `) ? name.slice(first.name.length + 1) : undefined
      return {
        channel: first,
        byline: rest ? [bylinePart(first.name, first), bylinePart(rest, rest.endsWith(last.name) ? last : undefined)] : [bylinePart(name)],
        collaborators,
      }
    }
    // a film's line is its kind and year ('Comedy 2001'), and its picture leads to YouTube Movies
    if (lockup.content_type === 'MOVIE' && name && !label?.endpoint) return { byline: [bylinePart(name)] }
    const channel = lockupChannel(lockup, parts[0])
    // some collaborations name their makers in one text with no link and no avatars ("Someone and 2 more", measured 2026-12-25)
    return !channel && name?.includes(' and ') ? { byline: [bylinePart(name)] } : { channel }
  }
  const collaborators = lockupCollaborators(lockup, parts[0])
  const primaryBadges = iconBadges([parts[0]?.icon_name, ...runIcons(lockupPartText(parts[0]))])
  const enrichedCollaborators = collaborators.length > 0
    ? [mergeChannelBadges(collaborators[0]!, primaryBadges), ...collaborators.slice(1)]
    : undefined
  return {
    channel: enrichedCollaborators?.[0] ?? lockupChannel(lockup, parts[0]),
    byline: parts.flatMap((part) => {
      const label = lockupPartText(part)
      const value = presentText(label)
      return value ? [bylinePart(value, iconBadges([part.icon_name, ...runIcons(label)]))] : []
    }),
    collaborators: enrichedCollaborators,
  }
}

// a page header's button carries only a key, and the state it names arrives in the response's entity store
const storedSubscribed = (mutations: EntityMutation[] | undefined, key: string | undefined) => {
  if (!key) return undefined
  return mutations
    ?.find((mutation) => mutation.payload?.subscriptionStateEntity?.key === key)
    ?.payload?.subscriptionStateEntity?.subscribed
}

const headerSubscribed = (channel: ChannelDetails) =>
  storedSubscribed(channel.page?.entity_mutations, channel.page?.header_memo?.get('SubscribeButtonView')?.[0]?.state_entity_store_key)

const isStudioUrl = (url: string | undefined) => {
  if (!url) return false
  try {
    return new URL(url, 'https://www.youtube.com').hostname === 'studio.youtube.com'
  } catch {
    return false
  }
}

const headerIsOwnChannel = (channel: ChannelDetails) => {
  if (channel.page?.header_memo?.get('SubscribeButtonView')?.length) return undefined
  const buttons = channel.page?.header_memo?.get('ButtonView') ?? []
  return buttons.some((button) => isStudioUrl(button.on_tap?.payload?.url) || isStudioUrl(button.on_tap?.metadata?.url))
    ? true
    : undefined
}

const pushUniqueTag = (seen: Set<string>, out: string[], raw: string) => {
  const cleaned = raw.trim().replace(/\s+/g, ' ')
  if (!cleaned) return
  const key = cleaned.toLowerCase()
  if (seen.has(key)) return
  seen.add(key)
  out.push(cleaned)
}

/** Parses YouTube's whitespace-delimited quoted channel keywords into unique tags in source order. */
export const parseChannelKeywords = (keywords: string | undefined): string[] => {
  if (!keywords) return []
  const seen = new Set<string>()
  const out: string[] = []
  // YouTube encodes multi-word tags in double quotes and single words bare
  for (const match of keywords.matchAll(/"([^"]+)"|(\S+)/g)) {
    const raw = (match[1] ?? match[2] ?? '').replace(/^"+|"+$/g, '')
    pushUniqueTag(seen, out, raw)
  }
  return out
}

/** Extracts normalized channel tags from InnerTube `metadata.keywords` and `microformat.tags`. */
export const normalizeChannelTags = (input: unknown): string[] => {
  const channel = input as ChannelDetails | undefined
  if (!channel) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const tag of parseChannelKeywords(channel.metadata?.keywords)) pushUniqueTag(seen, out, tag)
  for (const tag of channel.microformat?.tags ?? []) {
    if (typeof tag === 'string') pushUniqueTag(seen, out, tag)
  }
  return out
}

const hasLiveBadge = (badges: { style?: string, badge_style?: string, is_live?: boolean }[] | undefined) =>
  badges?.some((badge) => badge.is_live === true || badge.style?.includes('LIVE') || badge.badge_style?.includes('LIVE')) === true

const channelLiveInfo = (channel: ChannelDetails): Pick<SourceChannel, 'isLive' | 'liveVideoId'> => {
  const taps = [channel.header?.content?.image, ...(channel.page?.header_memo?.get('DecoratedAvatarView') ?? [])]
    .map((avatar) => avatar?.renderer_context?.command_context?.on_tap)
  const liveVideoId = taps.map((tap) => presentText(tap?.payload?.videoId)).find(Boolean)
  if (liveVideoId) return { isLive: true, liveVideoId }
  // with several streams at once it leads to the Live tab (measured 2026-12-25)
  if (taps.some((tap) => tap?.metadata?.url?.endsWith('/streams'))) return { isLive: true }
  const badgeNodes = [
    ...(channel.page?.header_memo?.get('MetadataBadge') ?? []),
    ...(channel.page?.header_memo?.get('BadgeView') ?? []),
  ]
  if (hasLiveBadge(channel.header?.badges) || hasLiveBadge(badgeNodes)) {
    return { isLive: true }
  }
  return {}
}

export const normalizeChannel = (input: unknown, fallbackId?: string): SourceChannel => {
  const channel = input as ChannelDetails
  const id = channel.metadata?.external_id ?? fallbackId
  if (!id) throw new Error('youtube: channel response has no id')
  const header = channel.header
  const view = header?.content
  const parts = metadataTexts(view?.metadata)
  const handle = text(header?.channel_handle) ?? parts.find((part) => part.startsWith('@'))
  // by their words, as a topic channel sends videos alone and a person's pronouns ("he") stand before both (2026-12-25)
  const subscribers = parts.find((part) => / subscribers?$/.test(part))
  const videos = parts.find((part) => / videos?$/.test(part))
  const pronouns = parts.find((part) => ![handle, subscribers, videos].includes(part))
  // the legacy header badges its author, the page header its title
  const fromAuthor = authorBadges(header?.author)
  const fromTitle = iconBadges(runIcons(view?.title?.text))
  // the name youtube.com shows is the header's: Music's carousel says "Music" where its metadata says "The Music Channel",
  // a game's header "Grand Theft Auto V" where it says "Grand Theft Auto V - Topic", and Live's page header is all it has
  const topic = header?.contents?.find((node) => node.type === 'TopicChannelDetails')
  const isOwnChannel = headerIsOwnChannel(channel)
  const buttonViews = channel.page?.header_memo?.get('ButtonView') as {
    accessibility_id?: string
    on_tap?: { payload?: { browseId?: string } }
  }[] | undefined
  const hasCommunityPage = buttonViews?.some(
    (btn) => btn.on_tap?.payload?.browseId === 'FEcommunity_page' || btn.accessibility_id === 'eml.header_community_button',
  ) === true
  const live = channelLiveInfo(channel)
  const tags = normalizeChannelTags(channel)
  return {
    id,
    name: presentText(topic?.title) ?? presentText(header?.title) ?? channel.metadata?.title ?? presentText(view?.title?.text) ?? id,
    avatar: thumbnail(channel.metadata?.avatar ?? channel.metadata?.thumbnail, AVATAR_WIDTH)
      ?? thumbnail(header?.author?.thumbnails, AVATAR_WIDTH)
      ?? thumbnail(view?.image?.avatar?.image ?? view?.image?.image ?? view?.animated_image?.image, AVATAR_WIDTH)
      ?? thumbnail(topic?.avatar ?? header?.box_art, AVATAR_WIDTH),
    handle,
    pronouns,
    subscriberCountText: text(header?.subscribers) ?? subscribers ?? presentText(topic?.subtitle),
    videoCountText: text(header?.videos_count) ?? videos,
    banner: thumbnail(header?.banner) ?? thumbnail(view?.banner?.image),
    description: channel.metadata?.description ?? text(view?.description?.description),
    tags,
    isSubscribed: headerSubscribed(channel) ?? channel.subscribe_button?.subscribed,
    ...(isOwnChannel ? { isOwnChannel } : {}),
    ...(hasCommunityPage ? { hasCommunityPage } : {}),
    ...(live.isLive ? { isLive: true } : {}),
    ...(live.liveVideoId ? { liveVideoId: live.liveVideoId } : {}),
    notificationLevel: notificationLevel(channel.subscribe_button?.notification_preference_button?.current_state_id),
    isVerified: fromAuthor.isVerified ?? fromTitle.isVerified,
    isVerifiedArtist: fromAuthor.isVerifiedArtist ?? fromTitle.isVerifiedArtist,
  }
}

type RawGuideEntry = {
  navigationEndpoint?: { browseEndpoint?: { browseId?: string } }
  thumbnail?: { thumbnails?: Thumbnail[] }
  formattedTitle?: { simpleText?: string, runs?: { text?: string }[] }
  presentationStyle?: string
  badges?: { liveBroadcasting?: boolean }
}

const rawGuideText = (value: RawGuideEntry['formattedTitle']) =>
  presentText(value?.simpleText)
  ?? presentText(value?.runs?.map((run) => run.text ?? '').join(''))

/** Extracts subscription channel entries (including collapsible overflow items) from raw InnerTube `/guide` JSON. */
export const parseGuideSubscriptions = (raw: unknown): SourceChannel[] => {
  const root = raw as { items?: { guideSubscriptionsSectionRenderer?: { items?: unknown[] } }[] } | undefined
  const out: SourceChannel[] = []
  const seen = new Set<string>()
  const pushEntry = (entry: RawGuideEntry | undefined) => {
    const id = entry?.navigationEndpoint?.browseEndpoint?.browseId
    if (!id || !id.startsWith('UC') || seen.has(id)) return
    const name = rawGuideText(entry.formattedTitle)
    if (!name) return
    seen.add(id)
    const isLive = entry.badges?.liveBroadcasting === true
    const hasNewContent = !isLive && entry.presentationStyle === 'GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT'
    out.push({
      id,
      name,
      avatar: httpsUrl(thumbnail(entry.thumbnail?.thumbnails, AVATAR_WIDTH)),
      ...(isLive ? { isLive: true } : {}),
      // told either way, as only a "no" ends the mark that this channel was visited
      ...(isLive ? {} : { hasNewContent }),
    })
  }
  for (const section of root?.items ?? []) {
    const items = section.guideSubscriptionsSectionRenderer?.items
    if (!Array.isArray(items)) continue
    for (const item of items) {
      const node = item as {
        guideEntryRenderer?: RawGuideEntry
        guideCollapsibleEntryRenderer?: { expandableItems?: { guideEntryRenderer?: RawGuideEntry }[] }
      }
      if (node.guideEntryRenderer) pushEntry(node.guideEntryRenderer)
      for (const extra of node.guideCollapsibleEntryRenderer?.expandableItems ?? []) {
        if (extra.guideEntryRenderer) pushEntry(extra.guideEntryRenderer)
      }
    }
  }
  return out
}

export const normalizeFeedChannel = (input: unknown): SourceChannel | undefined => {
  const node = input as {
    id?: string
    author?: Author
    subscribers?: Text
    subscriber_count?: Text
    video_count?: Text
    description_snippet?: Text
    subscribe_button?: {
      subscribed?: boolean
      notification_preference_button?: { current_state_id?: string | number }
    }
  }
  const id = node.author?.id ?? node.id
  const name = presentText(node.author?.name)
  if (!id || !name) return undefined
  // On Channel nodes (parser/classes/Channel.js), subscriber_count can hold '@handle' while video_count holds subscribers
  const rawSub = presentText(node.subscriber_count)
  const swapped = rawSub?.startsWith('@') === true
  const rawHandle = handleFromUrl(node.author?.url) ?? (swapped ? rawSub : undefined)
  const handle = rawHandle?.startsWith('@') ? rawHandle : undefined
  const subscriberCountText = presentText(node.subscribers) ?? (swapped ? presentText(node.video_count) : rawSub)
  const videoCountText = swapped ? undefined : presentText(node.video_count)
  const description = presentText(node.description_snippet)
  const isSubscribed = node.subscribe_button?.subscribed
  const level = notificationLevel(node.subscribe_button?.notification_preference_button?.current_state_id)
  return {
    id,
    name,
    avatar: thumbnail(node.author?.thumbnails, AVATAR_WIDTH),
    handle,
    subscriberCountText,
    videoCountText,
    ...(description ? { description } : {}),
    ...(isSubscribed !== undefined ? { isSubscribed } : {}),
    ...(level ? { notificationLevel: level } : {}),
    ...authorBadges(node.author),
  }
}

export const normalizeSearchChannel = (input: unknown): SourceChannel | undefined => {
  const node = input as {
    id?: string
    author?: Author
    subscriber_count?: Text
    video_count?: Text
    description_snippet?: Text
    subscribe_button?: { subscribed?: boolean }
  }
  const id = node.id ?? presentText(node.author?.id)
  const name = presentText(node.author?.name)
  if (!id || !name) return undefined
  // MISNAMED upstream (youtubei.js parser/classes/Channel.js:25): subscriber_count holds the handle, video_count the subscriber
  // count. Without a handle ('YouTube Movies') subscriber_count is what it says
  const line = presentText(node.subscriber_count)
  const handle = handleFromUrl(node.author?.url) ?? line
  return {
    id,
    name,
    avatar: thumbnail(node.author?.thumbnails, AVATAR_WIDTH),
    handle: handle?.startsWith('@') ? handle : undefined,
    subscriberCountText: presentText(node.video_count) ?? (line?.startsWith('@') ? undefined : line),
    description: presentText(node.description_snippet),
    isSubscribed: node.subscribe_button?.subscribed,
    ...authorBadges(node.author),
  }
}

/** Normalizes a search `LOCKUP_CONTENT_TYPE_CHANNEL` result into a `SourceChannel`. */
export const normalizeChannelLockup = (input: unknown, mutations?: EntityMutation[]): SourceChannel | undefined => {
  const lockup = input as LockupVideo | undefined
  if (!lockup || lockup.content_type !== 'CHANNEL') return undefined
  const id = lockup.content_id ?? lockup.content_image?.renderer_context?.command_context?.on_tap?.payload?.browseId
  const name = presentText(lockup.metadata?.title)
  if (!id || !name) return undefined
  const rows = lockupRowEntries(lockup)
  const descriptionRows = rows
    .filter((row) => row.contentType === 'DESCRIPTION')
    .map((row) => lockupRowText(row.parts))
    .filter((value): value is string => Boolean(value))
  const detailRows = rows.filter((row) => row.contentType !== 'DESCRIPTION')
  const details = (descriptionRows.length > 0 ? detailRows : detailRows.slice(0, 1))
    .flatMap((row) => row.parts.map((part) => presentText(lockupPartText(part))).filter((value): value is string => Boolean(value)))
  const fallbackDescription = descriptionRows.length === 0 && detailRows.length > 1
    ? detailRows.slice(1).map((row) => lockupRowText(row.parts)).filter(Boolean).join('\n')
    : undefined
  const description = (descriptionRows.join('\n') || fallbackDescription) || undefined
  const handle = details.find((detail) => detail.startsWith('@'))
  const counts = details.filter((detail) => detail !== handle)
  const videoCountText = counts.find((detail) => /\bvideos?\b/i.test(detail)) ?? (counts.length > 1 ? counts[1] : undefined)
  const subscriberCountText = counts.find((detail) => detail !== videoCountText)
  const subscribe = lockup.subscribe_button
  const isSubscribed = subscribe
    && subscribe.is_signed_out !== true
    && subscribe.subscribe_button_content?.endpoint?.name !== 'signInEndpoint'
    ? (storedSubscribed(mutations, subscribe.state_entity_store_key)
      ?? subscribe.subscribe_button_content?.subscribe_state_subscribed)
    : undefined
  return {
    id,
    name,
    avatar: thumbnail(lockup.content_image?.avatar?.image ?? lockup.content_image?.image, AVATAR_WIDTH),
    handle,
    subscriberCountText,
    videoCountText,
    ...(description ? { description } : {}),
    isSubscribed,
    ...iconBadges(runIcons(lockup.metadata?.title)),
  }
}

/** A link's destination: youtube.com sends every link out through its /redirect page, which carries it in `q`. Only http(s). */
export const outboundUrl = (url: string | undefined) => {
  try {
    const parsed = new URL(url ?? '')
    const target = parsed.hostname === 'www.youtube.com' && parsed.pathname === '/redirect'
      // written without its scheme by some creators
      ? new URL((parsed.searchParams.get('q') ?? '').replace(/^(?!\w+:)/, 'https://'))
      : parsed
    return target.protocol === 'https:' || target.protocol === 'http:' ? target.href : undefined
  } catch {
    return undefined
  }
}

const safeRunUrl = (url: string | undefined): string | undefined => {
  if (!url) return undefined
  const upgraded = httpsUrl(url)
  if (!upgraded) return undefined
  if (upgraded.startsWith('/redirect?') || upgraded.startsWith('/redirect/')) {
    return outboundUrl(`https://www.youtube.com${upgraded}`)
  }
  if (upgraded.startsWith('/')) return upgraded
  try {
    const parsed = new URL(upgraded)
    if (parsed.hostname === 'www.youtube.com' && parsed.pathname === '/redirect') {
      return outboundUrl(upgraded)
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? upgraded : undefined
  } catch {
    return undefined
  }
}

const safeEmojiUrl = (images: Thumbnail[] | undefined): string | undefined =>
  outboundUrl(httpsUrl(thumbnail(images, EMOJI_WIDTH)))

export const normalizeChannelAbout = (input: unknown): SourceChannelAbout | undefined => {
  const node = input as {
    metadata?: {
      description?: string
      artist_bio?: string
      country?: string
      joined_date?: Text
      view_count?: string
      subscriber_count?: string
      video_count?: string
      canonical_channel_url?: string
      links?: { title?: Text, link?: Text & { endpoint?: { payload?: { url?: string } } } }[]
    }
    description?: Text
    country?: Text
    joined_date?: Text
    view_count?: Text
    canonical_channel_url?: string
    primary_links?: { title?: Text, endpoint?: { metadata?: { url?: string } } }[]
  } | undefined
  if (!node) return undefined
  const view = node.metadata
  if (view) {
    return {
      description: presentText(view.description),
      biography: presentText(view.artist_bio),
      country: presentText(view.country),
      joinedDateText: presentText(view.joined_date),
      viewCountText: presentText(view.view_count),
      subscriberCountText: presentText(view.subscriber_count),
      videoCountText: presentText(view.video_count),
      canonicalUrl: view.canonical_channel_url,
      links: (view.links ?? []).flatMap((link) => {
        const title = presentText(link.title)
        // the shortened form upstream shows, such as lnk.to/abc
        const displayUrl = presentText(link.link)
        const url = outboundUrl(link.link?.endpoint?.payload?.url) ?? outboundUrl(displayUrl && `https://${displayUrl}`)
        return title && url ? [{ title, url, displayUrl }] : []
      }),
    }
  }
  const legacy = node
  // the legacy renderer carries no counts beyond views, so those stay absent rather than back-filled
  const about: SourceChannelAbout = {
    description: presentText(legacy.description),
    country: presentText(legacy.country),
    joinedDateText: presentText(legacy.joined_date),
    viewCountText: presentText(legacy.view_count),
    canonicalUrl: legacy.canonical_channel_url,
    links: (legacy.primary_links ?? []).flatMap((link) => {
      const title = presentText(link.title)
      const url = outboundUrl(link.endpoint?.metadata?.url)
      return title && url ? [{ title, url }] : []
    }),
  }
  return Object.values(about).some((value) => value !== undefined && value.length !== 0) ? about : undefined
}

export const normalizeCommunityPost = (input: unknown): SourcePost | undefined => {
  const node = input as {
    id?: string
    author?: Author
    content?: Text
    published?: Text
    vote_count?: Text
    vote_status?: string
    is_members_only?: boolean
    members_only_label?: string
    action_buttons?: {
      like_button?: { is_toggled?: boolean }
      dislike_button?: { is_toggled?: boolean }
      reply_button?: { text?: string, label?: string }
    }
    attachment?: unknown
  } | undefined
  const id = node?.id
  if (!id) return undefined
  const attachment = node?.attachment as {
    type?: string
    title?: Text
    image?: Thumbnail[]
    thumbnails?: Thumbnail[]
    images?: { image?: Thumbnail[], thumbnails?: Thumbnail[] }[]
    total_votes?: Text
    choices?: {
      text?: Text
      vote_percentage_if_selected?: Text
      vote_percentage_if_not_selected?: Text
      image?: Thumbnail[]
    }[]
  } | undefined
  const likeToggled = node?.action_buttons?.like_button?.is_toggled === true
  const dislikeToggled = node?.action_buttons?.dislike_button?.is_toggled === true
  const parsedLikeStatus = likeToggled || node?.vote_status === 'LIKE'
    ? 'LIKE' as const
    : dislikeToggled || node?.vote_status === 'DISLIKE'
      ? 'DISLIKE' as const
      : node?.vote_status === 'INDIFFERENT' || node?.action_buttons?.like_button
        ? 'INDIFFERENT' as const
        : undefined
  const commentCountText = presentText(node?.action_buttons?.reply_button?.text)
  const commentCountLabel = presentText(node?.action_buttons?.reply_button?.label)
  const runs = normalizeRuns(node?.content)
  const multiImages = (attachment?.images ?? [])
    .map((entry) => thumbnail(entry.image ?? entry.thumbnails))
    .filter((url): url is string => Boolean(url))
  const poll = attachment?.choices?.length
    ? {
        totalVotesText: presentText(attachment.total_votes),
        choices: attachment.choices.map((choice) => ({
          text: presentText(choice.text) ?? '',
          votePercentage: presentText(choice.vote_percentage_if_not_selected) ?? presentText(choice.vote_percentage_if_selected),
          image: thumbnail(choice.image, AVATAR_WIDTH),
        })),
      }
    : undefined
  const isMembersOnly = node?.is_members_only === true
  const membersOnlyLabel = node?.members_only_label?.trim() || undefined
  const attachedPlaylist = attachment?.type === 'Playlist' ? normalizeGridPlaylist(attachment) : undefined
  const attachedVideo = attachment && !attachedPlaylist ? normalizeFeedVideo(attachment) : undefined
  // a video that is not public any more comes with a title that says so and no id (measured 2026-12-25)
  const unavailableVideoText = attachment?.type === 'Video' && !attachedVideo ? presentText(attachment.title) : undefined
  const attachedImage = attachedPlaylist || attachedVideo || unavailableVideoText || attachment?.type === 'Poll' || multiImages.length > 0
    ? undefined
    : thumbnail(attachment?.image ?? attachment?.thumbnails)
  return {
    id,
    author: authorChannel(node?.author),
    text: presentText(node?.content) ?? '',
    ...(runs.length > 0 ? { runs } : {}),
    publishedText: presentText(node?.published),
    voteCountText: presentText(node?.vote_count),
    ...(isMembersOnly ? { isMembersOnly: true, ...(membersOnlyLabel ? { membersOnlyLabel } : {}) } : {}),
    ...(parsedLikeStatus ? { likeStatus: parsedLikeStatus } : {}),
    ...(commentCountText ? { commentCountText } : {}),
    ...(commentCountLabel ? { commentCountLabel } : {}),
    // guarded because normalizeFeedVideo takes a node rather than a maybe-node and throws on undefined
    attachedPlaylist,
    attachedVideo,
    unavailableVideoText,
    attachedImage,
    ...(multiImages.length > 0 ? { attachedImages: multiImages } : {}),
    ...(poll ? { poll } : {}),
  }
}

// youtube.com draws the icon of the site before a link that is only "/ name", which says nothing without it
const siteLink = (text: string, url: string | undefined) => {
  const site = !url || url.startsWith('/') ? 'youtube.com' : new URL(url).hostname.replace(/^www\./, '')
  return text.replace(/^\s*(\/\s\S+)\s*$/, `${site}\u00a0$1`)
}

// deliberately NOT Text.toHTML(): that returns a markup string, and rendering it injects upstream HTML into the tree
export const normalizeRuns = (value: string | Text | undefined): SourceTextRun[] => {
  if (typeof value === 'string') return value.length > 0 ? [{ text: value }] : []
  const runs = (value as { runs?: RunNode[] } | undefined)?.runs
  if (!runs || runs.length === 0) {
    const flat = presentText(value)
    return flat ? [{ text: flat }] : []
  }
  return runs.flatMap<SourceTextRun>((run): SourceTextRun[] => {
    const emoji = run.emoji
    const isCustomEmoji = Boolean(
      emoji
      && (emoji.is_custom === true
        || emoji.is_custom_emoji === true
        || (typeof run.text === 'string' && /^:[^:]+:$/.test(run.text) && (emoji.image?.length ?? 0) > 0)),
    )
    if (isCustomEmoji && emoji) {
      const emojiUrl = safeEmojiUrl(emoji.image)
      const label = emoji.shortcuts?.find((s) => Boolean(s.trim())) ?? run.text ?? ''
      if (emojiUrl && label) {
        return [{
          text: run.text || label,
          emojiUrl,
          emojiLabel: label,
        }]
      }
    }
    const runText = run.text
    if (!runText) return []
    const payload = run.endpoint?.payload
    const startSeconds = payload?.startTimeSeconds
    const url = safeRunUrl(payload?.url)
    return [{
      text: url || payload?.browseId ? siteLink(runText, url) : runText,
      bold: run.bold === true ? true : undefined,
      url,
      videoId: payload?.videoId,
      startSeconds: typeof startSeconds === 'number' && Number.isFinite(startSeconds) ? startSeconds : undefined,
      browseId: payload?.browseId,
    }]
  })
}

// each link with the address youtube.com gives it, whatever kind of page that is
const linkedRuns = (parts: Text[] | undefined, separator = ''): SourceTextRun[] =>
  (parts ?? []).flatMap((part, index) => [
    ...(index > 0 && separator ? [{ text: separator }] : []),
    ...(part.runs ?? [{ text: presentText(part) } as RunNode]).flatMap((run) => run.text ? [{ text: run.text, url: safeRunUrl(run.endpoint?.metadata?.url) }] : []),
  ])

export const normalizeNotification = (input: unknown, known?: ReadonlyMap<string, NotificationIdentity>): SourceNotification | undefined => {
  const node = input as {
    notification_id?: string
    short_message?: Text
    sent_time?: Text
    thumbnails?: Thumbnail[]
    video_thumbnails?: Thumbnail[]
    read?: boolean
  } | undefined
  const id = node?.notification_id
  const message = presentText(node?.short_message)
  if (!id || !message) return undefined
  return {
    id,
    message,
    sentText: presentText(node?.sent_time),
    // `thumbnails` is the channel avatar and `video_thumbnails` the still, never one list
    avatar: thumbnail(node?.thumbnails, AVATAR_WIDTH),
    thumbnail: thumbnail(node?.video_thumbnails, STILL_WIDTH),
    ...notificationTarget(node, known),
    read: node?.read === true ? true : undefined,
  }
}

const clampPercent = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : undefined

const legacyProgressPercent = (input: unknown) => {
  const overlays = (input as { thumbnail_overlays?: { percent_duration_watched?: number }[] }).thumbnail_overlays ?? []
  return overlays.map((overlay) => clampPercent(overlay.percent_duration_watched)).find((value) => value !== undefined)
}

const lockupProgressPercent = (image: {
  overlays?: { progress_bar?: { start_percent?: number } }[]
} | undefined) =>
  (image?.overlays ?? []).map((overlay) => clampPercent(overlay.progress_bar?.start_percent)).find((value) => value !== undefined)

// sent URL-encoded ('…%3D'), as the pp= of the card's inline-playback link carries them
const inlinePlayerParams = (value: string | undefined) => {
  if (!value) return undefined
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// a search row's strip under the description, which holds an AI summary instead on some videos
const searchChapters = (metadata: FeedVideo['expandable_metadata']) => {
  const chapters = (metadata?.expanded_content?.cards ?? []).flatMap((card) => {
    const title = presentText(card.title)
    const start = durationSeconds(text(card.time_description))
    return title && start !== undefined
      ? [{ title, startSeconds: start, thumbnail: thumbnail(card.thumbnail) }]
      : []
  })
  if (chapters.length === 0) return undefined
  const { collapsed_label: label, collapsed_title: line, expanded_title: heading } = metadata?.header ?? {}
  const strip = { chapters, chaptersTitle: presentText(heading) }
  if (presentText(label) !== 'Matching chapter') return strip
  // '0:34 Blender GOATS', the chapter that fits the search. The bar of its row stands there too, and says nothing of what was watched
  const start = durationSeconds(presentText(line)?.split(' ')[0])
  return { ...strip, matchingChapter: chapters.find((chapter) => chapter.startSeconds === start), progressPercent: undefined }
}

const isShortFeedVideo = (video: FeedVideo) =>
  video.thumbnail_overlays?.some((overlay) => overlay.type === 'ThumbnailOverlayTimeStatus' && overlay.style === 'SHORTS') === true
  || video.endpoint?.name === 'reelWatchEndpoint'
  || video.endpoint?.metadata?.url?.startsWith('/shorts/') === true

const NOT_INTERESTED_ICONS = new Set(['NOT_INTERESTED'])
const DONT_RECOMMEND_ICONS = new Set(['REMOVE_CIRCLE', 'DO_NOT_DISTURB', 'BLOCK'])

const feedbackTokenOf = (endpoint: unknown): string | undefined => {
  if (!endpoint || typeof endpoint !== 'object') return undefined
  const node = endpoint as FeedbackEndpointNode
  if (typeof node.feedback_token === 'string' && node.feedback_token.length > 0) return node.feedback_token
  if (typeof node.payload?.feedbackToken === 'string' && node.payload.feedbackToken.length > 0) return node.payload.feedbackToken
  if (node.command) {
    const nested = feedbackTokenOf(node.command)
    if (nested) return nested
  }
  for (const list of [node.actions, node.commands]) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const nested = feedbackTokenOf(item)
      if (nested) return nested
    }
  }
  return undefined
}

const classifyFeedbackTokens = (
  entries: readonly { icon?: string, label?: string, endpoint?: unknown }[],
) => {
  let notInterestedToken: string | undefined
  let dontRecommendToken: string | undefined
  for (const entry of entries) {
    const token = feedbackTokenOf(entry.endpoint)
    if (!token) continue
    const icon = entry.icon
    const label = entry.label ?? ''
    if (!notInterestedToken && ((icon && NOT_INTERESTED_ICONS.has(icon)) || /^not interested$/i.test(label))) {
      notInterestedToken = token
    } else if (!dontRecommendToken && ((icon && DONT_RECOMMEND_ICONS.has(icon)) || /don't recommend channel/i.test(label))) {
      dontRecommendToken = token
    }
  }
  return {
    ...(notInterestedToken ? { notInterestedToken } : {}),
    ...(dontRecommendToken ? { dontRecommendToken } : {}),
  }
}

const feedMenuFeedback = (menu: FeedVideo['menu']) => classifyFeedbackTokens(
  (menu?.items ?? []).map((item) => ({
    icon: item.icon_type,
    label: typeof item.text === 'string' ? item.text : presentText(item.text),
    endpoint: item.endpoint,
  })),
)

const leadingIconName = (image: LockupMenuItemNode['leading_image']) => {
  const list = Array.isArray(image) ? image : image?.sources
  return list?.[0]?.client_resource?.image_name
}

const lockupMenuFeedback = (lockup: LockupVideo) => classifyFeedbackTokens(
  (lockup.metadata?.menu_button?.on_tap?.command?.inline_content?.content?.items ?? []).map((item) => ({
    icon: leadingIconName(item.leading_image),
    label: typeof item.title === 'string' ? item.title : presentText(item.title),
    endpoint: item.renderer_context?.command_context?.on_tap,
  })),
)

const START = new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'short' })

// 'Scheduled for DATE_PLACEHOLDER' or 'Premieres DATE_PLACEHOLDER', the date left for the page to print
const startText = ({ upcoming, upcoming_text }: FeedVideo) =>
  upcoming && presentText(upcoming_text)?.replace('DATE_PLACEHOLDER', START.format(upcoming))

export const normalizeFeedVideo = (input: unknown): SourceVideo | undefined => {
  const video = input as FeedVideo
  const id = video.video_id ?? video.id
  const title = text(video.title)
  if (!id || !title) return undefined
  const snippetRuns = video.snippets?.flatMap((snippet) => normalizeRuns(snippet.text))
  return {
    id,
    title,
    description: presentText(video.description ?? video.description_snippet),
    descriptionSnippet: presentText(video.description_snippet),
    snippetRuns: snippetRuns?.length ? snippetRuns : undefined,
    thumbnail: video.best_thumbnail?.url ?? thumbnail(video.thumbnails, STILL_WIDTH),
    thumbnailSrcset: srcset(video.thumbnails),
    animatedThumbnail: Array.isArray(video.rich_thumbnail) ? thumbnail(video.rich_thumbnail) : undefined,
    durationSeconds: duration(video),
    isMusic: video.thumbnail_overlays?.some((overlay) => overlay.type === 'ThumbnailOverlayTimeStatus' && overlay.icon_type === 'MUSIC')
      ? true
      : undefined,
    viewCount: presentText(video.short_view_count) ?? presentText(video.view_count),
    // a live VideoCard's one line holds no date, which youtubei.js reads as 'N/A'
    publishedText: presentText(video.published ?? video.top_metadata_items?.[0]) ?? startText(video),
    isLive: video.is_live === true ? true : undefined,
    progressPercent: legacyProgressPercent(video),
    isUpcoming: video.is_upcoming === true ? true : undefined,
    isShort: isShortFeedVideo(video) ? true : undefined,
    isMembersOnly: hasBadgeStyle(video.badges, 'MEMBERS_ONLY') ? true : undefined,
    badges: badgeTexts([...(video.offer_buttons ?? []), ...(video.badges ?? [])]),
    verticalPoster: video.use_vertical_poster === true ? true : undefined,
    inlinePlayerParams: inlinePlayerParams(video.inline_player_params),
    ...authorByline(video.author),
    ...searchChapters(video.expandable_metadata),
    ...feedMenuFeedback(video.menu),
  }
}

// "Guess The Flag, 241 million views - play Short", in a search with ", 1 year ago" behind the views
const SHORT_LABEL = /^(.*), (\S+(?: thousand| million| billion)? views?)(?:, (.+ ago))? - play Short$/s

export const normalizeShortsLockup = (input: unknown): SourceVideo | undefined => {
  const node = input as {
    entity_id?: string
    thumbnail?: Thumbnail[]
    content_image?: { image?: Thumbnail[], primary_thumbnail?: { image?: Thumbnail[] } }
    thumbnail_view_model?: { image?: Thumbnail[] }
    on_tap_endpoint?: { payload?: { videoId?: string, sequenceParams?: string } }
    overlay_metadata?: { primary_text?: Text, secondary_text?: Text }
    accessibility_text?: string
    badge?: { label?: string, text?: string }
    inline_player_params?: string
    inline_player_data?: { payload?: { params?: string } }
  } | undefined
  const id = node?.on_tap_endpoint?.payload?.videoId ?? node?.entity_id
  // youtube.com moved the views into a row that youtubei.js drops, and on the Shorts page sends no title but here (2026-12-25)
  const [, name, views, age] = SHORT_LABEL.exec(node?.accessibility_text ?? '') ?? []
  const title = presentText(node?.overlay_metadata?.primary_text) ?? name ?? node?.accessibility_text
  if (!id || !title) return undefined
  // i.ytimg.com/vi/ID/hqdefault.jpg is the canonical still for any public video id, used when the node carries none.
  // It and a feed lockup's own still letterbox the vertical frame, so a portrait tile crops into their bars; the
  // thumbnail view's image is the portrait frame itself (405x608 on a channel's Shorts tab, 2026-11-10), and the reel
  // endpoint's poster is the true 1080x1920 frame and wins wherever it exists
  const image = thumbnail(node?.thumbnail_view_model?.image)
    ?? thumbnail(node?.thumbnail)
    ?? thumbnail(node?.content_image?.primary_thumbnail?.image ?? node?.content_image?.image)
    ?? `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`
  return {
    id,
    title,
    thumbnail: image,
    // no durationSeconds: Shorts carry no length on this node and a card should not show one
    viewCount: presentText(node?.overlay_metadata?.secondary_text) ?? (views && inShort(views)),
    publishedText: age && inShort(age),
    isShort: true,
    shortsSequence: node?.on_tap_endpoint?.payload?.sequenceParams,
    inlinePlayerParams: inlinePlayerParams(node?.inline_player_params ?? node?.inline_player_data?.payload?.params),
    badges: badgeTexts(node?.badge ? [node.badge] : undefined),
  }
}

export const normalizeVideoDetails = (input: unknown): SourceVideo | undefined => {
  const video = input as VideoDetails
  if (!video.id || !video.title) return undefined
  return {
    id: video.id,
    title: video.title,
    description: video.short_description,
    thumbnail: thumbnail(video.thumbnail, STILL_WIDTH),
    thumbnailSrcset: srcset(video.thumbnail),
    durationSeconds: video.duration,
    viewCount: video.view_count === undefined ? undefined : String(video.view_count),
    isLive: video.is_live === true ? true : undefined,
    badges: [],
    channel: video.channel_id && video.author
      ? { id: video.channel_id, name: video.author }
      : undefined,
  }
}

// an explicit allow-list rather than "not VIDEO" so a playlist lockup falls through to normalizePlaylistLockup instead of being swallowed here: the collection kinds have their own normalizers and must never be forced through this one
const VIDEO_LOCKUPS = new Set(['UNSPECIFIED', 'VIDEO', 'SHORT', 'CLIP', 'MOVIE'])

// A stream that runs round the clock is a STATION too, with a video's id (measured 2026-12-25)
const isVideoLockup = ({ content_type: type = 'UNSPECIFIED', content_id: id }: LockupVideo) =>
  VIDEO_LOCKUPS.has(type) || (type === 'STATION' && /^[\w-]{11}$/.test(id ?? ''))

export const normalizeLockupVideo = (input: unknown, { own = false }: { own?: boolean } = {}): SourceVideo | undefined => {
  const lockup = input as LockupVideo
  if (!isVideoLockup(lockup)) return undefined
  const id = lockup.content_id
  const title = text(lockup.metadata?.title)
  if (!id || !title) return undefined
  const image = lockup.content_image?.primary_thumbnail ?? lockup.content_image
  const badges = image?.overlays?.flatMap((overlay) => overlay.badges ?? []) ?? []
  const length = badges.find((badge) => durationSeconds(badge.text) !== undefined)
  const { byline, stats, description } = lockupLines(lockup, own)
  const [views, age] = isAge(stats[0]) ? [undefined, stats[0]] : stats
  const metadata = lockup.metadata?.metadata
  const rowBadges = metadata?.metadata_rows?.flatMap((row) => row.badges ?? []) ?? []
  const onTap = lockup.renderer_context?.command_context?.on_tap
  const isShort = lockup.content_type === 'SHORT'
    || onTap?.name === 'reelWatchEndpoint'
    || onTap?.metadata?.url?.startsWith('/shorts/') === true
  const isUpcoming = badges.some((badge) => {
    const label = presentText(badge.text)
    return badge.badge_style?.includes('UPCOMING')
      || (label !== undefined && /\b(upcoming|scheduled|a venir|à venir)\b/i.test(label))
  })
  const premiereBadges = badges
    .map((badge) => ({ style: badge.badge_style, label: presentText(badge.text) }))
    .filter(({ style, label }) =>
      style?.includes('PREMIERE') || (label !== undefined && /\bpremi[eè]re\b/i.test(label)),
    )
    .map(({ label }) => label ?? 'Premiere')
  const lockupBadges = premiereBadges.length > 0
    ? premiereBadges
    : hasBadgeStyle(rowBadges, 'PREMIERE')
      ? ['Premiere']
      : []
  return {
    id,
    title,
    thumbnail: thumbnail(image?.image, STILL_WIDTH),
    thumbnailSrcset: srcset(image?.image),
    animatedThumbnail: thumbnail(
      image?.overlays?.find((overlay) => overlay.type === 'AnimatedThumbnailOverlayView')?.thumbnail,
    ),
    thumbnailBadge: image?.overlays
      ?.filter((overlay) => overlay.position?.endsWith('_TOP_START'))
      .flatMap((overlay) => overlay.badges ?? [])
      .map((badge) => presentText(badge.text))
      .find((label) => Boolean(label)),
    durationSeconds: durationSeconds(length?.text),
    isMusic: length?.icon_name === 'MUSIC' ? true : undefined,
    viewCount: text(views?.text),
    viewCountIcon: VIEW_COUNT_ICONS.has(views?.leading_icon_name ?? '') ? true : undefined,
    publishedText: text(age?.text),
    ...(description ? { descriptionSnippet: description } : {}),
    // a collaboration's row sends none, and youtube.com draws only the gap there
    metaDelimiter: metadata?.delimiter ?? ' ',
    isLive: badges.some((badge) => badge.badge_style?.includes('LIVE')) ? true : undefined,
    progressPercent: lockupProgressPercent(image),
    ...(isUpcoming ? { isUpcoming: true } : {}),
    isShort: isShort ? true : undefined,
    // youtube.com's lockups carry it as a badge on a line of its own under the date (measured 2026-11-10)
    isMembersOnly: hasBadgeStyle([...badges.map((badge) => ({ style: badge.badge_style })), ...rowBadges], 'MEMBERS_ONLY')
      ? true
      : undefined,
    badges: [...lockupBadges, ...badgeTexts(rowBadges.filter((badge) => /COMMERCE|PREMIUM|MEDIA|DEFAULT/.test(badge.style ?? '')))],
    inlinePlayerParams: inlinePlayerParams(lockup.inline_player_params),
    ...lockupByline(lockup, byline),
    ...lockupMenuFeedback(lockup),
  }
}

// an album's OLAK5uy_ id, a station's RDCLAK5uy_ one and the PL one of a show, a podcast or a course open at
// /playlist?list= like any playlist's
const PLAYLIST_LOCKUPS = new Set(['PLAYLIST', 'ALBUM', 'STATION', 'SHOW', 'PODCAST', 'COURSE'])

// Labels youtube.com puts in row 0 of a playlist lockup in place of a channel byline (often still carrying the
// channel's browseId on the text run, which would overwrite Channel.name in the normalized cache).
const PLAYLIST_NON_BYLINE = /^(?:(?:public|unlisted|private)(?: playlist)?|playlist|podcast|course|album|show|mix|view full playlist)$|^updated\b/i

const playlistLockupChannel = (lockup: LockupVideo, own: boolean): SourceChannel | undefined => {
  if (own) return undefined
  const byline = lockupRows(lockup)[0]?.[0]
  if (!byline) return undefined
  const textNode = lockupPartText(byline)
  const label = presentText(textNode)
  if (!label || PLAYLIST_NON_BYLINE.test(label)) return undefined
  const payload = textNode?.endpoint?.payload
  if (payload?.videoId || payload?.playlistId) return undefined
  if (payload?.browseId && !payload.browseId.startsWith('UC')) return undefined
  // A SHOW lockup puts the first episode title in row 0 without a channel link.
  if (lockup.content_type === 'SHOW' && !payload?.browseId) return undefined
  const channel = lockupChannel(lockup, byline)
  return channel?.id.startsWith('UC') ? channel : undefined
}

export const normalizePlaylistLockup = (input: unknown, { own = false }: { own?: boolean } = {}): SourcePlaylist | undefined => {
  const lockup = input as LockupVideo
  if (!PLAYLIST_LOCKUPS.has(lockup.content_type ?? '') || isVideoLockup(lockup)) return undefined
  const id = lockup.content_id
  const title = presentText(lockup.metadata?.title)
  // a series that YouTube sells has a channel's id and no playlist (measured 2026-12-25)
  if (!id || !title || id.startsWith('UC')) return undefined
  const image = lockup.content_image?.primary_thumbnail ?? lockup.content_image
  const badges = image?.overlays?.flatMap((overlay) => overlay.badges ?? []) ?? []
  // every playlist's press plays its first video, so that alone does not make a mix
  const isMix = badges.some((badge) => badge.icon_name === 'MIX')
  return {
    id,
    title,
    maker: playlistLockupChannel(lockup, false)?.name.trim(),
    thumbnail: thumbnail(image?.image, STILL_WIDTH),
    videoCountText: badges.map((badge) => badge.text).find((value) => Boolean(value)),
    updatedText: lockupRows(lockup).flat().map((part) => presentText(lockupPartText(part))).find((value) => value?.startsWith('Updated ')),
    channel: playlistLockupChannel(lockup, own),
    pageLabel: presentText(lockupRows(lockup).flat().map(lockupPartText).find((label) => label?.endpoint?.payload?.browseId?.startsWith('VL'))),
    mixVideoId: isMix ? lockup.renderer_context?.command_context?.on_tap?.payload?.videoId : undefined,
    mixNames: isMix ? presentText(lockupPartText(lockupRows(lockup)[0]?.[0])) : undefined,
  }
}

export const normalizeGridPlaylist = (input: unknown, { own = false }: { own?: boolean } = {}): SourcePlaylist | undefined => {
  const node = input as GridPlaylistNode
  const id = node.id
  const title = presentText(node.title)
  if (!id || !title) return undefined
  const maker = own ? undefined : bylineChannel(node.author)
  return {
    id,
    title,
    // the renderer holds an album's own cover, where the plain list starts with the still of its first video
    thumbnail: thumbnail(node.thumbnail_renderer?.thumbnail, STILL_WIDTH)
      ?? thumbnail(node.thumbnails, STILL_WIDTH)
      ?? thumbnail(node.sidebar_thumbnails, STILL_WIDTH),
    // '3 songs' or '10 lessons' stands on the picture, '3 videos' in the plain field
    videoCountText: node.thumbnail_overlays?.map((overlay) => presentText(overlay.text)).find((value) => /^\d/.test(value ?? ''))
      ?? presentText(node.video_count) ?? presentText(node.video_count_short),
    // in a post the byline reads 'TED-Ed · Playlist', which would become the channel's name
    channel: maker && { ...maker, name: maker.name.replace(/ · (?:Playlist|Album)$/, '') },
  }
}

// A channel's Shows tab: the show is the playlist its browse opens (`VL` + the playlist id), counted in episodes
export const normalizeGridShow = (input: unknown): SourcePlaylist | undefined => {
  const node = input as {
    title?: Text
    thumbnail_renderer?: { thumbnail?: Thumbnail[] }
    endpoint?: { payload?: { browseId?: string } }
    thumbnail_overlays?: { text?: Text }[]
    author?: Author
  }
  const browseId = node.endpoint?.payload?.browseId
  const id = browseId?.startsWith('VL') ? browseId.slice(2) : undefined
  const title = presentText(node.title)
  if (!id || !title) return undefined
  return {
    id,
    title,
    thumbnail: thumbnail(node.thumbnail_renderer?.thumbnail, STILL_WIDTH),
    videoCountText: node.thumbnail_overlays?.map((overlay) => presentText(overlay.text)).find(Boolean),
    channel: bylineChannel(node.author),
  }
}

// A channel's Home tab heads with a player node rather than a lockup: it carries no still and no length,
// though its description carries structured runs and its inline playback endpoint carries hover preview params.
export const normalizeFeaturedVideo = (input: unknown): SourceVideo | undefined => {
  const node = input as {
    id?: string
    title?: Text
    description?: Text
    view_count?: Text
    published_time?: Text
    duration?: { seconds?: number, text?: string }
    length_text?: Text
    inline_player_params?: string
    is_live?: boolean
  } | undefined
  const id = node?.id
  const title = presentText(node?.title)
  if (!id || !title) return undefined
  const runs = normalizeRuns(node?.description).map((run) => ({
    ...run,
    url: run.url ? outboundUrl(run.url) : undefined,
    browseId: run.browseId?.startsWith('UC') || run.browseId === 'FEhashtag' ? run.browseId : undefined,
  }))
  const length = Number.isFinite(node?.duration?.seconds)
    ? node?.duration?.seconds
    : durationSeconds(text(node?.length_text) ?? node?.duration?.text)
  return {
    id,
    title,
    descriptionRuns: runs.length > 0 ? runs : undefined,
    thumbnail: `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`,
    durationSeconds: length,
    viewCount: presentText(node?.view_count),
    publishedText: presentText(node?.published_time),
    inlinePlayerParams: inlinePlayerParams(node?.inline_player_params),
    ...(node?.is_live === true ? { isLive: true } : {}),
    badges: [],
  }
}

// a box art is drawn 210px wide, so 420 covers it at 2x
const BOX_ART_WIDTH = 420

const normalizeGame = (input: unknown): SourceGame | undefined => {
  const game = (input as {
    game?: { title?: Text, box_art?: Thumbnail[], live_viewers_text?: Text, endpoint?: { payload?: { browseId?: string } } }
  }).game
  const id = game?.endpoint?.payload?.browseId
  const title = presentText(game?.title)
  return id && title
    ? { id, title, boxArt: thumbnail(game?.box_art, BOX_ART_WIDTH), viewersText: presentText(game?.live_viewers_text) }
    : undefined
}

// a topic channel's rows link to browses of their own (/channel/UC4R8DWoMoI7CAwX8_LjQHig/livetab?ss=CKEK) that no route
// here opens
const UNROUTED_ROW = /\/(livetab|sportstab)\b/

// Dispatched on the node type: a GridVideo also passes normalizeGridPlaylist's id-and-title check, and normalizeFeedChannel's author check.
export const normalizeChannelShelf = (
  input: unknown,
  readPost: typeof normalizeCommunityPost = normalizeCommunityPost,
): SourceChannelShelf | undefined => {
  const node = input as {
    type?: string
    title?: Text
    subtitle?: Text
    header?: { title?: Text, subtitle?: Text }
    endpoint?: { metadata?: { url?: string } }
    play_all_button?: { endpoint?: { payload?: { videoId?: string, playlistId?: string } } }
    content?: { items?: unknown[], contents?: unknown[] }
    items?: unknown[]
    contents?: unknown[]
    cards?: unknown[]
  } | undefined
  // comes without a title, and its lockup has a search result's rows: the channel with the viewers, then the description
  const lead = node?.type === 'ChannelFeaturedContent'
  const title = lead ? 'Featured' : presentText(node?.title) ?? presentText(node?.header?.title)
  if (!title) return undefined
  const url = node?.endpoint?.metadata?.url
  const start = node?.play_all_button?.endpoint?.payload
  const rich = node?.type === 'RichShelf'
  const shelf: SourceChannelShelf = {
    title,
    subtitle: presentText(node?.subtitle) ?? presentText(node?.header?.subtitle),
    url: url?.startsWith('/') && !url.startsWith('//') && !UNROUTED_ROW.test(url) ? url : undefined,
    // a row of joint videos plays a list without an id (/watch_videos?video_ids=), which no route here opens
    playAllUrl: start?.videoId && start.playlistId ? `/watch?v=${start.videoId}&list=${start.playlistId}` : undefined,
    expandable: rich ? true : undefined,
    lead: lead ? true : undefined,
    videos: [],
    shorts: [],
    playlists: [],
    channels: [],
    games: [],
    posts: [],
  }
  for (const entry of node?.content?.items ?? node?.content?.contents ?? node?.items ?? node?.contents ?? node?.cards ?? []) {
    const item = (entry as { type?: string }).type === 'RichItem' ? (entry as { content?: unknown }).content : entry
    const type = (item as { type?: string } | undefined)?.type
    if (type === 'LockupView') {
      const channel = normalizeChannelLockup(item)
      if (channel) {
        shelf.channels.push(channel)
        continue
      }
      const video = normalizeLockupVideo(item, { own: !lead })
      const playlist = video ? undefined : normalizePlaylistLockup(item, { own: true })
      if (video && lockupLines(item as LockupVideo, true).byline.length === 0) shelf.uploads = true
      if (video) shelf.videos.push(video)
      if (playlist) shelf.playlists.push(playlist)
    } else if (type === 'GridVideo' || type === 'Video' || type === 'VideoCard') {
      const video = normalizeFeedVideo(item)
      if (video) shelf.videos.push(video)
    } else if (type === 'ShortsLockupView') {
      const short = normalizeShortsLockup(item)
      if (short) {
        shelf.shorts.push(short)
        shelf.videos.push(short)
      }
    } else if (type === 'GridPlaylist' || type === 'Playlist') {
      const playlist = normalizeGridPlaylist(item, { own: true })
      if (playlist) shelf.playlists.push(playlist)
    } else if (type === 'GridChannel' || type === 'Channel') {
      const channel = normalizeFeedChannel(item)
      if (channel) shelf.channels.push(channel)
    } else if (type === 'GameCard') {
      const game = normalizeGame(item)
      if (game) shelf.games.push(game)
    } else if (type === 'Post' || type === 'BackstagePost' || type === 'SharedPost') {
      const post = readPost(item)
      if (post && !shelf.posts.some(existing => existing.id === post.id)) shelf.posts.push(post)
    }
  }
  const { videos, shorts, playlists, channels, games, posts } = shelf
  const count = videos.length + playlists.length + channels.length + games.length + posts.length
  if (count === 0) return undefined
  return count === shorts.length ? { ...shelf, videos: [] } : shelf
}

// youtubei.js has no class for a store's product card and builds one from its keys, so these are upstream's in snake case,
// but for those inside an object, which stay as they came
type ProductCard = {
  title?: string
  thumbnail?: Thumbnail[]
  endpoint?: { payload?: { url?: string, commands?: { urlEndpoint?: { url?: string } }[] } }
  price?: string
  deals_data?: { salesData?: { originalPrice?: string } }
  additional_fees_text?: string
  from_merchant_text?: string
  price_replacement_text?: string
}

// A row of a channel's Store tab: a Shelf holding a Grid, or a HorizontalList that scrolls
export const normalizeStoreShelf = (input: unknown): SourceStoreShelf | undefined => {
  const node = input as { title?: Text, content?: { type?: string, items?: unknown[] } } | undefined
  const title = presentText(node?.title)
  const products = (node?.content?.items ?? []).flatMap((item) => {
    const card = item as ProductCard
    const payload = card.endpoint?.payload
    // the card's command logs the click first, then opens the product's page
    const url = outboundUrl(payload?.url ?? payload?.commands?.find((command) => command.urlEndpoint)?.urlEndpoint?.url)
    if (!card.title || !url) return []
    const unavailable = presentText(card.price_replacement_text)
    return [{
      title: card.title,
      url,
      thumbnail: thumbnail(card.thumbnail),
      price: unavailable ?? presentText(card.price),
      oldPrice: unavailable ? undefined : presentText(card.deals_data?.salesData?.originalPrice),
      priceNote: unavailable ? undefined : presentText(card.additional_fees_text),
      merchant: presentText(card.from_merchant_text),
    }]
  })
  if (!title || products.length === 0) return undefined
  return { title, scrolls: node?.content?.type === 'HorizontalList' ? true : undefined, products }
}

type CardAction = {
  type?: string
  channel_id?: string
  state_entity_store_key?: string
  is_signed_out?: boolean
  on_tap?: { payload?: { browseId?: string } }
}

type OfficialCardNode = {
  type?: string
  header?: {
    title?: { text?: Text }
    image?: { image?: Thumbnail[] }
    metadata?: MetadataParts
    description?: { description?: Text }
    actions?: { actions_rows?: { actions?: CardAction[] }[] }
  }
  contents?: { items?: unknown[] }[]
}

const normalizeMixLockup = (input: unknown): SourceMix | undefined => {
  const playlist = normalizePlaylistLockup(input)
  return playlist?.mixVideoId
    ? { id: playlist.id, title: playlist.title, thumbnail: playlist.thumbnail, videoId: playlist.mixVideoId }
    : undefined
}

// OfficialCardView and its HorizontalShelfView are this repo's patch of youtubei.js (patches/), which otherwise builds
// both at runtime off the first card it meets, logging each as missing. Signed out, the entity store still says
// "not subscribed", so the state is left absent there: an absent state is what makes the button sign in.
export const normalizeSearchCard = (input: unknown, mutations?: EntityMutation[]): SourceSearchCard | undefined => {
  const card = input as OfficialCardNode
  if (card.type !== 'OfficialCardView') return undefined
  const header = card.header
  const actions = header?.actions?.actions_rows?.flatMap((row) => row.actions ?? []) ?? []
  const subscribe = actions.find((action) => action.type === 'SubscribeButtonView')
  const id = subscribe?.channel_id ?? actions.map((action) => action.on_tap?.payload?.browseId).find(Boolean)
  const name = presentText(header?.title?.text)
  if (!id || !name) return undefined
  const parts = metadataTexts(header?.metadata)
  const handle = parts.find((part) => part.startsWith('@'))
  const [subscriberCountText, videoCountText] = parts.filter((part) => part !== handle)
  const items = card.contents?.flatMap((shelf) => shelf.items ?? []) ?? []
  return {
    channel: {
      id,
      name,
      avatar: thumbnail(header?.image?.image, AVATAR_WIDTH),
      handle,
      subscriberCountText,
      videoCountText,
      description: presentText(header?.description?.description),
      isSubscribed: subscribe?.is_signed_out === true ? undefined : storedSubscribed(mutations, subscribe?.state_entity_store_key),
      ...iconBadges(runIcons(header?.title?.text)),
    },
    mix: items.map(normalizeMixLockup).find((mix) => mix !== undefined),
    videos: items.flatMap((item) => normalizeLockupVideo(item) ?? []),
  }
}

// A Shelf of rows ("Latest from"), a horizontal Shelf of cards ("People also search for") and a GridShelfView of Shorts.
// A horizontal Shelf of posts holds no video and is left out.
export const normalizeSearchShelf = (input: unknown): SourceSearchShelf | undefined => {
  const node = input as {
    type?: string
    title?: Text
    subtitle?: Text
    content?: { type?: string, items?: unknown[], collapsed_item_count?: number }
    header?: { headline?: Text }
    contents?: unknown[]
  }
  if (node.type === 'GridShelfView') {
    const title = presentText(node.header?.headline)
    const shorts = (node.contents ?? []).flatMap((item) => normalizeShortsLockup(item) ?? [])
    return title && shorts.length > 0 ? { title, videos: [], shorts } : undefined
  }
  const horizontal = node.content?.type === 'HorizontalList'
  if (node.type !== 'Shelf' || !node.content || (!horizontal && node.content.type !== 'VerticalList')) return undefined
  const title = presentText(node.title)
  const videos = (node.content.items ?? []).flatMap((item) => normalizeFeedVideo(item) ?? normalizeLockupVideo(item) ?? [])
  if (!title || videos.length === 0) return undefined
  return horizontal
    ? { title, subtitle: presentText(node.subtitle), videos, horizontal, shorts: [] }
    : { title, videos, collapsedCount: node.content.collapsed_item_count, shorts: [] }
}

type TopicVideoNode = {
  endpoint?: { payload?: { videoId?: string } }
  title?: Text
  subtitle?: Text
  thumbnails?: Thumbnail[]
  hero_image?: { thumbnails?: Thumbnail[] }
  duration?: { seconds?: number }
  byline?: Text
  upcoming?: Date
}

const normalizeTopicVideo = (node: TopicVideoNode | undefined): SourceTopicVideo | undefined => {
  const id = node?.endpoint?.payload?.videoId
  const title = presentText(node?.title)
  if (!id || !title) return undefined
  const channel = bylineChannel(node.byline)
  return {
    id,
    title,
    thumbnail: thumbnail(node.hero_image?.thumbnails ?? node.thumbnails, STILL_WIDTH),
    durationSeconds: node.duration?.seconds || undefined,
    // a scheduled video's subtitle is 'Scheduled for DATE_PLACEHOLDER', the date left for the page to print
    subtitle: node.upcoming ? undefined : presentText(node.subtitle),
    channel,
    byline: channel ? undefined : presentText(node.byline),
    scheduledAt: node.upcoming?.toISOString(),
  }
}

// youtubei.js's UniversalWatchCard, whose newest video and list rows only this repo's patch of it (patches/) reads in full
export const normalizeSearchTopic = (input: unknown): SourceSearchTopic | undefined => {
  const card = input as {
    type?: string
    header?: {
      title?: Text
      subtitle?: Text
      title_endpoint?: { payload?: { browseId?: string } }
      author?: Author
      avatar?: Thumbnail[]
      style?: string
    }
    call_to_action?: TopicVideoNode & { call_to_action_button?: { label?: Text } | null }
    sections?: { lists?: { items?: TopicVideoNode[] }[] }[]
  } | undefined
  if (card?.type !== 'UniversalWatchCard') return undefined
  const title = presentText(card.header?.title)
  const browseId = card.header?.title_endpoint?.payload?.browseId
  if (!title || !browseId) return undefined
  const subtitle = presentText(card.header?.subtitle)
  const avatar = httpsUrl(thumbnail(card.header?.author?.thumbnails ?? card.header?.avatar, AVATAR_WIDTH))
  // WatchCardRichHeader puts a channel's avatar on the left (with a handle subtitle and Subscribe), and a game or league's on the right
  const isChannel = card.header?.style === 'WATCH_CARD_RICH_HEADER_RENDERER_STYLE_LEFT_AVATAR'
    || subtitle?.startsWith('@') === true
    ? true
    : undefined
  return {
    title,
    subtitle,
    ...(browseId.startsWith('VL')
      ? {
          playlistId: browseId.slice(2),
          cover: thumbnail(card.call_to_action?.hero_image?.thumbnails),
          playLabel: presentText(card.call_to_action?.call_to_action_button?.label),
        }
      : { channelId: browseId }),
    avatar,
    isChannel,
    ...authorBadges(card.header?.author),
    hero: normalizeTopicVideo(card.call_to_action),
    videos: (card.sections ?? [])
      .flatMap((section) => section.lists ?? [])
      .flatMap((list) => list.items ?? [])
      .flatMap((item) => normalizeTopicVideo(item) ?? []),
  }
}

// the playlist id is nowhere in `info` on any renderer, so the caller carries the id it browsed with
export const normalizePlaylistDetails = (input: unknown, id: string): SourcePlaylist => {
  const { info, page } = input as PlaylistDetails
  return {
    id,
    title: presentText(info?.title) ?? id,
    description: presentText(info?.description),
    thumbnail: thumbnail(info?.thumbnails, STILL_WIDTH),
    videoCountText: presentText(info?.total_items),
    viewCountText: presentText(info?.views),
    updatedText: presentText(info?.last_updated),
    privacy: info?.privacy,
    isEditable: info?.is_editable,
    canDelete: info?.can_delete,
    canReorder: info?.can_reorder,
    bylineText: presentText(info?.subtitle ?? undefined),
    hiddenVideosText: page?.alerts?.map((alert) => presentText(alert.text)).find((line) => line?.endsWith(' hidden')),
    channel: authorChannel(info?.author),
  }
}

// PlaylistVideo fuses view count and upload date into one line, bullet-separated under any hl
const videoInfoParts = (value: Text | undefined) =>
  presentText(value)?.split('•').map((part) => part.trim()).filter((part) => part.length > 0) ?? []

export const normalizePlaylistItem = (input: unknown): SourcePlaylistItem | undefined => {
  const node = input as PlaylistVideoNode
  if (node.style === 'PLAYLIST_VIDEO_RENDERER_STYLE_RECOMMENDED_VIDEO') return undefined
  const video = normalizeFeedVideo(node)
  if (!video) return undefined
  const parts = videoInfoParts(node.video_info)
  // 1-based, as YouTube numbers the rows.
  const index = Number(presentText(node.index))
  return {
    video: {
      ...video,
      viewCount: video.viewCount ?? parts[0],
      publishedText: video.publishedText ?? parts[1],
    },
    setVideoId: node.set_video_id,
    index: Number.isInteger(index) ? index : undefined,
  }
}

type PlaylistEdit = { playlistId?: string, actions?: { action?: string, setVideoId?: string }[] }

type PlaylistLockupRow = Omit<LockupVideo, 'metadata'> & {
  renderer_context?: { command_context?: { on_tap?: { payload?: { index?: number } } } }
  metadata?: {
    menu_button?: {
      on_tap?: {
        command?: {
          inline_content?: {
            content?: { items?: { renderer_context?: { command_context?: { on_tap?: { payload?: PlaylistEdit } } } }[] }
          }
        }
      }
    }
  }
}

// A lockup row has no set_video_id field, so the slot id is read off the row's own remove action for this playlist. Rows read signed out or from Liked videos carry none (measured 2026-11-01), and a row without one offers no Remove.
export const normalizePlaylistLockupItem = (input: unknown, playlistId: string): SourcePlaylistItem | undefined => {
  const video = normalizeLockupVideo(input)
  if (!video) return undefined
  const row = input as PlaylistLockupRow
  const index = row.renderer_context?.command_context?.on_tap?.payload?.index
  const setVideoId = row.metadata?.menu_button?.on_tap?.command?.inline_content?.content?.items
    ?.map((item) => item.renderer_context?.command_context?.on_tap?.payload)
    .filter((edit) => edit?.playlistId === playlistId)
    .flatMap((edit) => edit?.actions ?? [])
    .find((action) => action.action === 'ACTION_REMOVE_VIDEO' && action.setVideoId)?.setVideoId
  return {
    video,
    setVideoId,
    // the row's watch link counts from 0, where YouTube numbers the rows from 1
    index: typeof index === 'number' ? index + 1 : undefined,
  }
}

// the Text branch is taken ONLY on a real Text: stringifying an Author yields '[object Object]', which survives the 'N/A' filter
const bylineText = (author: Author | Text | undefined) => {
  const named = presentText((author as Author | undefined)?.name)
  if (named) return named
  const node = author as Text | undefined
  return typeof node?.text === 'string' ? presentText(node) : undefined
}

export const normalizePlaylistPanelVideo = (input: unknown): SourceVideo | undefined => {
  const node = input as PlaylistPanelVideoNode | undefined
  const row = node?.primary ?? node
  const id = row?.video_id
  const title = presentText(row?.title)
  if (!id || !title) return undefined
  return {
    id,
    title,
    thumbnail: thumbnail(row?.thumbnail, STILL_WIDTH),
    thumbnailSrcset: srcset(row?.thumbnail),
    durationSeconds: Number.isFinite(row?.duration?.seconds) ? row?.duration?.seconds : undefined,
    isLive: row?.thumbnail_overlays?.some((overlay) => overlay.style === 'LIVE') ? true : undefined,
    badges: [],
    ...authorByline(row?.channel),
  }
}

export const normalizeWatchPlaylist = (input: unknown): SourceWatchPlaylist | undefined => {
  const panel = input as WatchNextPlaylistPanel | undefined
  const id = panel?.id
  if (!id) return undefined
  const rows = (panel.contents ?? []).flatMap((input) => {
    const node = input as PlaylistPanelVideoNode
    const video = normalizePlaylistPanelVideo(node)
    return video ? [{ video, plays: (node.primary ?? node).selected }] : []
  })
  // counted from the playlist's first video, of which YouTube sends 200 on each side of this one (measured 2026-12-26)
  const place = panel.current_index
  const row = rows.findIndex(({ plays }) => plays)
  const currentIndex = row === -1 ? place : row
  return {
    id,
    title: presentText(panel.title),
    author: bylineText(panel.author),
    items: rows.map(({ video }) => video),
    currentIndex,
    offset: place === undefined || currentIndex === undefined ? undefined : place - currentIndex,
    total: panel.total_videos,
    isInfinite: panel.is_infinite,
  }
}

type ChapterMarker = {
  value?: {
    chapters?: { title?: Text, time_range_start_millis?: number, thumbnail?: Thumbnail[] }[]
    heatmap?: { heat_markers?: HeatMarkerNode[] }
  }
}

type HeatMarkerNode = {
  time_range_start_millis?: unknown
  marker_duration_millis?: unknown
  heat_marker_intensity_score_normalized?: unknown
  startMillis?: unknown
  durationMillis?: unknown
  intensityScoreNormalized?: unknown
}

const toHeatMarker = (node: HeatMarkerNode | null | undefined): SourceHeatMarker | undefined => {
  if (!node || typeof node !== 'object') return undefined
  const rawStart = node.time_range_start_millis ?? node.startMillis
  const rawDuration = node.marker_duration_millis ?? node.durationMillis
  const rawIntensity = node.heat_marker_intensity_score_normalized ?? node.intensityScoreNormalized
  const startMs = typeof rawStart === 'string' ? Number(rawStart) : rawStart
  const durationMs = typeof rawDuration === 'string' ? Number(rawDuration) : rawDuration
  const intensity = typeof rawIntensity === 'string' ? Number(rawIntensity) : rawIntensity
  if (typeof startMs !== 'number' || typeof durationMs !== 'number' || typeof intensity !== 'number') return undefined
  return { startMs, durationMs, intensity }
}

const toSanitizedHeatMarkers = (nodes: unknown): SourceHeatMarker[] =>
  Array.isArray(nodes)
    ? sanitizeHeatMarkers(nodes.map(node => toHeatMarker(node as HeatMarkerNode)).filter((item): item is SourceHeatMarker => item !== undefined))
    : []

// on the player bar of /next's overlay, which youtubei.js parses outside contents_memo and hands back wrapped
const normalizeChapters = (input: unknown): SourceChapter[] => {
  const overlays = (input as { player_overlays?: { is_node?: boolean, item?: () => unknown } } | undefined)?.player_overlays
  const overlay = (overlays?.is_node ? overlays.item?.() : undefined) as {
    decorated_player_bar?: { player_bar?: { markers_map?: ChapterMarker[] } }
  } | null | undefined
  const markers = overlay?.decorated_player_bar?.player_bar?.markers_map ?? []
  const chapters = markers.find((marker) => (marker.value?.chapters?.length ?? 0) > 0)?.value?.chapters ?? []
  return chapters.flatMap((chapter) => {
    const title = presentText(chapter.title)
    const start = chapter.time_range_start_millis
    return title && typeof start === 'number' && Number.isFinite(start)
      ? [{ title, startSeconds: start / 1_000, thumbnail: thumbnail(chapter.thumbnail) }]
      : []
  })
}

const normalizeHeatmap = (input: unknown): SourceHeatMarker[] => {
  const memo = (input as WatchNextResponse | undefined)?.contents_memo
  const macroEntities = (memo?.get('MacroMarkersListEntity') ?? []) as {
    marker_type?: string
    isHeatmap?: () => boolean
    markers?: HeatMarkerNode[]
  }[]
  const heatmapEntity = macroEntities.find(entity => entity.marker_type === 'MARKER_TYPE_HEATMAP' || entity.isHeatmap?.() === true)
  if (heatmapEntity?.markers) {
    const clean = toSanitizedHeatMarkers(heatmapEntity.markers)
    if (clean.length > 0) return clean
  }

  const overlays = (input as { player_overlays?: { is_node?: boolean, item?: () => unknown } } | undefined)?.player_overlays
  const overlay = (overlays?.is_node ? overlays.item?.() : undefined) as {
    decorated_player_bar?: { player_bar?: { markers_map?: ChapterMarker[] } }
  } | null | undefined
  const overlayMarkers = overlay?.decorated_player_bar?.player_bar?.markers_map ?? []
  const overlayHeatmap = overlayMarkers.find(marker => (marker.value?.heatmap?.heat_markers?.length ?? 0) > 0)?.value?.heatmap?.heat_markers
  if (overlayHeatmap) {
    const clean = toSanitizedHeatMarkers(overlayHeatmap)
    if (clean.length > 0) return clean
  }

  const raw = input as {
    framework_updates?: { entityBatchUpdate?: { mutations?: { payload?: { macroMarkersListEntity?: { markersList?: { markerType?: string, markers?: HeatMarkerNode[] } } } }[] } }
    frameworkUpdates?: { entityBatchUpdate?: { mutations?: { payload?: { macroMarkersListEntity?: { markersList?: { markerType?: string, markers?: HeatMarkerNode[] } } } }[] } }
  } | undefined
  const mutations = raw?.framework_updates?.entityBatchUpdate?.mutations ?? raw?.frameworkUpdates?.entityBatchUpdate?.mutations ?? []
  for (const mutation of mutations) {
    const list = mutation?.payload?.macroMarkersListEntity?.markersList
    if (list?.markerType !== 'MARKER_TYPE_HEATMAP') continue
    const clean = toSanitizedHeatMarkers(list.markers)
    if (clean.length > 0) return clean
  }

  return []
}

const conversationBar = (input: unknown) => {
  const results = (input as WatchNextResponse | undefined)?.contents_memo?.get('TwoColumnWatchNextResults')?.[0] as {
    conversation_bar?: { type?: string, is_replay?: boolean, continuation?: string } | null
  } | undefined
  return results?.conversation_bar
}

/** The token that opens a finished stream's or premiere's chat replay, off /next's conversation bar. */
export const chatReplayToken = (input: unknown) => {
  const bar = conversationBar(input)
  return bar?.is_replay === true && bar.continuation ? bar.continuation : undefined
}

// the sections of youtube.com's expanded description, in its order
const descriptionItems = (input: unknown): { type?: string }[] =>
  ((input as { engagement_panels?: { content?: { items?: { type?: string }[] } }[] }).engagement_panels ?? [])
    .flatMap((panel) => panel.content?.items ?? [])

const descriptionSection = (input: unknown, name: string) =>
  (descriptionItems(input) as { target_id?: string, contents?: unknown[] }[]).find((item) => item.target_id === name)?.contents?.[0]

type DetailsNode = {
  title?: Text
  subtitle?: Text
  trailing_label?: Text
  leading_image?: Thumbnail[]
  paragraphs?: Text[]
  renderer_context?: {
    command_context?: {
      on_tap?: {
        metadata?: { url?: string }
        commands?: { payload?: { videoId?: string } }[]
        // the sheet that a row opens
        command?: { inline_content?: { content?: { items?: DetailsNode[] } } }
      }
    }
  }
}

const detailsRows = (input: unknown) =>
  (descriptionSection(input, 'video-details-section') as { items?: { items?: DetailsNode[] }[] } | undefined)?.items
    ?.flatMap((list) => list.items ?? []) ?? []

const detailsRow = (input: unknown, name: string) => detailsRows(input).find((row) => presentText(row.title) === name)

const sheetItems = (row: DetailsNode | undefined) =>
  row?.renderer_context?.command_context?.on_tap?.command?.inline_content?.content?.items ?? []

// "How this was made" of a video since December 2026: a Short still has the section
const howThisWasMadeRow = (input: unknown): HowThisWasMadeNode => {
  const [header, content] = sheetItems(detailsRow(input, 'How this was made'))
  return { body_header: header?.title, body_text: content?.paragraphs?.[0] }
}

type HeroCardNode = {
  body_content?: {
    top_content?: { text?: string }
    body_content?: { items?: { metadata_rows?: { metadata_parts?: { text?: Text }[] }[] }[] }
  }
  background?: { image?: { sources?: Thumbnail[] } }
  renderer_context?: { commandContext?: { onTap?: { innertubeCommand?: { metadata?: { url?: string } } } } }
}

// the big picture card of an album, a podcast or a game, which youtubei.js builds from its keys
const heroCard = (input: unknown) => {
  const card = descriptionSection(input, 'hero-card') as HeroCardNode | undefined
  const [title, subtitle] = (card?.body_content?.body_content?.items?.[0]?.metadata_rows ?? [])
    .map((row) => presentText(row.metadata_parts?.[0]?.text))
  return {
    kind: card?.body_content?.top_content?.text,
    title,
    subtitle,
    thumbnail: thumbnail(card?.background?.image?.sources, COVER_WIDTH),
    url: safeRunUrl(card?.renderer_context?.commandContext?.onTap?.innertubeCommand?.metadata?.url),
  }
}

type ExpandableSummaryNode = {
  type?: string
  header?: {
    collapsed_label?: Text
    collapsed_title?: Text
    expanded_title?: Text
    expanded_subtitle?: Text
  }
  expanded_content?: {
    type?: string
    paragraphs?: { text?: Text }[]
  }
}

type HowThisWasMadeNode = {
  type?: string
  section_title?: Text
  body_header?: Text
  body_text?: Text
}

const normalizeVideoSummary = (input: unknown): SourceVideoSummary | undefined => {
  // Chapters also use ExpandableMetadata with HorizontalCardList/HorizontalList; gate on VideoSummaryContentView.
  const node = descriptionItems(input).find((item): item is ExpandableSummaryNode =>
    item.type === 'ExpandableMetadata'
    && (item as ExpandableSummaryNode).expanded_content?.type === 'VideoSummaryContentView',
  )
  if (!node) return undefined
  const fromParagraphs = (node.expanded_content?.paragraphs ?? [])
    .map(paragraph => presentText(paragraph.text)?.trim())
    .filter((line): line is string => Boolean(line))
  const fallback = presentText(node.header?.collapsed_title)?.trim()
  const paragraphs = fromParagraphs.length > 0 ? fromParagraphs : (fallback ? [fallback] : [])
  if (paragraphs.length === 0) return undefined
  const title = presentText(node.header?.expanded_title)?.trim()
    || presentText(node.header?.collapsed_label)?.trim()
    || 'AI-generated video summary'
  return {
    title,
    label: presentText(node.header?.collapsed_label)?.trim() || undefined,
    subtitle: presentText(node.header?.expanded_subtitle)?.trim() || undefined,
    paragraphs,
  }
}

export const normalizeHowThisWasMade = (input: unknown): SourceHowThisWasMade | undefined => {
  const node = descriptionItems(input).find((item): item is HowThisWasMadeNode =>
    item.type === 'HowThisWasMadeSectionView',
  ) ?? howThisWasMadeRow(input)
  if (!node) return undefined
  const header = presentText(node.body_header)?.trim() || undefined
  const body = presentText(node.body_text)?.trim() ?? ''
  if (!header && !body) return undefined
  // youtubei.js 18.3.0 reads `sectionText` instead of YouTube's `sectionTitle`, so section_title is commonly absent.
  const title = presentText(node.section_title)?.trim() || 'How this was made'
  const bodyRuns = normalizeRuns(node.body_text).map((run) => {
    if (!run.url) return run
    const safeUrl = outboundUrl(httpsUrl(run.url))
    return safeUrl ? { ...run, url: safeUrl } : { ...run, url: undefined }
  })
  return {
    title,
    ...(header ? { header } : {}),
    body,
    bodyRuns,
  }
}

type SongNode = {
  type?: string
  title?: string
  subtitle?: string
  secondary_subtitle?: { content?: string }
  // a ContentPreviewImageView in place of the list when upstream sends no sources
  image?: Thumbnail[] | { type?: string }
  on_tap?: { payload?: { videoId?: string } }
}

type CardListNode = {
  type?: string
  header?: { subtitle?: Text }
  cards?: SongNode[]
  footer_button?: { on_tap?: { payload?: { browseId?: string } } }
}

// the description lists its chapters in a card list too, of MacroMarkersListItem
const normalizeMusicSection = (input: unknown): SourceMusicSection | undefined => {
  const list = descriptionItems(input).find((item): item is CardListNode =>
    item.type === 'HorizontalCardList' && (item as CardListNode).cards?.some((card) => card.type === 'VideoAttributeView') === true)
  const songs = (list?.cards ?? []).flatMap((card) => {
    const title = card.type === 'VideoAttributeView' ? presentText(card.title) : undefined
    return title
      ? [{
          title,
          artist: presentText(card.subtitle) || undefined,
          album: presentText(card.secondary_subtitle?.content) || undefined,
          thumbnail: Array.isArray(card.image) ? thumbnail(card.image) : undefined,
          videoId: card.on_tap?.payload?.videoId,
        }]
      : []
  })
  if (list && songs.length > 0) return { countText: presentText(list.header?.subtitle), songs, channelId: list.footer_button?.on_tap?.payload?.browseId }
  // since December 2026 a lone song is only in the sheet of the details' Music row, and its album on the big card
  const row = detailsRow(input, 'Music')
  const album = heroCard(input)
  const sheetSongs = sheetItems(row).flatMap((item) => {
    const title = presentText(item.title)
    const artist = presentText(item.subtitle)
    // what the sheet offers to do with the song has no second line
    return title && artist
      ? [{
          title,
          artist,
          album: album.kind === 'Album' ? album.title : undefined,
          thumbnail: thumbnail(item.leading_image),
          videoId: item.renderer_context?.command_context?.on_tap?.commands?.find((command) => command.payload?.videoId)?.payload?.videoId,
        }]
      : []
  })
  return sheetSongs.length > 0 ? { countText: presentText(row?.trailing_label), songs: sheetSongs } : undefined
}

type ShelfNode = {
  type?: string
  target_id?: string
  header_title?: string
  header_subtitle?: string
  video_attributes?: (SongNode & { on_tap?: { metadata?: { url?: string } } })[]
  section_title?: Text
  media_lockups?: {
    title?: Text
    short_byline_text?: Text
    video_count_short_text?: Text
    thumbnail?: Thumbnail[]
    endpoint?: { metadata?: { url?: string } }
  }[]
}

const descriptionShelf = (title: string | undefined, subtitle: string | undefined, cards: (Omit<SourceInfoCard, 'title'> & { title?: string })[]) => {
  const named = cards.filter((card): card is SourceInfoCard => Boolean(card.title))
  return title && named.length > 0 ? [{ title, subtitle, cards: named }] : []
}

// an album, a podcast or a game, the people and games in the video, and the course it belongs to
const normalizeShelves = (input: unknown, hasMusic: boolean): SourceDescriptionShelf[] =>
  (descriptionItems(input) as ShelfNode[]).flatMap((item) => {
    if (item.target_id === 'hero-card') {
      const { kind, ...card } = heroCard(input)
      // Music names the album beside its song
      return hasMusic && kind === 'Album' ? [] : descriptionShelf(kind, undefined, [card])
    }
    if (item.type === 'VideoAttributesSectionView') {
      return descriptionShelf(item.header_title, item.header_subtitle, (item.video_attributes ?? []).map((card) => ({
        title: presentText(card.title),
        subtitle: presentText(card.subtitle),
        thumbnail: Array.isArray(card.image) ? thumbnail(card.image, COVER_WIDTH) : undefined,
        url: safeRunUrl(card.on_tap?.metadata?.url),
      })))
    }
    if (item.type === 'VideoDescriptionCourseSection') {
      return descriptionShelf(presentText(item.section_title), undefined, (item.media_lockups ?? []).map((lockup) => ({
        title: presentText(lockup.title),
        subtitle: presentText(lockup.short_byline_text),
        thumbnail: thumbnail(lockup.thumbnail, COVER_WIDTH),
        duration: presentText(lockup.video_count_short_text),
        url: safeRunUrl(lockup.endpoint?.metadata?.url),
      })))
    }
    return []
  })

type MetadataRowNode = { title?: Text, contents?: Text[] }

// a film's provider, rating and actors, the notice of an age limit, a licence
const metadataRows = (rows: MetadataRowNode[] | undefined): SourceDetailRow[] =>
  (rows ?? []).flatMap((row) => {
    const label = presentText(row.title)
    const runs = linkedRuns(row.contents, ', ')
    return label && runs.length > 0 ? [{ label, runs }] : []
  })

// drawn from elsewhere: YouTube's rows of the counts come without a number, and the last two have a section here
const OWN_DETAILS = ['Date', 'Views', 'Viewers', 'Waiting', 'Likes', 'Music', 'How this was made']

const normalizeDetails = (input: unknown, shelves: SourceDescriptionShelf[]): SourceDetailRow[] =>
  detailsRows(input).flatMap((row) => {
    const label = presentText(row.title)
    const value = presentText(row.trailing_label)
    const repeatsBox = shelves.some((shelf) => shelf.cards.some((card) => card.title === value))
    return label && value && !repeatsBox && !OWN_DETAILS.includes(label)
      ? [{ label, runs: [{ text: value, url: safeRunUrl(row.renderer_context?.command_context?.on_tap?.metadata?.url) }] }]
      : []
  })

type ChannelCardNode = {
  section_title?: Text
  section_subtitle?: Text
  channel_avatar?: Thumbnail[]
  channel_endpoint?: { payload?: { browseId?: string } }
  creator_videos_button?: { endpoint?: { metadata?: { url?: string } } }
  creator_about_button?: { endpoint?: { metadata?: { url?: string } } }
  creator_custom_url_buttons?: { title?: string, on_tap?: { payload?: { url?: string } } }[]
  infocards?: { content?: InfoCardNode }[]
}

// youtubei.js has no class for StructuredDescriptionChannelLockup and builds one from its keys, in snake case
type InfoCardNode = {
  type?: string
  title?: Text
  subtitle?: Text
  short_byline_text?: Text
  subscriber_count_text?: Text
  length_text?: Text
  thumbnail?: Thumbnail[]
  thumbnail_details?: Thumbnail[]
  endpoint?: { payload?: { videoId?: string, browseId?: string, url?: string } }
}

const normalizeInfoCard = (card: InfoCardNode | undefined): SourceInfoCard[] => {
  const title = presentText(card?.title)
  if (!card || !title) return []
  if (card.type === 'StructuredDescriptionVideoLockup') {
    const videoId = card.endpoint?.payload?.videoId
    return videoId
      ? [{ title, subtitle: presentText(card.short_byline_text), thumbnail: thumbnail(card.thumbnail), duration: presentText(card.length_text), videoId }]
      : []
  }
  if (card.type === 'StructuredDescriptionChannelLockup') {
    const channelId = card.endpoint?.payload?.browseId
    return channelId
      ? [{ title, subtitle: presentText(card.subscriber_count_text), thumbnail: thumbnail(card.thumbnail), channelId }]
      : []
  }
  if (card.type === 'MediaLockup') {
    const url = outboundUrl(card.endpoint?.payload?.url)
    return url ? [{ title, subtitle: presentText(card.subtitle), thumbnail: thumbnail(card.thumbnail_details), url }] : []
  }
  return []
}

const normalizeChannelCard = (input: unknown): SourceChannelCard | undefined => {
  const card = descriptionItems(input).find((item) => item.type === 'VideoDescriptionInfocardsSection') as ChannelCardNode | undefined
  const id = card?.channel_endpoint?.payload?.browseId
  const name = presentText(card?.section_title)
  if (!card || !id || !name) return undefined
  return {
    id,
    name,
    avatar: thumbnail(card.channel_avatar, AVATAR_WIDTH),
    subscriberCountText: presentText(card.section_subtitle),
    videosUrl: card.creator_videos_button?.endpoint?.metadata?.url,
    aboutUrl: card.creator_about_button?.endpoint?.metadata?.url,
    links: (card.creator_custom_url_buttons ?? []).flatMap((button) => {
      const url = outboundUrl(button.on_tap?.payload?.url)
      return button.title && url ? [{ title: button.title, url }] : []
    }),
    cards: (card.infocards ?? []).flatMap((infocard) => normalizeInfoCard(infocard.content)),
  }
}

type CardNode = {
  teaser?: { message?: Text }
  cue_ranges?: { start_card_active_ms?: string, teaser_duration_ms?: string }[]
}

// /next's top-level cards, not the player answer's, whose cards hold only a "View corrections" stub (measured on 47 videos)
const normalizeCardTeasers = (input: unknown): SourceCardTeaser[] =>
  ((input as { cards?: { cards?: CardNode[] } }).cards?.cards ?? []).flatMap((card) => {
    const message = presentText(card.teaser?.message)
    const range = card.cue_ranges?.[0]
    const startMs = Number(range?.start_card_active_ms)
    const durationMs = Number(range?.teaser_duration_ms)
    return message && Number.isFinite(startMs) && Number.isFinite(durationMs) ? [{ text: message, startMs, durationMs }] : []
  })

type PanelCommand = {
  identifier?: { tag?: string }
  contentSourcePanelIdentifier?: { tag?: string }
  globalConfiguration?: { params?: string }
}

type TranscriptSectionNode = {
  type?: string
  primary_button?: {
    endpoint?: {
      payload?: PanelCommand & {
        commands?: { updateEngagementPanelContentCommand?: PanelCommand, showEngagementPanelEndpoint?: PanelCommand }[]
      }
    }
  }
}

/* The description's "Show transcript" opens youtube.com's own panel with a get_panel call, never the older
   engagement-panel-searchable-transcript /next still lists (measured 2026-11-10): a video with chapters names it in an
   updateEngagementPanelContentCommand, one without in a showEngagementPanelEndpoint. */
const normalizeTranscriptPanel = (input: unknown): SourceTranscriptPanel | undefined => {
  const section = descriptionItems(input).find((item) => item.type === 'VideoDescriptionTranscriptSection') as TranscriptSectionNode | undefined
  const payload = section?.primary_button?.endpoint?.payload
  const commands = [
    payload,
    ...(payload?.commands ?? []).map((command) => command.updateEngagementPanelContentCommand ?? command.showEngagementPanelEndpoint),
  ]
  for (const command of commands) {
    const panelId = command?.contentSourcePanelIdentifier?.tag ?? command?.identifier?.tag
    const params = command?.globalConfiguration?.params
    if (panelId && params) return { panelId, params }
  }
  return undefined
}

type TranscriptItem = {
  macroMarkersPanelItemViewModel?: {
    item?: {
      timelineItemViewModel?: { timestamp?: string, contentItems?: { transcriptSegmentViewModel?: { simpleText?: string } }[] }
      timelineChapterViewModel?: { title?: string }
    }
    onTap?: { innertubeCommand?: { watchEndpoint?: { startTimeSeconds?: number } } }
  }
}

type TranscriptItemSection = { itemSectionRenderer?: { header?: TranscriptItem, contents?: TranscriptItem[] } }

type TranscriptAnswer = {
  content?: {
    engagementPanelSectionListRenderer?: {
      content?: {
        sectionListRenderer?: {
          contents?: TranscriptItemSection[]
          header?: { searchInputViewModel?: { onInputAction?: { command?: { innertubeCommand?: { continuationCommand?: { token?: string } } } } } }
        }
      }
    }
  }
  onResponseReceivedCommand?: { reloadContinuationItemsCommand?: { continuationItems?: TranscriptItemSection[] } }
}

const transcriptLines = (items: readonly TranscriptItem[]): SourceTranscriptLine[] => items.flatMap((item) => {
  const line = item.macroMarkersPanelItemViewModel?.item?.timelineItemViewModel
  const timestamp = line?.timestamp
  const text = line?.contentItems?.map((content) => content.transcriptSegmentViewModel?.simpleText ?? '').join(' ').trim()
  const startSeconds = timestamp?.split(':').reduce((total, part) => total * 60 + Number(part), 0)
  return timestamp && text && Number.isFinite(startSeconds) ? [{ startSeconds: startSeconds!, timestamp, text }] : []
})

/** A transcript from get_panel's answer: the panel's first answer, or a search's, which reloads the lines alone. */
export const normalizeTranscript = (input: unknown): SourceTranscript => {
  const answer = input as TranscriptAnswer | undefined
  const list = answer?.content?.engagementPanelSectionListRenderer?.content?.sectionListRenderer
  const sections = list?.contents ?? answer?.onResponseReceivedCommand?.reloadContinuationItemsCommand?.continuationItems ?? []
  return {
    sections: sections.flatMap(({ itemSectionRenderer: section }) => {
      const lines = transcriptLines(section?.contents ?? [])
      const header = section?.header?.macroMarkersPanelItemViewModel
      const title = header?.item?.timelineChapterViewModel?.title || undefined
      const startSeconds = title ? header?.onTap?.innertubeCommand?.watchEndpoint?.startTimeSeconds : undefined
      return lines.length > 0 ? [{ title, startSeconds, lines }] : []
    }),
    searchToken: list?.header?.searchInputViewModel?.onInputAction?.command?.innertubeCommand?.continuationCommand?.token,
  }
}

type RelatedChipNode = {
  text?: string | Text
  selected?: boolean
  is_selected?: boolean
  endpoint?: unknown
  tap_command?: unknown
  renderer_context?: { command_context?: { on_tap?: unknown } }
}

type RelatedChipContainer = {
  type?: string
  content?: RelatedChipContainer
  header?: RelatedChipContainer
  chips?: RelatedChipNode[]
  contents?: RelatedChipNode[]
}

export type ExtractedRelatedChip = {
  label: string
  selected: boolean
  endpoint?: unknown
}

const CHIP_CONTAINER_TYPES = new Set(['ChipCloud', 'ChipBarView', 'FeedFilterChipBar'])

const collectChipsFromContainer = (node: unknown): ExtractedRelatedChip[] => {
  if (!node || typeof node !== 'object') return []
  const container = node as RelatedChipContainer
  const target = container.content && typeof container.content === 'object' ? container.content : container
  if (target.type && !CHIP_CONTAINER_TYPES.has(target.type)) return []
  const rawChips = Array.isArray(target.chips)
    ? target.chips
    : target.type === 'FeedFilterChipBar' && Array.isArray(target.contents) ? target.contents : undefined
  if (!rawChips) return []
  const collected: ExtractedRelatedChip[] = []
  for (const item of rawChips) {
    if (!item || typeof item !== 'object') continue
    const chip = item as RelatedChipNode
    const label = presentText(chip.text)?.trim()
    if (!label) continue
    const selected = chip.selected === true || chip.is_selected === true
    const endpoint = chip.endpoint ?? chip.tap_command ?? chip.renderer_context?.command_context?.on_tap
    if (!selected && !endpoint) continue
    collected.push({ label, selected, endpoint })
  }
  return collected.length >= 2 ? collected : []
}

/**
 * Extracts filter chips shown above a watch page's related videos ("All", channel name, topic, etc.).
 * Searches secondary_results first (direct nodes and ItemSection headers), then falls back to contents_memo.
 */
export const extractRelatedChips = (
  secondaryResults?: readonly unknown[],
  contentsMemo?: Map<string, unknown[]>,
): ExtractedRelatedChip[] => {
  for (const node of secondaryResults ?? []) {
    const direct = collectChipsFromContainer(node)
    if (direct.length >= 2) return direct
    const header = (node as RelatedChipContainer | undefined)?.header
    const fromHeader = collectChipsFromContainer(header)
    if (fromHeader.length >= 2) return fromHeader
  }
  for (const type of ['RelatedChipCloud', 'ChipBarView', 'ChipCloud', 'FeedFilterChipBar']) {
    for (const node of contentsMemo?.get(type) ?? []) {
      const extracted = collectChipsFromContainer(node)
      if (extracted.length >= 2) return extracted
    }
  }
  return []
}

/** Extracts plain description text from a YouTube `/next` WatchNext payload. */
export const normalizeWatchDescription = (input: unknown): string | undefined => {
  const memo = (input as WatchNextResponse | undefined)?.contents_memo
  const secondary = memo?.get('VideoSecondaryInfo')?.[0] as { description?: Text } | undefined
  return presentText(secondary?.description)
}

export const normalizeWatchMeta = (input: unknown, id: string): SourceWatchMeta | undefined => {
  const memo = (input as WatchNextResponse | undefined)?.contents_memo
  if (!memo) return undefined
  const first = (type: string) => memo.get(type)?.[0]
  const primary = first('VideoPrimaryInfo') as {
    title?: Text
    super_title_link?: Text
    badges?: { text?: string, style?: string, label?: string }[]
    view_count?: {
      view_count?: Text
      short_view_count?: Text
      extra_short_view_count?: Text
      is_live?: boolean
      original_view_count?: number
    }
    published?: Text
    relative_date?: Text
  } | undefined
  const secondary = first('VideoSecondaryInfo') as {
    owner?: { subscriber_count?: Text, author?: Author }
    description?: Text
    metadata?: { rows?: MetadataRowNode[] }
  } | undefined
  const infoPanel = first('InfoPanelContent') as { paragraphs?: Text[], inline_source?: Text } | undefined
  const likeView = first('SegmentedLikeDislikeButtonView') as {
    like_count?: number
    short_like_count?: string
  } | undefined
  const likeLegacy = first('SegmentedLikeDislikeButton') as {
    like_button?: { like_count?: number, short_like_count?: string, is_toggled?: boolean }
    dislike_button?: { is_toggled?: boolean }
  } | undefined
  const likeButtonView = first('LikeButtonView') as {
    like_status_entity?: { like_status?: string }
    like_status?: string
  } | undefined
  const subscribeButton = first('SubscribeButton') as {
    subscribed?: boolean
    notification_preference_button?: {
      current_state_id?: string | number
      states?: { state_id?: string | number, id?: string | number }[]
    }
  } | undefined
  const commentsHeader = first('CommentsEntryPointHeader') as {
    comment_count?: Text
  } | undefined
  // a short, and a signed-out video, carry the count only on the comments panel's header
  const commentsPanel = (input as { engagement_panels?: { panel_identifier?: string, header?: { contextual_info?: Text } }[] })
    .engagement_panels?.find((panel) => panel.panel_identifier === 'engagement-panel-comments-section')
  // the container, not memo.get('PlaylistPanelVideo'): the id, title, byline and current index exist nowhere else
  const watchNext = first('TwoColumnWatchNextResults') as {
    playlist?: unknown
    autoplay?: { sets?: { autoplay_video?: { payload?: { videoId?: string } } }[] }
  } | undefined
  const owner = secondary?.owner
  const author = owner?.author
  const collaboration = authorByline(author)
  const rawLikeCount = likeView?.like_count ?? likeLegacy?.like_button?.like_count
  const finiteLikeCount = typeof rawLikeCount === 'number' && Number.isFinite(rawLikeCount) && rawLikeCount >= 0
    ? rawLikeCount
    : undefined
  const exactLikeCount = finiteLikeCount !== undefined && finiteLikeCount <= 2_147_483_647
    ? Math.trunc(finiteLikeCount)
    : undefined
  const likeCount = likeView?.short_like_count
    ?? likeLegacy?.like_button?.short_like_count
    ?? (finiteLikeCount !== undefined ? String(finiteLikeCount) : undefined)
  const related = [
    ...(memo.get('CompactVideo') ?? []).map(normalizeFeedVideo),
    ...(memo.get('LockupView') ?? []).map((node) => normalizeLockupVideo(node)),
  ].filter((video) => video !== undefined)
  const relatedPlaylists = (memo.get('LockupView') ?? []).map((node) => normalizePlaylistLockup(node)).filter((list) => list !== undefined)
  const status = likeStatus(likeButtonView?.like_status_entity?.like_status ?? likeButtonView?.like_status)
    ?? (likeLegacy?.like_button?.is_toggled === true
      ? 'LIKE'
      : likeLegacy?.dislike_button?.is_toggled === true ? 'DISLIKE' : undefined)
  const bell = subscribeButton?.notification_preference_button
  const views = primary?.view_count
  // upstream now sends only the bare '1.8B' for a video, and youtube.com adds the word itself
  const extraShort = presentText(views?.extra_short_view_count)
  // a section that holds "Comments are turned off" is named comment-item-section, one that loads comments comments-section
  const commentSections = (memo.get('ItemSection') ?? []) as { target_id?: string }[]
  const commentsLoad = commentSections.some((section) => section.target_id === 'comments-section')
  const commentsOff = !commentsLoad && commentSections.some((section) => section.target_id === 'comment-item-section')
  const promo = primary ? undefined : first('BackgroundPromo') as { title?: Text } | undefined
  const resolvedChannel = collaboration.byline ? collaboration.channel : author?.id && author.name
    ? {
        id: author.id,
        name: author.name,
        avatar: thumbnail(author.thumbnails, AVATAR_WIDTH),
        handle: handleFromUrl(author.url),
        subscriberCountText: text(owner?.subscriber_count),
        ...authorBadges(author),
        isSubscribed: subscribeButton?.subscribed,
        notificationLevel: notificationLevel(
          bell?.current_state_id ?? bell?.states?.find((state) => state.id === bell.current_state_id)?.state_id,
        ),
      }
    : undefined
  const superTitleRuns = (primary?.super_title_link?.runs ?? []).filter((run) => !isHypeSuperTitleRun(run))
  // a place in a chart begins with a # too
  const isHashtag = (run: RunNode) => run.endpoint?.payload?.browseId === 'FEhashtag'
  const titleRuns = linkedRuns(primary?.title ? [primary.title] : [])
  const { hype } = extractWatchHype(input, id, resolvedChannel?.id ?? author?.id)
  const summary = normalizeVideoSummary(input)
  const howThisWasMade = normalizeHowThisWasMade(input)
  const music = normalizeMusicSection(input)
  const shelves = normalizeShelves(input, music !== undefined)
  return {
    id,
    unavailableText: presentText(promo?.title),
    offerText: primary?.badges?.find((badge) => badge.style === 'BADGE_STYLE_TYPE_YPC')?.label,
    title: text(primary?.title),
    titleRuns: titleRuns.some((run) => run.url) ? titleRuns : undefined,
    isLive: primary?.view_count?.is_live === true,
    isMembersOnly: hasBadgeStyle(primary?.badges, 'MEMBERS_ONLY') ? true : undefined,
    badges: badgeTexts(primary?.badges?.filter((badge) => !hasBadgeStyle([badge], 'MEMBERS_ONLY'))),
    commentsHidden: commentsLoad || commentsOff ? undefined : true,
    commentsOff: commentsOff || undefined,
    hasChatReplay: chatReplayToken(input) !== undefined,
    // a bar with nothing but a sentence ('Chat is disabled for this live stream.')
    isChatOff: conversationBar(input)?.type === 'ConversationBar' ? true : undefined,
    concurrentViewers: primary?.view_count?.original_view_count,
    viewCountText: presentText(views?.view_count) ?? presentText(views?.short_view_count),
    publishedDateText: presentText(primary?.published) ?? presentText(primary?.relative_date),
    shortViewCountText: views?.is_live
      ? undefined
      : presentText(views?.short_view_count) ?? (extraShort ? `${extraShort} ${extraShort === '1' ? 'view' : 'views'}` : undefined),
    relativeDateText: presentText(primary?.relative_date),
    hashtags: superTitleRuns.filter(isHashtag).flatMap((run) => run.text?.trim() || []),
    superTitle: linkedRuns([{ runs: superTitleRuns.filter((run) => !isHashtag(run)) }]).filter((run) => run.url),
    likeCount: exactLikeCount,
    likeCountText: likeCount,
    commentCountText: text(commentsHeader?.comment_count) ?? text(commentsPanel?.header?.contextual_info),
    publisherNote: infoPanel?.inline_source ? linkedRuns([...(infoPanel.paragraphs ?? []), infoPanel.inline_source], ' ') : undefined,
    description: presentText(secondary?.description),
    descriptionRuns: normalizeRuns(secondary?.description),
    likeStatus: status,
    channel: resolvedChannel,
    byline: collaboration.byline,
    collaborators: collaboration.collaborators,
    related,
    relatedPlaylists,
    relatedChips: [] as SourceFeedChip[],
    autoplayId: watchNext?.autoplay?.sets?.[0]?.autoplay_video?.payload?.videoId || undefined,
    playlist: normalizeWatchPlaylist(watchNext?.playlist),
    chapters: normalizeChapters(input),
    heatmap: normalizeHeatmap(input),
    transcriptPanel: normalizeTranscriptPanel(input),
    ...(summary ? { summary } : {}),
    ...(howThisWasMade ? { howThisWasMade } : {}),
    music,
    shelves,
    details: [...metadataRows(secondary?.metadata?.rows), ...normalizeDetails(input, shelves)],
    channelCard: normalizeChannelCard(input),
    cardTeasers: normalizeCardTeasers(input),
    ...(hype ? { hype } : {}),
  }
}

const isAccountItemNode = (item: unknown): item is AccountItemNode => {
  if (!item || typeof item !== 'object') return false
  const node = item as AccountItemNode
  if (node.type === 'AccountItem') return true
  if (node.type !== undefined) return false
  return 'account_name' in node || 'channel_handle' in node || 'is_selected' in node || 'has_channel' in node || 'endpoint' in node
}

const isAccountSectionNode = (item: unknown): item is AccountItemSectionNode =>
  Boolean(item && typeof item === 'object' && ((item as AccountItemSectionNode).type === 'AccountItemSection' || Array.isArray((item as AccountItemSectionNode).contents)))

const accountAuthUser = (row: AccountItemNode): string | undefined => {
  const signinUrl = row.endpoint?.payload?.supportedTokens?.find(
    (token) => typeof token.accountSigninToken?.signinUrl === 'string',
  )?.accountSigninToken?.signinUrl
  if (!signinUrl) return undefined
  try {
    const value = new URL(signinUrl, 'https://www.youtube.com').searchParams.get('authuser')
    if (!value || !/^\d+$/.test(value)) return undefined
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) && parsed > 0 ? String(parsed) : undefined
  } catch {
    return undefined
  }
}

/** The channels of the signed-in Google account(s), from WEB accounts_list `AccountItemSection` or flat `AccountItem` nodes. */
export const normalizeSession = (input: unknown): SourceSession => {
  const list = Array.isArray(input) ? input : []
  const entries: { row: AccountItemNode, email?: string, authUser?: string }[] = []

  if (list.some(isAccountSectionNode)) {
    for (const entry of list) {
      if (!isAccountSectionNode(entry) || !Array.isArray(entry.contents)) continue
      const email = presentText(entry.header?.title)
      const sectionRows = entry.contents.filter(isAccountItemNode)
      const parsedAuthUsers = sectionRows.map(accountAuthUser)
      const fallbackAuthUser = parsedAuthUsers.find((value) => value !== undefined)
      sectionRows.forEach((row, index) => {
        entries.push({
          row,
          ...(email ? { email } : {}),
          ...((parsedAuthUsers[index] ?? fallbackAuthUser) ? { authUser: parsedAuthUsers[index] ?? fallbackAuthUser } : {}),
        })
      })
    }
  } else {
    for (const item of list) {
      if (!isAccountItemNode(item)) continue
      const authUser = accountAuthUser(item)
      entries.push({ row: item, ...(authUser ? { authUser } : {}) })
    }
  }

  const active = entries.find((entry) => entry.row.is_selected === true) ?? entries[0]
  return {
    signedIn: true,
    name: presentText(active?.row.account_name),
    avatar: thumbnail(active?.row.account_photo, AVATAR_WIDTH),
    handle: presentText(active?.row.channel_handle),
    accounts: entries.map(({ row, email, authUser }) => ({
      ...(authUser ? { authUser } : {}),
      ...(email ? { email } : {}),
      brandPageId: row.endpoint?.payload?.supportedTokens?.find((token) => token.pageIdToken?.pageId)?.pageIdToken?.pageId,
      name: presentText(row.account_name),
      avatar: thumbnail(row.account_photo, AVATAR_WIDTH),
      handle: presentText(row.channel_handle),
      selected: row.is_selected === true ? true : undefined,
      hasChannel: row.has_channel === true ? true : undefined,
    })),
  }
}

export const normalizeCommentView = (input: unknown): SourceComment | undefined => {
  const comment = input as CommentViewNode | undefined
  if (!comment?.comment_id) return undefined
  const memberBadge = httpsUrl(comment.member_badge?.url)
  // YouTube leaves a few commenters without a name, 1 of 840 on 2026-12-26 (in aqz-KE-bpKQ), and their channel's address has one
  const name = presentText(comment.author?.name) ?? comment.author?.url?.match(/\/(?:user|c)\/([^/?#]+)/)?.[1]
  return {
    id: comment.comment_id,
    author: comment.author?.id && name
      ? {
          id: comment.author.id,
          name,
          avatar: thumbnail(comment.author.thumbnails, AVATAR_WIDTH),
          handle: handleFromUrl(comment.author.url) ?? (name.startsWith('@') ? name : undefined),
          ...authorBadges(comment.author),
        }
      : undefined,
    text: text(comment.content) ?? '',
    runs: normalizeRuns(comment.content),
    publishedText: comment.published_time,
    likeCountText: comment.like_count,
    replyCount: approximateCount(comment.reply_count),
    isPinned: comment.is_pinned === true ? true : undefined,
    pinnedText: comment.is_pinned === true ? presentText(comment.pinned_text) : undefined,
    isHearted: comment.is_hearted === true ? true : undefined,
    heartAvatar: comment.is_hearted === true && comment.creator_thumbnail_url ? httpsUrl(comment.creator_thumbnail_url) : undefined,
    heartTooltip: comment.is_hearted === true && comment.heart_active_tooltip ? comment.heart_active_tooltip : undefined,
    isLiked: comment.is_liked === true ? true : undefined,
    isDisliked: comment.is_disliked === true ? true : undefined,
    isCreator: comment.author_is_channel_owner === true ? true : undefined,
    memberBadge: memberBadge ? { url: memberBadge, label: comment.member_badge?.a11y } : undefined,
  }
}

export const normalizeCommentThread = (input: unknown): SourceComment | undefined =>
  normalizeCommentView((input as CommentThread | undefined)?.comment)

type LiveChatItemNode = {
  type?: string
  id?: string
  message?: Text
  header_subtext?: Text
  author?: Author & {
    badges?: { icon_type?: string, tooltip?: string, custom_thumbnail?: Thumbnail[] }[]
    is_moderator?: boolean
  }
  timestamp_text?: string
  purchase_amount?: string
  header_background_color?: number
  body_background_color?: number
}

// upstream sends colours as signed 32-bit ARGB integers; the alpha byte is dropped rather than converted
export const argbColor = (value: number | undefined) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return `#${(value >>> 0 & 0xffffff).toString(16).padStart(6, '0')}`
}

// an emoji run's text is a `:shortcut:` that renders as literal punctuation, so the image is the content
const normalizeLiveChatRuns = (value: Text | undefined): SourceLiveChatRun[] => {
  const runs = (value as { runs?: (RunNode & { emoji?: { image?: Thumbnail[], shortcuts?: string[], is_custom?: boolean } })[] } | undefined)?.runs
  if (!runs?.length) return normalizeRuns(value)
  return runs.flatMap<SourceLiveChatRun>((run): SourceLiveChatRun[] => {
    const emoji = run.emoji
    if (emoji) {
      const url = safeEmojiUrl(emoji.image)
      if (!url) return run.text ? [{ text: run.text }] : []
      return [{ text: run.text ?? '', emojiUrl: url, emojiLabel: emoji.shortcuts?.[0] ?? run.text ?? '' }]
    }
    return run.text ? normalizeRuns({ runs: [run] } as Text) : []
  })
}

// chat emoji render at 24px, so 48 covers them at 2x
export const EMOJI_WIDTH = 48

const AUTHOR_OWNER_BADGES = new Set(['OWNER'])
const AUTHOR_MODERATOR_BADGES = new Set(['MODERATOR'])

export const normalizeLiveChatMessage = (input: unknown): SourceLiveChatMessage | undefined => {
  const item = input as LiveChatItemNode | undefined
  if (!item?.id) return undefined
  const badges = item.author?.badges ?? []
  const iconTypes = badges.flatMap((badge) => (badge.icon_type ? [badge.icon_type] : []))
  // a member badge is the channel's own emoji, so there is no icon_type to match on
  const isMember = badges.some((badge) => (badge.custom_thumbnail?.length ?? 0) > 0)
  const body = item.message ?? item.header_subtext
  return {
    id: item.id,
    author: item.author?.id && item.author.name
      ? {
          id: item.author.id,
          name: item.author.name,
          avatar: thumbnail(item.author.thumbnails, AVATAR_WIDTH),
          handle: handleFromUrl(item.author.url),
          isVerified: item.author.is_verified === true ? true : undefined,
        }
      : undefined,
    text: text(body) ?? '',
    runs: normalizeLiveChatRuns(body),
    timestampText: item.timestamp_text,
    isOwner: iconTypes.some((icon) => AUTHOR_OWNER_BADGES.has(icon)) ? true : undefined,
    isModerator: item.author?.is_moderator === true || iconTypes.some((icon) => AUTHOR_MODERATOR_BADGES.has(icon))
      ? true
      : undefined,
    isMember: isMember ? true : undefined,
    purchaseAmountText: item.purchase_amount,
    headerBackgroundColor: argbColor(item.header_background_color),
    bodyBackgroundColor: argbColor(item.body_background_color),
  }
}

type LiveChatBannerNode = {
  action_id?: string
  target_id?: string
  banner_type?: string
  header?: { text?: Text }
  contents?: Record<string, unknown>
}

type LiveChatEmojiNode = {
  emoji_id?: string
  shortcuts?: string[]
  image?: Thumbnail[]
  is_custom_emoji?: boolean
  is_locked?: boolean
}

/** Normalizes a pinned live chat banner into a header label and pinned message. */
export const normalizeLiveChatPinned = (input: unknown): SourceLiveChatPinnedMessage | undefined => {
  const banner = input as LiveChatBannerNode | undefined
  if (!banner?.contents) return undefined
  if (banner.banner_type && banner.banner_type !== 'LIVE_CHAT_BANNER_TYPE_PINNED_MESSAGE') return undefined
  const fallbackId = banner.action_id ?? banner.target_id
  const rawMessage = (banner.contents as { id?: string }).id || !fallbackId
    ? banner.contents
    : { ...banner.contents, id: fallbackId }
  const message = normalizeLiveChatMessage(rawMessage)
  if (!message) return undefined
  if (!message.author && !message.text.trim() && message.runs.length === 0) return undefined
  const id = fallbackId ?? message.id
  const header = text(banner.header?.text)
  return header ? { id, header, message } : { id, message }
}

/** Extracts YouTube search spelling corrections (`ShowingResultsFor` / `DidYouMean`) from search result nodes. */
export const normalizeSearchCorrection = (nodes: readonly unknown[]): SourceSearchCorrection | undefined => {
  for (const raw of nodes) {
    if (!raw || typeof raw !== 'object') continue
    const node = raw as {
      type?: string
      showing_results_for?: Text
      corrected_query?: Text
      search_instead_for?: Text
      original_query?: Text
      text?: string | Text
    }
    if (node.type === 'ShowingResultsFor') {
      const correctedQuery = presentText(node.corrected_query)
      if (!correctedQuery) continue
      return {
        kind: 'SHOWING_RESULTS_FOR',
        label: presentText(node.showing_results_for) ?? 'Showing results for',
        correctedQuery,
        originalLabel: presentText(node.search_instead_for),
        originalQuery: presentText(node.original_query),
      }
    }
    if (node.type === 'DidYouMean') {
      const correctedQuery = presentText(node.corrected_query)
      if (!correctedQuery) continue
      return {
        kind: 'DID_YOU_MEAN',
        label: presentText(node.text) ?? 'Did you mean:',
        correctedQuery,
      }
    }
  }
  return undefined
}

/** Extracts YouTube's explicit empty-search promo (`BackgroundPromo`) when no search results matched. */
export const normalizeSearchEmptyNotice = (
  nodes: readonly unknown[],
  contentsMemo?: Map<string, unknown[]>,
): SourceSearchNotice | undefined => {
  const candidates = [
    ...nodes,
    ...(contentsMemo?.get('BackgroundPromo') ?? []),
  ]
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'object') continue
    const node = raw as {
      type?: string
      title?: Text
      body_text?: Text
      icon_type?: string
    }
    if (node.type !== 'BackgroundPromo') continue
    const title = presentText(node.title)
    if (!title) continue
    return {
      title,
      body: presentText(node.body_text),
    }
  }
  return undefined
}

/** Extracts channel custom emojis from a live chat continuation response. */
export const normalizeLiveChatEmojis = (input: unknown): SourceLiveChatEmoji[] => {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const emojis: SourceLiveChatEmoji[] = []
  for (const entry of input as LiveChatEmojiNode[]) {
    if (entry.is_custom_emoji === false) continue
    const shortcut = entry.shortcuts?.find((item) => Boolean(item?.trim()))
    const url = safeEmojiUrl(entry.image)
    if (!shortcut || !url || seen.has(shortcut)) continue
    seen.add(shortcut)
    const id = entry.emoji_id ?? shortcut
    emojis.push({
      id,
      shortcut,
      url,
      ...classifyCustomEmoji(id, undefined, entry.is_locked === true),
    })
  }
  return emojis
}

export { normalizeAccountSettings, type AccountSettingAction } from './account-settings'
