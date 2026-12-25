import type { SourceChannel } from '../types'

// YouTube's API cuts an answer down to the `$fields` it is asked for

const LIST = 'contents/twoColumnWatchNextResults/playlist/playlist/playlistId'
const BADGE = 'contentImage/thumbnailViewModel/overlays/thumbnailBottomOverlayViewModel/badges/thumbnailBadgeViewModel(text,badgeStyle)'
const AVATAR = 'image/decoratedAvatarViewModel(avatar/avatarViewModel/image/sources(url,width),rendererContext/commandContext/onTap/innertubeCommand/browseEndpoint/browseId)'
const ROW = `contentId,contentType,${BADGE},metadata/lockupMetadataViewModel(title/content,${AVATAR},metadata/contentMetadataViewModel/metadataRows/metadataParts/text/content)`
const ROWS = 'contents/twoColumnBrowseResultsRenderer/tabs/tabRenderer/content/sectionListRenderer/contents/itemSectionRenderer/contents/lockupViewModel'

/** Has YouTube make a list of the videos that `encodeVideoListParams` names, and answers its id alone. */
export const MAKE_VIDEO_LIST = `/next?$fields=${LIST}` as const

/** The rows of such a list, cut down to what is read of them: half a KB for each (2026-12-26). */
export const VIDEO_LIST_ROWS = `/browse?$fields=${ROWS}(${ROW})` as const

/** A channel's name and picture, in 200 bytes and a third of a second (2026-12-26). */
export const CHANNEL_PICTURE = '/browse?$fields=metadata/channelMetadataRenderer(title,avatar/thumbnails/url)' as const

type MadeList = { contents?: { twoColumnWatchNextResults?: { playlist?: { playlist?: { playlistId?: string } } } } }

export const madeListId = (answer: unknown) => (answer as MadeList).contents?.twoColumnWatchNextResults?.playlist?.playlist?.playlistId

type ChannelAnswer = { metadata?: { channelMetadataRenderer?: { title?: string, avatar?: { thumbnails?: { url?: string }[] } } } }

export const channelPicture = (id: string, answer: unknown): SourceChannel | undefined => {
  const { title, avatar } = (answer as ChannelAnswer).metadata?.channelMetadataRenderer ?? {}
  return title ? { id, name: title, avatar: avatar?.thumbnails?.[0]?.url } : undefined
}
