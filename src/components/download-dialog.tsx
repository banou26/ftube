import type { TargetedEvent } from 'preact'
import type { AudioTrack, DownloadFormatOption, DownloadFormatsResult, Storyboard } from '../frame/protocol'

import { css } from '@emotion/react'
import { Check, Download, HardDriveDownload, Pause, Play, RefreshCw, Scissors } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { LARGE_DOWNLOAD_WARNING_BYTES, MAX_DOWNLOAD_BYTES } from '../downloads/bytes'
import {
  audioOptions,
  isCompatibleVideoFormat,
  pickCompatibleVideoFormatKey,
  pickDefaultAudioFormat,
  pickDefaultVideoFormat,
  readDownloadFormatPreference,
  writeDownloadFormatPreference,
} from '../downloads/format-selection'
import { closeDownloadDialog, formatBytes, pickDefaultAudioForVideo, startVideoDownload, useDownloadDialogTarget } from '../downloads/store'
import { estimateTrimmedBytes, formatClipLabel, formatTimestamp, isFullRange } from '../downloads/trim'
import { startEngine } from '../engine/client'
import { audioTracksOf, pickAudioFormat } from '../frame/formats'
import { playbackRefusal } from '../frame/protocol'
import { qualityTierHeight } from '../frame/quality-tier'
import { canKeep } from '../offline/files'
import { keepVideo } from '../offline/keep'
import { useKeptVideos } from '../offline/store'
import { getPlayerSession, usePlayerSession } from '../player/session'
import { getSettings } from '../settings'
import { ClipRangeEditor, clipEditorStyle, useWatchClipPreview } from './clip-range-editor'
import { Dialog } from './ui/dialog'

type DownloadMode = 'video' | 'audio'

const style = css`
  display: flex;
  flex-direction: column;
  gap: 0.9rem;

  .video-summary {
    display: flex;
    align-items: center;
    gap: 1rem;
  }

  .thumb {
    flex: none;
    width: 7.2rem;
    aspect-ratio: 16 / 9;
    border-radius: 0.6rem;
    object-fit: cover;
    background: var(--bg-elevated);
  }

  .meta {
    min-width: 0;
  }

  .video-title {
    font-size: 1.45rem;
    font-weight: 600;
    line-height: 1.9rem;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .video-channel {
    margin-top: 0.1rem;
    font-size: 1.2rem;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .tabs {
    display: flex;
    gap: 0.4rem;
    padding: 0.25rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
  }

  .tab {
    flex: 1;
    height: 3rem;
    border: none;
    border-radius: 0.6rem;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .tab:hover {
    color: var(--text-primary);
  }

  .tab[aria-selected='true'] {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  ${clipEditorStyle}

  .dl-options {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }

  .dl-select-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    font-size: 1.35rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .dl-select {
    width: auto;
    max-width: 74%;
    min-width: 0;
    height: 3.4rem;
    padding: 0 1rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    text-overflow: ellipsis;
  }

  .dl-select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .dl-summary {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.3rem;
    padding-top: 1rem;
    border-top: 1px solid var(--border);
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .dl-summary strong {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 1.4rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .dl-summary small {
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .size-warning {
    margin: 0;
    padding: 0.7rem 1rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 1.2rem;
    line-height: 1.65rem;
  }

  .state {
    padding: 1.8rem 0;
    text-align: center;
    font-size: 1.35rem;
    color: var(--text-secondary);
  }

  .retry {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    margin-top: 1rem;
    height: 3.4rem;
    padding: 0 1.4rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.7rem;
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
  }

  /* in reach however much of the window is left to scroll */
  .dl-actions {
    position: sticky;
    bottom: 0;
    z-index: 4;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    margin: -0.8rem 0;
    padding: 0.8rem 0;
    background: var(--bg-menu);
  }

  /* the window's own edge below it, where only the link at the end may show */
  .dl-actions::after {
    content: '';
    position: absolute;
    inset: 100% 0 auto;
    height: 2.4rem;
    background: inherit;
  }

  .start-btn {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.7rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--accent);
    color: var(--text-inverse);
    font: inherit;
    font-size: 1.35rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: filter 0.15s ease;
  }

  .start-btn:hover:not(:disabled) {
    filter: brightness(1.08);
  }

  .start-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .footer-link-row {
    position: relative;
    z-index: 4;
    display: flex;
    justify-content: center;
  }

  .manage-link {
    font-size: 1.25rem;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .manage-link:hover {
    color: var(--accent);
    text-decoration: underline;
  }
`

/** Video and audio downloads with clip trimming and live preview. */
export const DownloadDialog = (
  { videoId, title, thumbnail, channelName, onClose, loadFormats, startDownload = startVideoDownload }: {
    videoId: string
    title: string
    thumbnail?: string | null
    channelName?: string | null
    onClose: () => void
    loadFormats?: (videoId: string) => Promise<DownloadFormatsResult>
    startDownload?: typeof startVideoDownload
  },
) => {
  const player = usePlayerSession()
  const loadFormatsRef = useRef(loadFormats)
  loadFormatsRef.current = loadFormats
  const [mode, setMode] = useState<DownloadMode>('video')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)
  const [isLive, setIsLive] = useState(false)
  const [durationMs, setDurationMs] = useState(0)
  const [startMs, setStartMs] = useState(0)
  const [endMs, setEndMs] = useState(0)
  const [videoFormats, setVideoFormats] = useState<DownloadFormatOption[]>([])
  const [audioFormats, setAudioFormats] = useState<DownloadFormatOption[]>([])
  const [storyboards, setStoryboards] = useState<Storyboard[]>([])
  const [selectedVideoKey, setSelectedVideoKey] = useState<string | undefined>(undefined)
  const [selectedAudioKey, setSelectedAudioKey] = useState<string | undefined>(undefined)
  const [selectedTrackId, setSelectedTrackId] = useState<string | undefined>(undefined)
  const [reloadNonce, setReloadNonce] = useState(0)
  const tabsRef = useRef<HTMLDivElement>(null)
  const isKept = useKeptVideos().some(video => video.id === videoId)

  const hasWatchPlayer = player.videoId === videoId
  const {
    playerTimeMs,
    previewing,
    restoreWatchState,
    restoreWatchStateRef,
    scrubPreview,
    togglePreview,
  } = useWatchClipPreview({ videoId, hasWatchPlayer, startMs, endMs })

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const handleClose = useCallback(() => {
    restoreWatchStateRef.current()
    onCloseRef.current()
  }, [restoreWatchStateRef])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(undefined)
    void (async () => {
      try {
        const fetcher = loadFormatsRef.current
        const result = await (fetcher ? fetcher(videoId) : (await startEngine()).downloadFormats(videoId))
        if (!active) return
        setIsLive(result.isLive)
        setDurationMs(result.durationMs)
        setStartMs(0)
        setEndMs(result.durationMs)
        setVideoFormats(result.videoFormats)
        setAudioFormats(result.audioFormats)
        setStoryboards(result.storyboards ?? [])
        const defaultTrackId = pickAudioFormat(result.audioFormats, { language: getSettings().audioLanguage })?.audioTrackId
        setSelectedTrackId(defaultTrackId)
        const preference = readDownloadFormatPreference()
        const livePlayer = getPlayerSession()
        const playingHeight = livePlayer.videoId === videoId ? livePlayer.playingHeight : undefined
        setSelectedVideoKey(pickDefaultVideoFormat(result.videoFormats, { playingHeight, preference })?.key)
        const trackAudio = defaultTrackId
          ? result.audioFormats.filter((item) => item.audioTrackId === defaultTrackId)
          : result.audioFormats
        const choices = audioOptions(trackAudio.length > 0 ? trackAudio : result.audioFormats, result.durationMs)
        const firstAudio = pickDefaultAudioFormat(choices, preference)
          ?? pickDefaultAudioForVideo(result.audioFormats, defaultTrackId)
          ?? result.audioFormats[0]
        setSelectedAudioKey(firstAudio?.key)
        if (result.videoFormats.length === 0 && result.audioFormats.length > 0) setMode('audio')
      } catch (err) {
        if (!active) return
        const message = playbackRefusal(err)?.title ?? (err instanceof Error ? err.message.replace(/^youtube:\s*/i, '') : String(err))
        setError(message)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [videoId, reloadNonce])

  const tracks: AudioTrack[] = audioTracksOf(audioFormats)
  const mp4AudioForTrack = pickDefaultAudioForVideo(audioFormats, selectedTrackId)
  const activeVideo = videoFormats.find((item) => item.key === selectedVideoKey) ?? videoFormats[0]
  const files = useMemo(() => audioOptions(audioFormats, durationMs), [audioFormats, durationMs])
  const activeAudio = files.find(item => item.key === selectedAudioKey) ?? files[0]
  const compatibleVideoKey = pickCompatibleVideoFormatKey(videoFormats, hasWatchPlayer ? player.playingHeight : undefined)
  const effectiveStoryboards = storyboards.length > 0 ? storyboards : (hasWatchPlayer ? player.storyboards : undefined)

  const currentRange = durationMs > 0 && !isFullRange({ startMs, endMs }, durationMs)
    ? { startMs, endMs }
    : undefined
  const selectedSpanMs = currentRange ? Math.max(0, currentRange.endMs - currentRange.startMs) : durationMs

  const rawSelectedBytes = mode === 'video'
    ? (activeVideo?.estimatedBytes !== undefined && mp4AudioForTrack?.estimatedBytes !== undefined
        ? activeVideo.estimatedBytes + mp4AudioForTrack.estimatedBytes
        : activeVideo?.estimatedBytes)
    : activeAudio?.estimatedBytes
  const selectedEstimatedBytes = estimateTrimmedBytes(rawSelectedBytes, durationMs, currentRange)
  const exceedsMaxBytes = Boolean(selectedEstimatedBytes && selectedEstimatedBytes > MAX_DOWNLOAD_BYTES)

  const hasFormats = mode === 'video' ? Boolean(activeVideo && mp4AudioForTrack) : Boolean(activeAudio)
  const canStart = !loading && !error && !isLive && !exceedsMaxBytes && hasFormats
  const canCrop = !loading && !error && !isLive && durationMs >= 2_000

  const onTabKeyDown = (event: KeyboardEvent) => {
    const order: DownloadMode[] = ['video', 'audio']
    const index = order.indexOf(mode)
    let nextIndex = -1
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % order.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + order.length) % order.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = order.length - 1
    if (nextIndex < 0) return
    event.preventDefault()
    setMode(order[nextIndex]!)
    ;(tabsRef.current?.children[nextIndex] as HTMLElement | undefined)?.focus()
  }

  const onStart = () => {
    restoreWatchState()
    if (mode === 'video') {
      if (!activeVideo || !mp4AudioForTrack) return
      writeDownloadFormatPreference({
        ...(activeVideo.height ? { maxHeight: activeVideo.height } : {}),
        preferCompatibleVideo: isCompatibleVideoFormat(activeVideo),
      })
      void startDownload({
        target: { videoId, title, thumbnail, channelName },
        mode: 'video',
        videoKey: activeVideo.key,
        audioKey: mp4AudioForTrack.key,
        qualityLabel: `${activeVideo.qualityLabel} (${activeVideo.codec})`,
        container: 'mp4',
        estimatedBytes: selectedEstimatedBytes,
        durationMs,
        trim: currentRange,
      })
      onClose()
      return
    }
    if (!activeAudio) return
    writeDownloadFormatPreference({ audioContainer: activeAudio.container === 'mp4' ? 'm4a' : activeAudio.container })
    void startDownload({
      target: { videoId, title, thumbnail, channelName },
      mode: 'audio',
      audioKey: activeAudio.sourceKey ?? activeAudio.key,
      qualityLabel: `${activeAudio.container.toUpperCase()} ${activeAudio.qualityLabel}`,
      container: activeAudio.container,
      estimatedBytes: selectedEstimatedBytes,
      durationMs,
      trim: currentRange,
    })
    onClose()
  }

  const onKeep = () => {
    restoreWatchState()
    void keepVideo({
      target: { videoId, title, thumbnail, channelName },
      ...(mode === 'video'
        ? { height: qualityTierHeight(activeVideo!), trackId: selectedTrackId, qualityLabel: activeVideo!.qualityLabel }
        : { trackId: activeAudio!.audioTrackId, qualityLabel: 'Sound only' }),
    })
    onClose()
  }

  const metaParts: string[] = []
  if (channelName) metaParts.push(channelName)
  if (!loading && !error && !isLive && durationMs > 0) metaParts.push(formatTimestamp(durationMs))
  const metaLine = metaParts.join(' · ')

  const formatSummaryDetail = mode === 'video'
    ? (activeVideo ? `MP4 (${activeVideo.codec})` : 'MP4')
    : (activeAudio ? `${activeAudio.container.toUpperCase()} (${activeAudio.codec})` : 'Audio')

  return (
    <Dialog title='Download' onClose={handleClose}>
      <div css={style}>
        <div className='video-summary'>
          {!hasWatchPlayer && thumbnail ? <img className='thumb' src={thumbnail} alt='' /> : undefined}
          <div className='meta'>
            <div className='video-title'>{title}</div>
            {metaLine ? <div className='video-channel'>{metaLine}</div> : undefined}
          </div>
        </div>

        {loading
          ? <div className='state'>Loading formats…</div>
          : error
          ? (
            <div className='state'>
              <div>Could not load formats: {error}</div>
              <button type='button' className='retry' onClick={() => setReloadNonce((n) => n + 1)}>
                <RefreshCw size={14} strokeWidth={1.75} />
                Retry
              </button>
            </div>
          )
          : isLive
          ? <div className='state'>Live streams cannot be downloaded while broadcasting.</div>
          : (
            <>
              {canCrop
                ? (
                  <ClipRangeEditor
                    videoId={videoId}
                    idPrefix='dl'
                    toggleLabel='Download range'
                    offLabel='Full'
                    onLabel='Crop'
                    enabled
                    collapsible={false}
                    showPreviewStage={hasWatchPlayer}
                    showPreviewButton={false}
                    onToggleEnabled={() => {}}
                    durationMs={durationMs}
                    startMs={startMs}
                    endMs={endMs}
                    hasWatchPlayer={hasWatchPlayer}
                    thumbnail={thumbnail}
                    storyboards={effectiveStoryboards}
                    playerTimeMs={playerTimeMs}
                    previewing={previewing}
                    onChangeRange={(nextStart: number, nextEnd: number, scrubTargetMs?: number) => {
                      setStartMs(nextStart)
                      setEndMs(nextEnd)
                      if (scrubTargetMs !== undefined) scrubPreview(scrubTargetMs)
                    }}
                    onTogglePreview={() => togglePreview(startMs)}
                  />
                )
                : undefined}

              <div ref={tabsRef} className='tabs' role='tablist' aria-label='Download type' onKeyDown={onTabKeyDown}>
                <button
                  id='dl-tab-video'
                  type='button'
                  role='tab'
                  className='tab'
                  aria-controls='dl-tabpanel'
                  aria-selected={mode === 'video'}
                  tabIndex={mode === 'video' ? 0 : -1}
                  onClick={() => setMode('video')}
                >
                  Video (MP4)
                </button>
                <button
                  id='dl-tab-audio'
                  type='button'
                  role='tab'
                  className='tab'
                  aria-controls='dl-tabpanel'
                  aria-selected={mode === 'audio'}
                  tabIndex={mode === 'audio' ? 0 : -1}
                  onClick={() => setMode('audio')}
                >
                  Audio
                </button>
              </div>

              <div
                id='dl-tabpanel'
                className='dl-options'
                role='tabpanel'
                aria-labelledby={mode === 'video' ? 'dl-tab-video' : 'dl-tab-audio'}
              >
                {mode === 'video'
                  ? (
                    <>
                      {tracks.length > 1
                        ? (
                          <label className='dl-select-row'>
                            <span>Audio language</span>
                            <select
                              className='dl-select'
                              aria-label='Audio language'
                              value={selectedTrackId ?? ''}
                              onChange={(event: TargetedEvent<HTMLSelectElement>) => setSelectedTrackId(event.currentTarget.value)}
                            >
                              {tracks.map((track) => (
                                <option key={track.id} value={track.id}>{track.label}</option>
                              ))}
                            </select>
                          </label>
                        )
                        : undefined}
                      {videoFormats.length > 0
                        ? (
                          <label className='dl-select-row'>
                            <span>Quality</span>
                            <select
                              className='dl-select'
                              aria-label='Video quality'
                              value={activeVideo?.key ?? ''}
                              onChange={(event: TargetedEvent<HTMLSelectElement>) => setSelectedVideoKey(event.currentTarget.value)}
                            >
                              {videoFormats.map((format) => {
                                const fullBytes = format.estimatedBytes !== undefined && mp4AudioForTrack?.estimatedBytes !== undefined
                                  ? format.estimatedBytes + mp4AudioForTrack.estimatedBytes
                                  : format.estimatedBytes
                                const totalBytes = estimateTrimmedBytes(fullBytes, durationMs, currentRange)
                                const parts = [format.qualityLabel, format.codec]
                                if (format.key === compatibleVideoKey) parts.push('Most compatible')
                                if (totalBytes) parts.push(`~${formatBytes(totalBytes)}`)
                                return (
                                  <option key={format.key} value={format.key}>
                                    {parts.join(' · ')}
                                  </option>
                                )
                              })}
                            </select>
                          </label>
                        )
                        : <div className='state'>No MP4 video formats available.</div>}
                    </>
                  )
                  : audioFormats.length > 0
                  ? (
                    <label className='dl-select-row'>
                      <span>Quality</span>
                      <select
                        className='dl-select'
                        aria-label='Audio format'
                        value={activeAudio?.key ?? ''}
                        onChange={(event: TargetedEvent<HTMLSelectElement>) => setSelectedAudioKey(event.currentTarget.value)}
                      >
                        {files.map((format) => {
                          const totalBytes = estimateTrimmedBytes(format.estimatedBytes, durationMs, currentRange)
                          const parts = [`${format.container.toUpperCase()} ${format.qualityLabel}`, format.codec]
                          if (format.audioTrackName && tracks.length > 1) parts.push(format.audioTrackName)
                          if (totalBytes) parts.push(`~${formatBytes(totalBytes)}`)
                          return (
                            <option key={format.key} value={format.key}>
                              {parts.join(' · ')}
                            </option>
                          )
                        })}
                      </select>
                    </label>
                  )
                  : <div className='state'>No audio formats available.</div>}
              </div>

              {exceedsMaxBytes && selectedEstimatedBytes
                ? (
                  <p className='size-warning' role='alert'>
                    File too large (~{formatBytes(selectedEstimatedBytes)}): exceeds the 1 GB browser memory limit. Pick a lower quality or trim a shorter clip.
                  </p>
                )
                : selectedEstimatedBytes && selectedEstimatedBytes > LARGE_DOWNLOAD_WARNING_BYTES
                ? (
                  <p className='size-warning'>
                    Large file (~{formatBytes(selectedEstimatedBytes)}): assembled in a background worker before saving.
                  </p>
                )
                : undefined}

              <div className='dl-summary' role='status'>
                <strong>
                  <Scissors size={16} strokeWidth={1.75} />
                  {formatTimestamp(selectedSpanMs)}
                  {selectedEstimatedBytes ? ` · About ${formatBytes(selectedEstimatedBytes)}` : ''}
                </strong>
                <small>
                  {currentRange ? formatClipLabel(currentRange) : 'Full video'} · {formatSummaryDetail}
                </small>
              </div>

              <div className='dl-actions crop-actions'>
                {hasWatchPlayer && canCrop
                  ? (
                    <button type='button' className='preview-btn' onClick={() => togglePreview(startMs)}>
                      {previewing ? <Pause size={15} strokeWidth={1.75} /> : <Play size={15} fill='currentColor' strokeWidth={1.75} />}
                      {previewing ? 'Stop preview' : 'Preview'}
                    </button>
                  )
                  : undefined}
                {canKeep() && !currentRange
                  ? (
                    <button type='button' className='preview-btn' disabled={isKept || !hasFormats} onClick={onKeep}>
                      {isKept ? <Check size={15} strokeWidth={1.75} /> : <HardDriveDownload size={15} strokeWidth={1.75} />}
                      {isKept ? 'Kept in FTube' : 'Keep in FTube'}
                    </button>
                  )
                  : undefined}
                <button type='button' className='start-btn' disabled={!canStart} onClick={onStart}>
                  <Download size={16} strokeWidth={1.75} />
                  Download
                </button>
              </div>
            </>
          )}

        <div className='footer-link-row'>
          <Link href='/downloads' className='manage-link' onClick={handleClose}>
            Manage downloads
          </Link>
        </div>
      </div>
    </Dialog>
  )
}

/** Global portal host mounting `DownloadDialog` whenever a card menu or watch page triggers a download. */
export const DownloadDialogHost = () => {
  const target = useDownloadDialogTarget()
  if (!target) return null
  return (
    <DownloadDialog
      key={target.videoId}
      videoId={target.videoId}
      title={target.title}
      thumbnail={target.thumbnail}
      channelName={target.channelName}
      onClose={closeDownloadDialog}
    />
  )
}

export default DownloadDialog
