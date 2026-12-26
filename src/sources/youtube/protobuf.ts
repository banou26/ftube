import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'

const varint = (bytes: Uint8Array, start: number) => {
  let value = 0
  let at = start
  for (let shift = 0; ; shift += 7) {
    const byte = bytes[at++] ?? 0
    value += (byte & 0x7f) * 2 ** shift
    if (byte < 0x80) return { value, at }
  }
}

/** The field a path of field numbers leads to in a protobuf message: a varint's value, or a length-delimited field's bytes. */
export const protoField = (message: Uint8Array, [field, ...rest]: number[]): Uint8Array | number | undefined => {
  let found: Uint8Array | number | undefined
  let at = 0
  while (at < message.length) {
    const key = varint(message, at)
    const wire = key.value % 8
    let value: Uint8Array | number
    if (wire === 0) {
      const read = varint(message, key.at)
      value = read.value
      at = read.at
    } else if (wire === 2) {
      const length = varint(message, key.at)
      value = message.subarray(length.at, length.at + length.value)
      at = length.at + length.value
    } else if (wire === 1 || wire === 5) {
      at = key.at + (wire === 1 ? 8 : 4)
      continue
    } else {
      return undefined
    }
    if (Math.floor(key.value / 8) === field) found = value
  }
  if (rest.length === 0) return found
  return found instanceof Uint8Array ? protoField(found, rest) : undefined
}

/**
 * The bytes of an upstream token: base64 or base64url, percent-encoded or not. Throws on text that is neither.
 * A space reads as `+`, which is what a query string makes of a bare one.
 */
export const base64Bytes = (text: string) =>
  Uint8Array.from(
    atob(decodeURIComponent(text).replaceAll(' ', '+').replaceAll('-', '+').replaceAll('_', '/')),
    (char) => char.charCodeAt(0),
  )

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** What upstream reads as params: it answers a plain base64 `+` or `/` with HTTP 400, measured 2026-12-25 on #кошки. */
const bytesToBase64Url = (bytes: Uint8Array) => bytesToBase64(bytes).replaceAll('+', '-').replaceAll('/', '_')

/** Encodes the `/next` params that ask for a list of these videos, as a youtube.com `/watch_videos?video_ids=` link does. */
export const encodeVideoListParams = (ids: readonly string[]) => {
  const writer = new BinaryWriter()
  for (const id of ids) writer.tag(5, WireType.LengthDelimited).string(id)
  return bytesToBase64Url(writer.finish())
}

/** Encodes `FEhashtag` browse params (field 93 wrapping `{ 1: tag, 2: 0, 3: 1 | 3 }`). */
export const encodeHashtagParams = (tag: string, tab: 'ALL' | 'SHORTS' = 'ALL') => {
  const bytes = new BinaryWriter()
    .tag(93, WireType.LengthDelimited)
    .fork()
    .tag(1, WireType.LengthDelimited)
    .string(tag)
    .tag(2, WireType.Varint)
    .int32(0)
    .tag(3, WireType.Varint)
    .int32(tab === 'SHORTS' ? 3 : 1)
    .join()
    .finish()
  return encodeURIComponent(bytesToBase64Url(bytes))
}

/** Encodes fallback InnerTube `send_message` params when `actionPanel` did not supply them. */
export const encodeLiveMessageParams = (videoId: string, channelId = '') => {
  const bytes = new BinaryWriter()
    .tag(1, WireType.LengthDelimited)
    .fork()
    .tag(5, WireType.LengthDelimited)
    .fork()
    .tag(1, WireType.LengthDelimited)
    .string(channelId)
    .tag(2, WireType.LengthDelimited)
    .string(videoId)
    .join()
    .join()
    .tag(2, WireType.Varint)
    .int32(1)
    .tag(3, WireType.Varint)
    .int32(4)
    .finish()
  return btoa(encodeURIComponent(bytesToBase64(bytes)))
}

/** Encodes `PAhype_info_panel` params (field 234 wrapping `{ 1: videoId, 2: channelId, 3: 1 }`). */
export const encodeHypeInfoParams = (videoId: string, channelId: string) => {
  const bytes = new BinaryWriter()
    .tag(234, WireType.LengthDelimited)
    .fork()
    .tag(1, WireType.LengthDelimited)
    .string(videoId)
    .tag(2, WireType.LengthDelimited)
    .string(channelId)
    .tag(3, WireType.Varint)
    .int32(1)
    .join()
    .finish()
  return encodeURIComponent(bytesToBase64(bytes))
}

/** Encodes `comment/perform_comment_action` type 22 translation params. */
export const encodeCommentTranslateAction = (text: string, targetLanguage: string) => {
  const bytes = new BinaryWriter()
    .tag(1, WireType.Varint)
    .int32(22)
    .tag(3, WireType.LengthDelimited)
    .string(' ')
    .tag(5, WireType.LengthDelimited)
    .string(' ')
    .tag(2, WireType.Varint)
    .int32(2)
    .tag(23, WireType.LengthDelimited)
    .string(' ')
    .tag(31, WireType.LengthDelimited)
    .fork()
    .tag(3, WireType.LengthDelimited)
    .fork()
    .tag(1, WireType.LengthDelimited)
    .fork()
    .tag(1, WireType.LengthDelimited)
    .string(text)
    .join()
    .join()
    .tag(2, WireType.LengthDelimited)
    .string(' ')
    .tag(4, WireType.LengthDelimited)
    .string(targetLanguage)
    .join()
    .finish()
  return encodeURIComponent(bytesToBase64Url(bytes))
}

const EXACT_SORT_CODE: Record<string, number> = { POPULARITY: 3 }
const EXACT_UPLOAD_DATE_CODE: Record<string, number> = { TODAY: 2, WEEK: 3, MONTH: 4, YEAR: 5 }
const EXACT_TYPE_CODE: Record<string, number> = { VIDEO: 1, SHORTS: 9, CHANNEL: 2, PLAYLIST: 3, MOVIE: 4 }
// under four minutes is gone from youtube.com's own choices, and still works (measured 2026-12-26)
const EXACT_DURATION_CODE: Record<string, number> = { UNDER_THREE_MINS: 4, UNDER_FOUR_MINS: 1, THREE_TO_TWENTY_MINS: 5, OVER_TWENTY_MINS: 2 }
const EXACT_FEATURE_CODE: Record<string, number> = {
  LIVE: 8,
  FOUR_K: 14,
  HD: 4,
  SUBTITLES: 5,
  CREATIVE_COMMONS: 6,
  THREE_SIXTY: 15,
  VR180: 26,
  THREE_D: 7,
  HDR: 25,
  LOCATION: 23,
  PURCHASED: 9,
}

/**
 * Encodes the filters of a search as youtube.com's `sp=`. A verbatim one is `QgIIAQ==`, one that shows the results held back `8AEB`,
 * and `unwatched` what its Unwatched chip applies (measured 2026-12-26: its answer calls that chip chosen, beside every other filter).
 */
export const encodeSearchParams = (filters: {
  uploadDate?: string
  type?: string
  duration?: string
  sortBy?: string
  features?: readonly string[]
  unwatched?: boolean
  exact?: boolean
  anyway?: boolean
} = {}): string => {
  const writer = new BinaryWriter()
  const sortCode = filters.sortBy ? EXACT_SORT_CODE[filters.sortBy] : undefined
  if (sortCode !== undefined) writer.tag(1, WireType.Varint).int32(sortCode)

  const uploadCode = filters.uploadDate ? EXACT_UPLOAD_DATE_CODE[filters.uploadDate] : undefined
  const typeCode = filters.type ? EXACT_TYPE_CODE[filters.type] : undefined
  const durationCode = filters.duration ? EXACT_DURATION_CODE[filters.duration] : undefined
  const featureCodes = (filters.features ?? [])
    .map(feature => EXACT_FEATURE_CODE[feature])
    .filter((code): code is number => code !== undefined)

  if (uploadCode !== undefined || typeCode !== undefined || durationCode !== undefined || featureCodes.length > 0 || filters.unwatched) {
    writer.tag(2, WireType.LengthDelimited).fork()
    if (uploadCode !== undefined) writer.tag(1, WireType.Varint).int32(uploadCode)
    if (typeCode !== undefined) writer.tag(2, WireType.Varint).int32(typeCode)
    if (durationCode !== undefined) writer.tag(3, WireType.Varint).int32(durationCode)
    for (const code of featureCodes) writer.tag(code, WireType.Varint).int32(1)
    if (filters.unwatched) {
      writer.tag(18, WireType.LengthDelimited).fork().tag(7, WireType.LengthDelimited).fork().tag(3, WireType.LengthDelimited).fork()
      writer.tag(3, WireType.Varint).int32(1).join().join().join()
    }
    writer.join()
  }

  // Field 8 = { field 1 = 1 } signals YouTube to search verbatim without autocorrecting.
  if (filters.exact) writer.tag(8, WireType.LengthDelimited).fork().tag(1, WireType.Varint).int32(1).join()
  if (filters.anyway) writer.tag(30, WireType.Varint).int32(1)
  return bytesToBase64Url(writer.finish())
}
