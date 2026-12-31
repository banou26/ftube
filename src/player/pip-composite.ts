import type { CaptionPosition, Settings } from '../settings'

import { DEFAULT_SETTINGS, getSettings, subscribeSettings } from '../settings'
import { CAPTION_LINE_HEIGHT, DEFAULT_CAPTION_POSITION, extractCueLines } from './caption-position'
import { captionCanvasStyle } from './caption-style'

/** Longer edge cap for the offscreen PiP composite canvas (16:9 -> 1280x720, 9:16 -> 720x1280). */
export const MAX_COMPOSITE_EDGE = 1280

/**
 * Frame callbacks follow the browser window's rendering, not the PiP window's.
 * A repaint timer takes over after `STALLED_MS` without a frame callback so a minimized
 * or off-screen tab keeps updating the native PiP window.
 */
export const STALLED_MS = 100
export const REPAINT_TICK_MS = 1000 / 60
export const PAUSED_REPAINT_MS = 250
export const FLUSH_FRAME_MS = 100
/** Wait window allowing an incoming Watch or Short player to adopt an open native PiP mirror. */
export const HAND_OVER_MS = 1000

const MIN_CAPTION_FONT_PX = 12
const CAPTION_WIDTH_FRACTION = 0.85
const CAPTION_MARGIN_FRACTION = 0.04
const CAPTION_HORIZONTAL_PAD_EM = 0.25
const METADATA_WAIT_MS = 1000
const MIRROR_STYLE = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-1px;top:-1px'

export type CompositePipOptions = {
  video: HTMLVideoElement
  isShort?: boolean
  adopt?: boolean
  shouldHandOver?: () => boolean
  onUserPress?: (plays: boolean) => void
  isolateSettings?: boolean
}

export type CompositePipController = {
  toggle: () => Promise<void>
  enter: () => Promise<boolean>
  exit: () => void
  isActive: () => boolean
  destroy: () => void
}

type CaptionSettingsSnapshot = Pick<
  Settings,
  | 'captionFont'
  | 'captionColor'
  | 'captionSize'
  | 'captionBackground'
  | 'captionBackgroundOpacity'
  | 'captionEdge'
  | 'captionOpacity'
  | 'captionPosition'
>

type ActiveSession = {
  composite: HTMLCanvasElement
  context: CanvasRenderingContext2D
  stream: MediaStream
  mirror: HTMLVideoElement
  video: HTMLVideoElement | null
  detachVideo: (() => void) | undefined
  cancelHandOver: (() => void) | undefined
}

const listenersByVideo = new WeakMap<HTMLVideoElement, Set<() => void>>()
let activeSession: ActiveSession | undefined

const notifyVideo = (video: HTMLVideoElement | null | undefined) => {
  if (!video) return
  const set = listenersByVideo.get(video)
  if (!set) return
  for (const listener of Array.from(set)) listener()
}

const toEven = (value: number) => {
  const rounded = Math.round(value)
  const even = rounded % 2 === 0 ? rounded : rounded - 1
  return Math.max(2, even)
}

/**
 * Computes composite canvas dimensions preserving intrinsic video aspect ratio,
 * capping the longer edge at `maxEdge` and rounding to even pixel counts.
 */
export const compositeDimensions = (
  videoWidth: number,
  videoHeight: number,
  isShort = false,
  maxEdge = MAX_COMPOSITE_EDGE,
): { width: number, height: number } => {
  const fallbackW = isShort ? 720 : 1280
  const fallbackH = isShort ? 1280 : 720
  const srcW = Number.isFinite(videoWidth) && videoWidth > 0 ? videoWidth : fallbackW
  const srcH = Number.isFinite(videoHeight) && videoHeight > 0 ? videoHeight : fallbackH
  const longer = Math.max(srcW, srcH)
  const scale = longer > maxEdge ? maxEdge / longer : 1
  return {
    width: toEven(srcW * scale),
    height: toEven(srcH * scale),
  }
}

/** Reports whether the current browser supports canvas-composited native Video Picture-in-Picture. */
export const canCompositePip = (doc: Document = document): boolean =>
  typeof HTMLCanvasElement !== 'undefined'
  && typeof HTMLCanvasElement.prototype.captureStream === 'function'
  && doc.pictureInPictureEnabled === true
  && typeof HTMLVideoElement !== 'undefined'
  && typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function'

/** Reports whether `video` is currently presented through the composite native PiP mirror. */
export const isVideoInCompositePip = (video: HTMLVideoElement | null | undefined): boolean =>
  Boolean(video && activeSession && activeSession.video === video && isMirrorInNativePip(activeSession.mirror))

/** Reports whether any composite native PiP mirror is currently open (including brief handover gaps). */
export const isAnyCompositePipActive = (): boolean =>
  Boolean(activeSession && isMirrorInNativePip(activeSession.mirror))

const isMirrorInNativePip = (mirror: HTMLVideoElement): boolean => {
  const doc = mirror.ownerDocument
  return doc.pictureInPictureElement === mirror
}

/** Subscribes to composite PiP active-state changes for a specific `video` element. */
export const subscribeCompositePip = (
  video: HTMLVideoElement,
  onChange: () => void,
): (() => void) => {
  let set = listenersByVideo.get(video)
  if (!set) {
    set = new Set()
    listenersByVideo.set(video, set)
  }
  set.add(onChange)
  return () => {
    set?.delete(onChange)
    if (set && set.size === 0) listenersByVideo.delete(video)
  }
}

const wrapLine = (
  context: CanvasRenderingContext2D,
  line: string,
  maxWidth: number,
): string[] => {
  if (!(maxWidth > 0) || context.measureText(line).width <= maxWidth) return [line]
  const wrapped: string[] = []
  const pushByChars = (token: string): string => {
    let chunk = ''
    for (const char of Array.from(token)) {
      const candidate = chunk + char
      if (chunk && context.measureText(candidate).width > maxWidth) {
        wrapped.push(chunk)
        chunk = char
      } else {
        chunk = candidate
      }
    }
    return chunk
  }
  const words = line.split(/(\s+)/)
  let current = ''
  for (const part of words) {
    if (!part) continue
    if (/^\s+$/.test(part)) {
      if (current && context.measureText(current + part).width <= maxWidth) current += part
      else if (current) {
        wrapped.push(current.trimEnd())
        current = ''
      }
      continue
    }
    const candidate = current + part
    if (!current) {
      if (context.measureText(part).width > maxWidth) current = pushByChars(part)
      else current = part
    } else if (context.measureText(candidate).width <= maxWidth) {
      current = candidate
    } else {
      wrapped.push(current.trimEnd())
      if (context.measureText(part).width > maxWidth) {
        current = pushByChars(part)
      } else {
        current = part
      }
    }
  }
  if (current) wrapped.push(current.trimEnd())
  return wrapped.length > 0 ? wrapped : [line]
}

const edgeSteps = (from: number, to: number, step: number): number[] => {
  const values: number[] = []
  const safeStep = Math.max(step, 0.5)
  for (let value = from; value <= to; value += safeStep) values.push(value)
  return values
}

let edgeScratchCanvas: HTMLCanvasElement | undefined

const opaqueRgba = (color: string) => color.replace(/rgba\(\s*([^,]+,\s*[^,]+,\s*[^,]+),\s*[^)]+\)/, 'rgba($1, 1)')

const drawEdgePasses = (
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  style: ReturnType<typeof captionCanvasStyle>,
  textColor: string,
  edgeDark: string,
  edgeLight: string,
) => {
  const unit = style.edgeUnit
  const m = Math.max(unit, 1)
  const n = Math.max(2 * unit, 1)
  const p = Math.max(3 * unit, 1)
  const q = Math.max(5 * unit, 1)

  if (style.edge === 'Drop Shadow') {
    for (const blur of edgeSteps(p, q, unit)) {
      context.save()
      context.shadowColor = edgeDark
      context.shadowOffsetX = n
      context.shadowOffsetY = n
      context.shadowBlur = blur
      context.fillStyle = textColor
      context.fillText(text, x, y)
      context.restore()
    }
    return
  }
  if (style.edge === 'Raised') {
    const step = (typeof globalThis.devicePixelRatio === 'number' && globalThis.devicePixelRatio >= 2) ? 0.5 : 1
    for (const offset of edgeSteps(m, p, step)) {
      context.save()
      context.shadowColor = edgeDark
      context.shadowOffsetX = offset
      context.shadowOffsetY = offset
      context.shadowBlur = 0
      context.fillStyle = textColor
      context.fillText(text, x, y)
      context.restore()
    }
    return
  }
  if (style.edge === 'Depressed') {
    context.save()
    context.shadowColor = edgeLight
    context.shadowOffsetX = m
    context.shadowOffsetY = m
    context.shadowBlur = 0
    context.fillStyle = textColor
    context.fillText(text, x, y)
    context.restore()
    context.save()
    context.shadowColor = edgeDark
    context.shadowOffsetX = -m
    context.shadowOffsetY = -m
    context.shadowBlur = 0
    context.fillStyle = textColor
    context.fillText(text, x, y)
    context.restore()
    return
  }
  if (style.edge === 'Outline') {
    for (let i = 0; i < 5; i += 1) {
      context.save()
      context.shadowColor = edgeDark
      context.shadowOffsetX = 0
      context.shadowOffsetY = 0
      context.shadowBlur = n
      context.fillStyle = textColor
      context.fillText(text, x, y)
      context.restore()
    }
    return
  }
  context.fillStyle = textColor
  context.fillText(text, x, y)
}

const getEdgeScratch = (width: number, height: number): { canvas: HTMLCanvasElement, context: CanvasRenderingContext2D } | undefined => {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return undefined
  if (!edgeScratchCanvas || (edgeScratchCanvas.ownerDocument && edgeScratchCanvas.ownerDocument !== document)) {
    edgeScratchCanvas = document.createElement('canvas')
  }
  if (edgeScratchCanvas.width !== width || edgeScratchCanvas.height !== height) {
    edgeScratchCanvas.width = width
    edgeScratchCanvas.height = height
  }
  const scratchCtx = edgeScratchCanvas.getContext('2d')
  if (!scratchCtx) return undefined
  return { canvas: edgeScratchCanvas, context: scratchCtx }
}

const drawEdgeText = (
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  style: ReturnType<typeof captionCanvasStyle>,
  width: number,
  height: number,
  opacity: number,
) => {
  if (style.edge !== 'None' && opacity < 1) {
    const scratch = getEdgeScratch(width, height)
    if (scratch) {
      scratch.context.clearRect?.(0, 0, width, height)
      scratch.context.save()
      scratch.context.font = context.font
      scratch.context.textAlign = context.textAlign
      scratch.context.textBaseline = context.textBaseline
      drawEdgePasses(
        scratch.context,
        text,
        x,
        y,
        style,
        opaqueRgba(style.textColor),
        opaqueRgba(style.edgeDark),
        opaqueRgba(style.edgeLight),
      )
      scratch.context.restore()
      context.save()
      context.globalAlpha = opacity
      context.drawImage(scratch.canvas, 0, 0)
      context.restore()
      return
    }
  }
  drawEdgePasses(context, text, x, y, style, style.textColor, style.edgeDark, style.edgeLight)
}

const fillRoundedPill = (
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) => {
  if (typeof context.roundRect === 'function') {
    context.beginPath()
    context.roundRect(x, y, width, height, radius)
    context.fill()
    return
  }
  context.fillRect(x, y, width, height)
}

/**
 * Draws active WebVTT caption lines onto a 2D composite canvas using FTube's caption
 * font, color, opacity, background, edge style, and normalized position settings.
 */
export const drawCaptionsOnCanvas = (
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  video: Pick<HTMLVideoElement, 'textTracks'>,
  settings: CaptionSettingsSnapshot,
) => {
  if (!(width > 0) || !(height > 0) || !video.textTracks) return
  const rawLines = extractCueLines(video.textTracks)
  if (rawLines.length === 0) return

  const base = 0.05 * Math.min(width, height)
  const style = captionCanvasStyle(settings, base)
  const fontSizePx = Math.max(MIN_CAPTION_FONT_PX, style.fontSizePx)
  const padX = fontSizePx * CAPTION_HORIZONTAL_PAD_EM
  const lineHeightPx = fontSizePx * CAPTION_LINE_HEIGHT
  const maxTextWidth = Math.max(fontSizePx, width * CAPTION_WIDTH_FRACTION - padX * 2)

  context.save()
  context.font = `${fontSizePx}px ${style.fontFamily}`
  context.textAlign = 'center'
  context.textBaseline = 'middle'

  const lines: { text: string, width: number }[] = []
  let blockWidth = 0
  for (const raw of rawLines) {
    for (const piece of wrapLine(context, raw, maxTextWidth)) {
      const measured = Math.min(maxTextWidth, context.measureText(piece).width)
      const boxWidth = measured + padX * 2
      if (boxWidth > blockWidth) blockWidth = boxWidth
      lines.push({ text: piece, width: boxWidth })
    }
  }
  if (lines.length === 0) {
    context.restore()
    return
  }

  const blockHeight = lines.length * lineHeightPx
  const margin = Math.min(width, height) * CAPTION_MARGIN_FRACTION
  const availWidth = Math.max(0, width - margin * 2)
  const availHeight = Math.max(0, height - margin * 2)
  const pos: CaptionPosition = settings.captionPosition ?? DEFAULT_CAPTION_POSITION
  const blockLeft = margin + Math.max(0, availWidth - blockWidth) * pos.x
  const blockTop = margin + Math.max(0, availHeight - blockHeight) * pos.y
  const radius = fontSizePx * 0.12

  for (let i = 0; i < lines.length; i += 1) {
    const entry = lines[i]!
    const lineLeft = blockLeft + (blockWidth - entry.width) / 2
    const lineTop = blockTop + i * lineHeightPx
    context.fillStyle = style.backgroundColor
    fillRoundedPill(context, lineLeft, lineTop, entry.width, lineHeightPx, radius)
    drawEdgeText(context, entry.text, lineLeft + entry.width / 2, lineTop + lineHeightPx / 2, style, width, height, settings.captionOpacity)
  }

  context.restore()
}

const teardownSession = (session: ActiveSession, exitPip: boolean) => {
  session.cancelHandOver?.()
  session.cancelHandOver = undefined
  const prevVideo = session.video
  session.detachVideo?.()
  session.detachVideo = undefined
  session.video = null
  if (activeSession === session) activeSession = undefined
  const doc = session.mirror.ownerDocument
  if (exitPip && doc.pictureInPictureElement === session.mirror) {
    void doc.exitPictureInPicture().catch(() => {})
  }
  for (const track of session.stream.getTracks()) track.stop()
  session.mirror.srcObject = null
  session.mirror.remove()
  notifyVideo(prevVideo)
}

/** Closes any open composite native PiP mirror immediately. */
export const exitCompositePip = (): void => {
  const session = activeSession
  if (!session) return
  teardownSession(session, true)
}

const drawCompositeFrame = (
  session: ActiveSession,
  video: HTMLVideoElement,
  isShort: boolean,
  getCaptionSettings: () => CaptionSettingsSnapshot,
) => {
  const { composite, context } = session
  const nextSize = compositeDimensions(video.videoWidth, video.videoHeight, isShort)
  if (video.videoWidth > 0 && video.videoHeight > 0 && (composite.width !== nextSize.width || composite.height !== nextSize.height)) {
    composite.width = nextSize.width
    composite.height = nextSize.height
  }
  context.fillStyle = '#000000'
  context.fillRect(0, 0, composite.width, composite.height)
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    try {
      context.drawImage(video, 0, 0, composite.width, composite.height)
    } catch {
      // Ignore transient frame read failures while the source switches or recovers.
    }
  }
  drawCaptionsOnCanvas(context, composite.width, composite.height, video, getCaptionSettings())
}

const clearCompositeCanvas = (session: ActiveSession) => {
  session.context.fillStyle = '#000000'
  session.context.fillRect(0, 0, session.composite.width, session.composite.height)
}

const publishPlaybackState = (video: HTMLVideoElement) => {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
  try {
    navigator.mediaSession.playbackState = video.paused ? 'paused' : 'playing'
  } catch {
    // Ignore engines that throw on playbackState updates during transitions.
  }
}

const bindVideoToSession = ({
  session,
  video,
  isShort,
  onUserPress,
  isolateSettings,
  hideVideoPicture,
}: {
  session: ActiveSession
  video: HTMLVideoElement
  isShort: boolean
  onUserPress?: (plays: boolean) => void
  isolateSettings: boolean
  hideVideoPicture: boolean
}) => {
  const getCaptionSettings = (): CaptionSettingsSnapshot => isolateSettings ? DEFAULT_SETTINGS : getSettings()
  const mirror = session.mirror
  const useFrameCallback = typeof video.requestVideoFrameCallback === 'function'
  let handle: number | undefined
  let repaintTimer: ReturnType<typeof setInterval> | undefined
  let lastFrame = 0
  let lastPaint = 0
  let syncing = false
  let releaseSync: (() => void) | undefined
  let detached = false
  let hidden = false
  const originalVisibility = video.style.visibility
  const attachedTracks = new Set<TextTrack>()

  const hidePicture = () => {
    if (hidden) return
    hidden = true
    video.style.visibility = 'hidden'
  }

  const restorePicture = () => {
    if (!hidden) return
    hidden = false
    video.style.visibility = originalVisibility
  }

  const paint = () => {
    if (detached || activeSession !== session || session.video !== video) return
    lastPaint = performance.now()
    drawCompositeFrame(session, video, isShort, getCaptionSettings)
  }

  const loop = () => {
    if (detached) return
    lastFrame = performance.now()
    paint()
    schedule()
  }

  const schedule = () => {
    if (detached) return
    handle = useFrameCallback
      ? video.requestVideoFrameCallback(loop)
      : requestAnimationFrame(loop)
  }

  const stopLoop = () => {
    if (handle !== undefined) {
      if (useFrameCallback) video.cancelVideoFrameCallback?.(handle)
      else cancelAnimationFrame(handle)
    }
    if (repaintTimer !== undefined) clearInterval(repaintTimer)
    handle = undefined
    repaintTimer = undefined
  }

  const suppressNextMirrorPlay = (waitMs = FLUSH_FRAME_MS) => {
    releaseSync?.()
    syncing = true
    const release = () => {
      if (releaseSync !== release) return
      clearTimeout(timer)
      mirror.removeEventListener('play', release)
      releaseSync = undefined
      syncing = false
    }
    releaseSync = release
    const timer = setTimeout(release, waitMs)
    mirror.addEventListener('play', release, { once: true })
    return release
  }

  const playMirrorSilently = () => {
    const release = suppressNextMirrorPlay()
    void mirror.play().catch((error: unknown) => {
      if ((error as DOMException)?.name !== 'AbortError') release()
    })
  }

  const onMirrorPlay = () => {
    if (detached || syncing || !video.paused) return
    onUserPress?.(true)
    void video.play().catch(() => {})
  }

  const onMirrorPause = () => {
    if (detached || syncing) return
    if (!video.paused) {
      onUserPress?.(false)
      video.pause()
    }
    // Keep the mirror element playing so seeks and caption updates while paused still paint.
    playMirrorSilently()
    publishPlaybackState(video)
  }

  const onLeave = () => {
    if (activeSession === session) teardownSession(session, false)
  }

  const onVideoPlay = () => {
    publishPlaybackState(video)
    if (mirror.paused) playMirrorSilently()
  }

  const onVideoPause = () => {
    publishPlaybackState(video)
  }

  const onCueOrSeek = () => {
    paint()
  }

  const syncTrackListeners = () => {
    const list = video.textTracks
    if (!list) return
    const current = new Set<TextTrack>()
    for (const track of Array.from(list)) {
      current.add(track)
      if (!attachedTracks.has(track)) {
        attachedTracks.add(track)
        track.addEventListener('cuechange', onCueOrSeek)
      }
    }
    for (const track of attachedTracks) {
      if (!current.has(track)) {
        track.removeEventListener('cuechange', onCueOrSeek)
        attachedTracks.delete(track)
      }
    }
    paint()
  }

  let mirrorListening = false
  const listenMirror = (suppressBootPlay: boolean) => {
    if (detached || mirrorListening) return
    mirrorListening = true
    if (suppressBootPlay) suppressNextMirrorPlay(METADATA_WAIT_MS)
    mirror.addEventListener('play', onMirrorPlay)
    mirror.addEventListener('pause', onMirrorPause)
    mirror.addEventListener('leavepictureinpicture', onLeave)
  }

  session.video = video
  if (hideVideoPicture) hidePicture()
  paint()
  schedule()
  repaintTimer = setInterval(() => {
    const now = performance.now()
    if (now - lastFrame < STALLED_MS || (video.paused && now - lastPaint < PAUSED_REPAINT_MS)) return
    paint()
  }, REPAINT_TICK_MS)

  video.addEventListener('play', onVideoPlay)
  video.addEventListener('playing', onVideoPlay)
  video.addEventListener('pause', onVideoPause)
  video.addEventListener('seeked', onCueOrSeek)
  video.addEventListener('resize', onCueOrSeek)
  video.addEventListener('loadedmetadata', onCueOrSeek)

  const trackList = video.textTracks
  if (trackList) {
    syncTrackListeners()
    trackList.addEventListener('addtrack', syncTrackListeners)
    trackList.addEventListener('removetrack', syncTrackListeners)
    trackList.addEventListener('change', onCueOrSeek)
  }

  const unsubscribeSettings = isolateSettings ? undefined : subscribeSettings(onCueOrSeek)
  publishPlaybackState(video)

  const detach = () => {
    if (detached) return
    detached = true
    releaseSync?.()
    stopLoop()
    if (mirrorListening) {
      mirrorListening = false
      mirror.removeEventListener('play', onMirrorPlay)
      mirror.removeEventListener('pause', onMirrorPause)
      mirror.removeEventListener('leavepictureinpicture', onLeave)
    }
    video.removeEventListener('play', onVideoPlay)
    video.removeEventListener('playing', onVideoPlay)
    video.removeEventListener('pause', onVideoPause)
    video.removeEventListener('seeked', onCueOrSeek)
    video.removeEventListener('resize', onCueOrSeek)
    video.removeEventListener('loadedmetadata', onCueOrSeek)
    if (trackList) {
      trackList.removeEventListener('addtrack', syncTrackListeners)
      trackList.removeEventListener('removetrack', syncTrackListeners)
      trackList.removeEventListener('change', onCueOrSeek)
    }
    for (const track of attachedTracks) track.removeEventListener('cuechange', onCueOrSeek)
    attachedTracks.clear()
    unsubscribeSettings?.()
    restorePicture()
    if (session.detachVideo === detach) session.detachVideo = undefined
    if (session.video === video) session.video = null
    notifyVideo(video)
  }

  session.detachVideo = detach
  return { detach, hidePicture, listenMirror, playMirrorSilently }
}

const beginHandOver = (session: ActiveSession) => {
  session.cancelHandOver?.()
  clearCompositeCanvas(session)
  const onLeave = () => teardownSession(session, false)
  const timer = setTimeout(() => teardownSession(session, true), HAND_OVER_MS)
  session.mirror.addEventListener('leavepictureinpicture', onLeave)
  session.cancelHandOver = () => {
    clearTimeout(timer)
    session.mirror.removeEventListener('leavepictureinpicture', onLeave)
  }
}

const fallbackDirectPip = async (video: HTMLVideoElement): Promise<boolean> => {
  if (video.disablePictureInPicture || typeof video.requestPictureInPicture !== 'function') return false
  try {
    await video.requestPictureInPicture()
    return true
  } catch {
    return false
  }
}

/**
 * Creates a composite native Video Picture-in-Picture controller for `video`.
 * Renders video frames and active WebVTT captions onto an offscreen canvas whose
 * MediaStream backs a hidden muted mirror `<video>` that enters the browser's
 * native Picture-in-Picture window.
 */
export const createCompositePipController = ({
  video,
  isShort = false,
  adopt = true,
  shouldHandOver,
  onUserPress,
  isolateSettings = false,
}: CompositePipOptions): CompositePipController => {
  let busy = false
  let destroyed = false

  const isActive = () => isVideoInCompositePip(video)

  const adoptExisting = (session: ActiveSession) => {
    session.cancelHandOver?.()
    session.cancelHandOver = undefined
    session.detachVideo?.()
    clearCompositeCanvas(session)
    const binding = bindVideoToSession({
      session,
      video,
      isShort,
      onUserPress,
      isolateSettings,
      hideVideoPicture: true,
    })
    binding.listenMirror(false)
    if (!video.paused && session.mirror.paused) binding.playMirrorSilently()
    notifyVideo(video)
  }

  if (adopt && activeSession && isMirrorInNativePip(activeSession.mirror) && activeSession.video !== video) {
    adoptExisting(activeSession)
  }

  const enter = async (): Promise<boolean> => {
    if (destroyed || busy) return false
    if (video.disablePictureInPicture) return false
    const doc = video.ownerDocument
    if (isActive()) return true
    busy = true
    let localSession: ActiveSession | undefined
    try {
      const priorSession = activeSession
      if (doc.pictureInPictureElement) {
        await doc.exitPictureInPicture().catch(() => {})
      }
      if (destroyed) return false
      if (priorSession && activeSession === priorSession) teardownSession(priorSession, false)
      if (!canCompositePip(doc)) {
        return await fallbackDirectPip(video)
      }

      const size = compositeDimensions(video.videoWidth, video.videoHeight, isShort)
      const composite = Object.assign(doc.createElement('canvas'), size)
      // Keep the alpha channel: `{ alpha: false }` causes Chrome captureStream() to stop after frame 1.
      const context = composite.getContext('2d')
      if (!context) {
        return await fallbackDirectPip(video)
      }

      const mirror = doc.createElement('video')
      mirror.muted = true
      mirror.playsInline = true
      mirror.dataset.ftubePipMirror = 'true'
      mirror.style.cssText = MIRROR_STYLE

      const getCaptionSettings = (): CaptionSettingsSnapshot => isolateSettings ? DEFAULT_SETTINGS : getSettings()
      context.fillStyle = '#000000'
      context.fillRect(0, 0, composite.width, composite.height)
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        try {
          context.drawImage(video, 0, 0, composite.width, composite.height)
        } catch {
          // Ignore transient draw failures before first decoded frame.
        }
      }
      drawCaptionsOnCanvas(context, composite.width, composite.height, video, getCaptionSettings())

      const stream = composite.captureStream()
      const session: ActiveSession = {
        composite,
        context,
        stream,
        mirror,
        video: null,
        detachVideo: undefined,
        cancelHandOver: undefined,
      }
      localSession = session
      activeSession = session
      mirror.srcObject = stream
      doc.body.append(mirror)

      const binding = bindVideoToSession({
        session,
        video,
        isShort,
        onUserPress,
        isolateSettings,
        hideVideoPicture: false,
      })

      let bootPlaying = true
      const onBootPlay = () => { bootPlaying = false }
      mirror.addEventListener('play', onBootPlay, { once: true })
      void mirror.play().catch(onBootPlay)

      if (mirror.readyState === 0) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer)
            mirror.removeEventListener('loadedmetadata', done)
            resolve()
          }
          const timer = setTimeout(done, METADATA_WAIT_MS)
          mirror.addEventListener('loadedmetadata', done, { once: true })
        })
      }

      mirror.removeEventListener('play', onBootPlay)

      if (destroyed || activeSession !== session) {
        if (activeSession === session) teardownSession(session, false)
        else {
          for (const track of stream.getTracks()) track.stop()
          mirror.remove()
        }
        return false
      }

      binding.listenMirror(bootPlaying)

      try {
        await mirror.requestPictureInPicture()
      } catch {
        const stale = destroyed || activeSession !== session
        if (activeSession === session) teardownSession(session, false)
        if (stale) return false
        return await fallbackDirectPip(video)
      }

      if (destroyed || activeSession !== session) {
        if (activeSession === session) teardownSession(session, true)
        return false
      }

      binding.hidePicture()
      publishPlaybackState(video)
      notifyVideo(video)
      return true
    } catch {
      if (localSession && activeSession === localSession) teardownSession(localSession, false)
      else if (activeSession?.video === video) teardownSession(activeSession, false)
      if (destroyed) return false
      return await fallbackDirectPip(video)
    } finally {
      busy = false
    }
  }

  const exit = () => {
    if (activeSession?.video === video) teardownSession(activeSession, true)
  }

  const toggle = async () => {
    if (destroyed || busy) return
    if (isActive()) {
      exit()
      return
    }
    await enter()
  }

  const destroy = () => {
    if (destroyed) return
    destroyed = true
    const session = activeSession
    if (!session || session.video !== video) return
    session.detachVideo?.()
    const handOver = adopt && (shouldHandOver ? shouldHandOver() : true)
    if (handOver && isMirrorInNativePip(session.mirror)) {
      beginHandOver(session)
      return
    }
    teardownSession(session, true)
  }

  return { toggle, enter, exit, isActive, destroy }
}
