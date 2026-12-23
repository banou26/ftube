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
  const tracks = [
    defaultTrack(captionTracks, browser[0]),
    ...browser.map(language => preferredTrack(captionTracks, language)),
    own ? preferredTrack(captionTracks, own) : undefined,
  ].flatMap(track => track ? [{ trackId: track.id }] : [])
  const picks: CaptionPick[] = [preferredCaption(captionTracks, translationLanguages, chosen) ?? [], tracks].flat()
  return picks.filter((pick, index) => index === picks.findIndex(one => one.trackId === pick.trackId && one.translateTo === pick.translateTo))
}

const keepCaptions = async (id: string, api: FrameApi, session: PlaybackSession): Promise<CaptionTrack[]> => {
  const { captionTracks, translationLanguages } = session
  const kept: CaptionTrack[] = []
  for (const pick of captionsToKeep(session, getSettings().captionsLanguage, navigator.languages)) {
    const track = captionTracks.find(one => one.id === pick.trackId)!
    try {
      await writeText(id, `captions-${kept.length}`, await api.captionCues(session.id, pick.trackId, pick.translateTo))
    } catch {
      continue
    }
    kept.push({
      ...track,
      ...(pick.translateTo ? { id: `${track.id}>>${pick.translateTo}`, languageCode: pick.translateTo } : {}),
      label: captionLabel(captionTracks, translationLanguages, pick) ?? track.label,
      translatable: false,
    })
  }
  return kept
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
        const audio = pickAudioFormat(indexed(session.audioFormats), { trackId })
        if (!audio || (height && !video)) throw new Error('This video cannot be kept')

        const rest = Promise.all([
          keepCaptions(id, api, session).finally(() => void api.closePlayback(session.id).catch(() => {})),
          api.watch(id).then(meta => meta && pageToKeep(meta)).catch(() => undefined),
          picture(`https://i.ytimg.com/vi_webp/${id}/maxresdefault.webp`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`).catch(() => undefined),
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
        await finishKept({
          entry: { id, title, channelName, quality: video && (video.qualityLabel ?? `${height}p`), bytes, keptAt: Date.now() },
          durationMs: session.durationMs,
          video,
          audio,
          captions,
          watch,
          thumbnail,
        })
        return { sizeBytes: bytes }
      } catch (error) {
        await Promise.allSettled([files.video?.abort(), files.audio?.abort()])
        await removeKept(id)
        throw (error as Error | undefined)?.name === 'QuotaExceededError' ? new Error('Not enough room on this device') : error
      }
    })
    if (!done) throw new Error('Another tab is keeping this video')
    return done
  })
}
