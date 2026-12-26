import type { AmbientFillMode, AmbientFilter, AmbientVideoRect } from '@banou/media-player/ambient'

import {
  AMBIENT_FULL_PAGE_BLEND_TAU_MS,
  AMBIENT_FULL_PAGE_MIN_BLEND_ALPHA,
  AMBIENT_INTERVAL_MS,
  AMBIENT_SAMPLE_HEIGHT as HEIGHT,
  AMBIENT_SAMPLE_WIDTH as WIDTH,
  computeAmbientBakedCanvas,
  computeAmbientBlendAlpha,
  computeContainedVideoRect,
  drawEdgeMatchedFrame,
  supportsCanvasFilter,
} from '@banou/media-player/ambient'

type AmbientLayer = 'glow' | 'bars'

const createContext = (width: number, height: number) => {
  const context = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d')!
  context.imageSmoothingQuality = 'medium'
  return context
}

const copy = (from: CanvasRenderingContext2D, to: CanvasRenderingContext2D) =>
  to.drawImage(from.canvas, 0, 0, to.canvas.width, to.canvas.height)

/**
 * The colors around a picture, on canvases that are only drawn and never read: LibreWolf and Mullvad Browser ask the
 * person first when a page reads one back (2026-12-26).
 */
export const createAmbientPicture = () => {
  const frame = createContext(WIDTH, HEIGHT)
  const inner = createContext(WIDTH, HEIGHT)
  const half = createContext(16, 9)
  const soft = createContext(8, 5)
  const few = createContext(4, 3)
  const pair = createContext(2, 2)
  const average = createContext(1, 1)
  let takenAt = 0

  // The black bars inside a film take the colors a little further in: what is black turns white, what is brighter than
  // 16 of 255 turns black, and times the inner picture that is what the frame lacks.
  const fillBars = () => {
    inner.globalCompositeOperation = 'copy'
    copy(frame, inner)
    for (const [operation, color] of [['saturation', '#808080'], ['difference', '#ffffff'], ['color-burn', '#101010']] as const) {
      inner.globalCompositeOperation = operation
      inner.fillStyle = color
      inner.fillRect(0, 0, WIDTH, HEIGHT)
    }
    inner.globalCompositeOperation = 'multiply'
    inner.drawImage(frame.canvas, WIDTH / 8, HEIGHT / 8, WIDTH * 3 / 4, HEIGHT * 3 / 4, 0, 0, WIDTH, HEIGHT)
    frame.globalCompositeOperation = 'lighten'
    copy(inner, frame)
    frame.globalCompositeOperation = 'source-over'
  }

  return {
    /** Takes the colors in, unless it did so less than `age` ms before `now`, and tells when it last did. */
    take: (picture: CanvasImageSource, now = performance.now(), age = 0) => {
      if (now - takenAt < age) return takenAt
      takenAt = now
      frame.drawImage(picture, 0, 0, WIDTH, HEIGHT)
      fillBars()
      copy(frame, half)
      copy(half, soft)
      copy(soft, few)
      copy(few, soft)
      return takenAt
    },
    /** Lays the colors out around `rect`, the place of the picture itself on `target`. */
    draw: (target: CanvasRenderingContext2D, layer: AmbientLayer, rect: AmbientVideoRect, fillMode: AmbientFillMode) => {
      if (fillMode === 'average') {
        copy(few, pair)
        copy(pair, average)
        copy(average, target)
        return
      }
      const from = layer === 'glow' ? soft : frame
      // also under the mirrored edges, which are half transparent where they meet
      copy(from, target)
      if (fillMode === 'stretch') return
      const { canvas: source } = from
      drawEdgeMatchedFrame(target, source, source.width, source.height, target.canvas.width, target.canvas.height, rect, undefined, false)
    },
  }
}

// Safari's canvases have no filter. The page blurs the shown one there, anew at every paint, so none comes between two takes.
const BLURS = supportsCanvasFilter()
const TAKE_MS = AMBIENT_INTERVAL_MS * 0.9
const PAINT_MS = BLURS ? TAKE_MS / 2 : Infinity

// Both layers of a player share its picture
const pictures = new WeakMap<HTMLVideoElement, ReturnType<typeof createAmbientPicture>>()

/** Keeps `canvas` in the colors of `video` until the returned function is called. */
export const paintAmbientVideo = (
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  layer: AmbientLayer,
  fillMode: AmbientFillMode,
  filter: AmbientFilter,
  fullPage = false,
) => {
  const picture = pictures.get(video) ?? createAmbientPicture()
  pictures.set(video, picture)
  const layout = createContext(WIDTH, HEIGHT)
  const shown = canvas.getContext('2d')!
  const eased = BLURS ? createContext(WIDTH, HEIGHT) : shown

  let rect: AmbientVideoRect = { x: 0, y: 0, width: WIDTH, height: HEIGHT }
  let onScreen = true
  let covered = false
  let takenAt = 0

  const measure = () => {
    const box = canvas.getBoundingClientRect()
    const player = video.getBoundingClientRect()
    if (!box.width || !box.height || !player.width || !player.height) return
    const inside = computeContainedVideoRect(player.width, player.height, video.videoWidth, video.videoHeight)
    const left = player.left + inside.x
    const top = player.top + inside.y
    rect = {
      x: (left - box.left) * WIDTH / box.width,
      y: (top - box.top) * HEIGHT / box.height,
      width: inside.width * WIDTH / box.width,
      height: inside.height * HEIGHT / box.height,
    }
    if (layer === 'bars') {
      const room = canvas.parentElement!.getBoundingClientRect()
      covered = left <= room.left + 1 && top <= room.top + 1
        && left + inside.width >= room.right - 1 && top + inside.height >= room.bottom - 1
    }
    if (!BLURS) return
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
    const small = computeAmbientBakedCanvas(box.width, box.height, filter, rem)
    if (canvas.width !== small.width) canvas.width = small.width
    if (canvas.height !== small.height) canvas.height = small.height
    shown.imageSmoothingQuality = 'medium'
    shown.filter = small.filter
  }

  /** Whether there are new colors to paint. */
  const take = (now?: number, age?: number) => {
    if (video.readyState < video.HAVE_CURRENT_DATA || !video.videoWidth) return false
    const at = picture.take(video, now, age)
    if (at === takenAt) return false
    takenAt = at
    picture.draw(layout, layer, rect, fillMode)
    return true
  }

  const paint = (share: number) => {
    if (!takenAt) return
    eased.globalAlpha = share
    copy(layout, eased)
    eased.globalAlpha = 1
    if (!BLURS) return
    shown.clearRect(0, 0, canvas.width, canvas.height)
    copy(eased, shown)
  }

  const gone = new AbortController()
  const { signal } = gone

  // The frames of the video are the clock. The work comes right after one and shows with the next: done in the callback, it
  // held the frame up, and a slow processor dropped 5 in 100 more (2026-12-26).
  let next = 0
  let paintedAt = 0
  const follow = (now: number) => {
    next = video.requestVideoFrameCallback?.(follow)
    window.setTimeout(() => {
      const since = now - paintedAt
      if (signal.aborted || (!take(now, TAKE_MS) && since < PAINT_MS)) return
      paintedAt = now
      paint(fullPage
        ? computeAmbientBlendAlpha(since, false, AMBIENT_FULL_PAGE_BLEND_TAU_MS, AMBIENT_FULL_PAGE_MIN_BLEND_ALPHA)
        : computeAmbientBlendAlpha(since))
    })
  }

  const update = (fresh = false) => {
    measure()
    const live = onScreen && !covered
    if (fresh || !live) takenAt = 0
    // a resize or a scroll moves the colors that are there, and asks nothing of the video
    if (takenAt) picture.draw(layout, layer, rect, fillMode)
    else if (live) take()
    paint(1)
    video.cancelVideoFrameCallback?.(next)
    if (live) next = video.requestVideoFrameCallback?.(follow)
  }
  const move = () => update()
  const refresh = () => update(true)

  for (const type of ['loadeddata', 'seeked', 'pause']) video.addEventListener(type, refresh, { signal })
  video.addEventListener('resize', move, { signal })
  video.addEventListener('emptied', () => {
    takenAt = 0
    eased.clearRect(0, 0, WIDTH, HEIGHT)
    shown.clearRect(0, 0, canvas.width, canvas.height)
  }, { signal })
  if (fullPage) for (const type of ['resize', 'scroll']) window.addEventListener(type, move, { signal })
  const sizes = new ResizeObserver(move)
  for (const element of [video, canvas, canvas.parentElement!]) sizes.observe(element)
  const sight = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1]!.isIntersecting
    move()
  })
  sight.observe(canvas)
  refresh()

  return () => {
    gone.abort()
    sizes.disconnect()
    sight.disconnect()
    video.cancelVideoFrameCallback?.(next)
  }
}
