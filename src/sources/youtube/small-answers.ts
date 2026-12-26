import type { SourceChannel } from '../types'

// YouTube's API cuts an answer down to the `$fields` it is asked for

const LIST = 'contents/twoColumnWatchNextResults/playlist/playlist/playlistId'
const BADGE = 'contentImage/thumbnailViewModel/overlays/thumbnailBottomOverlayViewModel/badges/thumbnailBadgeViewModel(text,badgeStyle)'
const AVATAR = 'image/decoratedAvatarViewModel(avatar/avatarViewModel/image/sources(url,width),rendererContext/commandContext/onTap/innertubeCommand/browseEndpoint/browseId)'
const ROW = `contentId,contentType,${BADGE},metadata/lockupMetadataViewModel(title/content,${AVATAR},metadata/contentMetadataViewModel/metadataRows/metadataParts/text/content)`
const IN_LIST = 'contents/twoColumnBrowseResultsRenderer/tabs/tabRenderer/content/sectionListRenderer/contents/itemSectionRenderer/contents'
const ROWS = `${IN_LIST}/lockupViewModel`

/** Has YouTube make a list of the videos that `encodeVideoListParams` names, and answers its id alone. */
export const MAKE_VIDEO_LIST = `/next?$fields=${LIST}` as const

/** The rows of such a list, cut down to what is read of them: half a KB for each (2026-12-26). */
export const VIDEO_LIST_ROWS = `/browse?$fields=${ROWS}(${ROW})` as const

/** The 100 newest of a list of a channel's uploads, 6 KB packed. Of one that does not exist YouTube says so in an alert (2026-12-26). */
export const UPLOADS_LIST = `/browse?$fields=alerts/alertRenderer(type,text),${ROWS}(${ROW})` as const

/** The ids of a channel's Shorts alone, whose own list is a grid that says neither how old nor how long they are (2026-12-26). */
export const SHORTS_LIST = `/browse?$fields=${IN_LIST}/richGridRenderer/contents/richItemRenderer/content/shortsLockupViewModel/onTap/innertubeCommand/reelWatchEndpoint/videoId` as const

/** A channel's name and picture, in 200 bytes and a third of a second (2026-12-26). */
export const CHANNEL_PICTURE = '/browse?$fields=metadata/channelMetadataRenderer(title,avatar/thumbnails/url)' as const

type MadeList = { contents?: { twoColumnWatchNextResults?: { playlist?: { playlist?: { playlistId?: string } } } } }

export const madeListId = (answer: unknown) => (answer as MadeList).contents?.twoColumnWatchNextResults?.playlist?.playlist?.playlistId

export const shortsOf = (answer: unknown) => new Set(JSON.stringify(answer).match(/(?<="videoId":")[^"]+/g))

type ChannelAnswer = { metadata?: { channelMetadataRenderer?: { title?: string, avatar?: { thumbnails?: { url?: string }[] } } } }

export const channelPicture = (id: string, answer: unknown): SourceChannel | undefined => {
  const { title, avatar } = (answer as ChannelAnswer).metadata?.channelMetadataRenderer ?? {}
  return title ? { id, name: title, avatar: avatar?.thumbnails?.[0]?.url } : undefined
}
