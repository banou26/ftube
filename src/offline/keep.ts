import type { CaptionPick, CaptionTrack } from '../frame/captions'
import type { FrameApi, PlaybackSession } from '../frame/protocol'
import type { DownloadTarget } from '../downloads/store'
import type { SourceWatchMeta } from '../sources/types'

import { MediaSource, storage } from '@banou/ponyfill'

import { trackDownload } from '../downloads/store'
import { startEngine } from '../engine/client'
import { captionLabel, defaultTrack, detectVideoLanguage, preferredCaption, preferredTrack } from '../frame/captions'
import { audioTracksOf, pickAudioFormat, pickInitialVideoFormat } from '../frame/formats'
import { getSettings } from '../settings'
import { createFile, finishKept, removeKept, tidyKept, whileKeeping, writeText } from './files'

/** The captions somebody would turn on here: in the language they chose, in the browser's, and in the video's own. */
export const captionsToKeep = ({ captionTracks, translationLanguages, audioFormats }: PlaybackSession, chosen: string | undefined, browser: readonly string[]): CaptionPick[] => {
  const own = detectVideoLanguage(audioTracksOf(audioFormats), captionTracks)
  const picks: CaptionPick[] = [
    // the player reads the language spoken off it
    captionTracks.find(track => track.auto),
    chosen ? preferredCaption(captionTracks, translationLanguages, chosen) : defaultTrack(captionTracks, browser[0]),
    ...[...browser, own].map(language => language ? preferredTrack(captionTracks, language) : undefined),
  ].flatMap(pick => !pick ? [] : 'id' in pick ? { trackId: pick.id } : pick)
  return picks.filter((pick, index) => index === picks.findIndex(one => one.trackId === pick.trackId && one.translateTo === pick.translateTo))
}

const readCaptions = async (api: FrameApi, session: PlaybackSession) => {
  const { captionTracks, translationLanguages } = session
  const read: { track: CaptionTrack, cues: string }[] = []
  for (const pick of captionsToKeep(session, getSettings().captionsLanguage, navigator.languages)) {
    const track = captionTracks.find(one => one.id === pick.trackId)!
    const cues = await api.captionCues(session.id, pick.trackId, pick.translateTo).catch(() => undefined)
    if (cues === undefined) continue
    read.push({
      cues,
      track: {
        ...track,
        ...(pick.translateTo ? { id: `${track.id}>>${pick.translateTo}`, languageCode: pick.translateTo } : {}),
        label: captionLabel(captionTracks, translationLanguages, pick) ?? track.label,
        translatable: false,
      },
    })
  }
  return read
}

/** The first of `urls` that answers, as a data URL. */
const picture = async (...urls: (string | undefined)[]) => {
  for (const url of urls) {
    const answer = url ? await fetch(url).catch(() => undefined) : undefined
    if (!answer?.ok) continue
    const blob = await answer.blob()
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
  }
}

// what a video's page shows without a connection: nothing that leads elsewhere, or that belongs to an account
const PAGE = [
  'id', 'title', 'description', 'descriptionRuns', 'hashtags', 'chapters', 'heatmap', 'summary', 'howThisWasMade', 'music',
  'viewCountText', 'shortViewCountText', 'publishedDateText', 'relativeDateText', 'likeCount', 'likeCountText',
] as const
const CHANNEL = ['id', 'name', 'handle', 'subscriberCountText', 'isVerified', 'isVerifiedArtist'] as const

const pick = <Source extends object, Key extends keyof Source>(source: Source, keys: readonly Key[]) =>
  Object.fromEntries(keys.map(key => [key, source[key]])) as Pick<Source, Key>

const pageToKeep = async (meta: SourceWatchMeta): Promise<SourceWatchMeta> => ({
  ...pick(meta, PAGE),
  channel: meta.channel && { ...pick(meta.channel, CHANNEL), avatar: await picture(meta.channel.avatar) },
  related: [],
  relatedChips: [],
  cardTeasers: [],
  commentsHidden: true,
})

// how a browser refuses to write: a device that is full, and a private window of Firefox and of Safari
const REFUSALS: Record<string, string> = {
  QuotaExceededError: 'Not enough room on this device',
  SecurityError: 'Videos cannot be kept in this window',
  UnknownError: 'Videos cannot be kept in this window',
}

/** Keeps a video on this device, or its sound alone without a `height`, and lists it as a download meanwhile. */
export const keepVideo = ({ target, height, trackId, qualityLabel }: {
  target: DownloadTarget
  /** The highest quality to keep the picture in. */
  height?: number
  trackId?: string
  qualityLabel: string
}, engine: () => Promise<FrameApi> = startEngine) => {
  const { videoId: id, title } = target
  const channelName = target.channelName ?? undefined
  void storage.persist().catch(() => {})

  return trackDownload({
    videoId: id,
    title,
    channelName,
    thumbnail: target.thumbnail ?? undefined,
    mode: height ? 'video' : 'audio',
    container: 'mp4',
    qualityLabel,
    filename: '',
    kept: true,
  }, async ({ stopIfCancelled, pull }) => {
    // what a closed tab left behind takes room this one may need
    await tidyKept().catch(() => {})
    const done = await whileKeeping(id, async () => {
      const files: Partial<Record<'video' | 'audio', FileSystemWritableFileStream>> = {}
      try {
        const api = await engine()
        const session = await api.openPlayback(id, height, undefined, false, { prewarm: false, speculative: true })
        // the player finds its way in a file by the index in it
        const indexed = <Format extends PlaybackSession['audioFormats'][number]>(formats: Format[]) =>
          formats.filter(({ mimeType, initRange, indexRange }) => initRange && indexRange && MediaSource.isTypeSupported(mimeType))
        const video = height ? pickInitialVideoFormat(indexed(session.videoFormats), { maxHeight: height }) : undefined
        const audio = pickAudioFormat(indexed(session.audioFormats), { trackId, drc: getSettings().stableVolume })
        if (!audio || (height && !video)) throw new Error('This video cannot be kept')

        const rest = Promise.all([
          readCaptions(api, session).finally(() => void api.closePlayback(session.id).catch(() => {})),
          api.watch(id).then(meta => meta && pageToKeep(meta)).catch(() => undefined),
          picture(...['maxresdefault', 'hqdefault'].map(size => `https://i.ytimg.com/vi/${id}/${size}.jpg`)).catch(() => undefined),
        ])
        void rest.catch(() => {})

        if (video) files.video = await createFile(id, 'video')
        files.audio = await createFile(id, 'audio')
        let bytes = 0
        await pull(api, {
          videoId: id,
          mode: video ? 'video' : 'audio',
          videoKey: video?.key,
          audioKey: audio.key,
          toDisk: true,
        }, (track, chunk) => {
          bytes += chunk.byteLength
          return files[track]!.write(chunk)
        })
        await Promise.all([files.video?.close(), files.audio.close()])

        const [captions, watch, thumbnail] = await rest
        stopIfCancelled()
        for (const [index, { cues }] of captions.entries()) await writeText(id, `captions-${index}`, cues)
        await finishKept({
          entry: { id, title, channelName, quality: video && (video.qualityLabel ?? `${height}p`), bytes, keptAt: Date.now() },
          durationMs: session.durationMs,
          video,
          audio,
          captions: captions.map(({ track }) => track),
          watch,
          thumbnail,
        })
        return { sizeBytes: bytes }
      } catch (error) {
        await Promise.allSettled([files.video?.abort(), files.audio?.abort()])
        await removeKept(id)
        throw new Error(REFUSALS[(error as Error | undefined)?.name ?? ''] ?? (error as Error).message, { cause: error })
      }
    })
    if (!done) throw new Error('Still busy with this video, try again in a moment')
    return done
  })
}
