import type { FhModel, FhPacer, FhStream } from '../../vendor/flyhigh-engine/flyhigh_web'

import { CanvasPresenter, CostSampler, pacerDefaults, ReadbackNudge, VideoSource, warmUp } from '../../vendor/flyhigh-engine/adapters.js'
import initEngine, { FhEngine, FhPacer as Pacer } from '../../vendor/flyhigh-engine/flyhigh_web.js'
import wasmUrl from '../../vendor/flyhigh-engine/flyhigh_web_bg.wasm?url'
import weightsUrl from '../../vendor/flyhigh-engine/models/flyhighfg.bin?url'
import manifest from '../../vendor/flyhigh-engine/models/flyhighfg.json?raw'
import graph from '../../vendor/flyhigh-engine/models/graph.json?raw'
import { FRAME_GEN_TARGET_FPS, frameGenSize } from './frame-gen'

/** FlyHigh Engine (APP-1443): one per page, as its documentation asks, and created on the first video that needs it. */
export type FrameGenEngine = { engine: FhEngine, model: FhModel, device: GPUDevice, nudge: ReadbackNudge }

let loading: Promise<FrameGenEngine> | undefined

export const loadFrameGenEngine = (): Promise<FrameGenEngine> => {
  loading ??= (async () => {
    await initEngine({ module_or_path: wasmUrl })
    const response = await fetch(weightsUrl)
    if (!response.ok) throw new Error(`FlyHigh weights answered ${response.status}`)
    const weights = new Uint8Array(await response.arrayBuffer())
    const engine = await FhEngine.create({})
    const device = engine.device() as GPUDevice
    const model = engine.loadModel(graph, manifest, weights)
    // a lost device takes every stream with it: the next video makes a new engine
    void device.lost.then(() => {
      loading = undefined
    })
    return { engine, model, device, nudge: new ReadbackNudge(device) }
  })().catch((error: unknown) => {
    loading = undefined
    throw error
  })
  return loading
}

/**
 * What the host shows: whether the canvas has a frame to show, whether any frame shown in the last second was
 * generated, and how many frames a second it showed then.
 */
export type FrameGenStatus = { presenting: boolean, interpolating: boolean, outputFps: number }

// As the engine's reference web host sizes them: the Pacer keeps up to eight source frames for presentation.
const INPUTS = 12
const OUTPUTS = 8
const MAX_OUTPUTS = 24
const HISTORY = 8
// a generated frame's slot is not written again before it was shown, or this long after it was due
const OUTPUT_HOLD_MS = 250
const RATE_WINDOW_MS = 1_000
// a display tick this late after the one before is the page standing still, not the GPU falling behind
const STALL_MS = 50

type Request = { id: number, t: number, due_ms: number, probe?: boolean }
type Tick = {
  present: { frame: { source: number } | { output: number }, mid: boolean } | null
  generate: Request[]
}

type Run = {
  stream: FhStream
  pacer: FhPacer
  source: VideoSource
  presenter: CanvasPresenter
  costs: CostSampler
  previous: number
  recent: number[]
  outputFreeAt: number[]
  ready: boolean
}

/**
 * Plays a video's frames onto a canvas over it through FlyHigh Engine at 60 fps: each frame the video presents goes
 * into the engine's Stream, and on every display tick its Pacer says which frame to show, the video's own or one
 * generated between two of them. The video keeps playing underneath with its sound. The canvas shows nothing while
 * the video is paused or seeking, or before the first frame of a stream, so the video's own frame shows then.
 */
export class FrameGenHost {
  private run: Run | undefined
  private building: Promise<void> | undefined
  private frameCallback = 0
  private tickFrame = 0
  private lastTick = 0
  private busy = false
  private disposed = false
  private status: FrameGenStatus = { presenting: false, interpolating: false, outputFps: 0 }
  private windowStart = 0
  private windowPresents = 0
  private windowMids = 0
  private readonly cleanups: (() => void)[] = []

  constructor(
    private readonly bundle: FrameGenEngine,
    private readonly video: HTMLVideoElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly onStatus: (status: FrameGenStatus) => void,
    private readonly onFailure: (error: unknown) => void,
  ) {}

  start() {
    const listen = (target: EventTarget, type: string, handler: () => void) => {
      target.addEventListener(type, handler)
      this.cleanups.push(() => target.removeEventListener(type, handler))
    }
    listen(this.video, 'play', () => {
      // the frame after a pause is the next one in media time but far from the last in wall time
      this.restart()
      this.resume()
    })
    listen(this.video, 'playing', () => this.resume())
    listen(this.video, 'pause', () => this.halt())
    listen(this.video, 'seeking', () => this.restart())
    listen(this.video, 'emptied', () => this.restart())
    listen(this.video, 'resize', () => this.rebuild())
    listen(this.video, 'ratechange', () => {
      this.run?.pacer.setOptions(performance.now(), { playback_rate: this.video.playbackRate })
    })
    listen(document, 'fullscreenchange', () => this.run?.pacer.modeChange(performance.now()))
    // a hidden tab presents no frames, so the next one comes after a gap the engine must not interpolate across
    listen(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible') this.restart()
    })
    this.resume()
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const cleanup of this.cleanups.splice(0)) cleanup()
    this.teardown()
  }

  private fail(error: unknown) {
    if (this.disposed) return
    this.dispose()
    this.onFailure(error)
  }

  private setStatus(patch: Partial<FrameGenStatus>) {
    const next = { ...this.status, ...patch }
    if (next.presenting === this.status.presenting && next.interpolating === this.status.interpolating && next.outputFps === this.status.outputFps) return
    this.status = next
    this.onStatus(next)
  }

  private stopFrames() {
    if (this.frameCallback) this.video.cancelVideoFrameCallback(this.frameCallback)
    this.frameCallback = 0
    if (this.tickFrame) cancelAnimationFrame(this.tickFrame)
    this.tickFrame = 0
  }

  private teardown() {
    this.stopFrames()
    const run = this.run
    this.run = undefined
    if (run) {
      try {
        run.stream.free()
        run.pacer.free()
      } catch {
        // already gone with its device
      }
    }
    this.setStatus({ presenting: false })
  }

  /** A stream for the video's current size, warmed up before its first frame. */
  private async build() {
    const { engine, model, device, nudge } = this.bundle
    const { width, height } = frameGenSize(this.video.videoWidth, this.video.videoHeight)
    this.canvas.width = width
    this.canvas.height = height
    const stream = engine.stream(
      model,
      // the fast render with linear phases is the same picture for 30 to 40% less work per generated frame
      { width, height, fastRender: true, linearT: true },
      { mode: 'realtime', inputs: INPUTS, outputs: OUTPUTS },
    )
    const pacer = new Pacer({
      ...pacerDefaults(),
      // Auto capped at 60 is a 60 fps target that may keep the delay low: low latency holds a frame no longer than
      // its in-betweens need (half a 30 fps frame and the GPU work) instead of the 60 ms video window, so the picture
      // stays within lip sync of the sound, which plays on undelayed
      mode: 'auto',
      fps_limit: FRAME_GEN_TARGET_FPS,
      low_latency: true,
      playback_rate: this.video.playbackRate,
    })
    const run: Run = {
      stream,
      pacer,
      source: new VideoSource(device, stream),
      presenter: new CanvasPresenter(device, this.canvas, stream),
      costs: new CostSampler(pacer, nudge),
      previous: -1,
      recent: [],
      outputFreeAt: Array.from({ length: OUTPUTS }, () => 0),
      ready: false,
    }
    this.run = run
    await warmUp(device, stream)
    if (this.run === run) run.ready = true
  }

  /** Resolves once a warmed-up stream fits the video, or once the video has no size to fit yet. */
  private async ensureBuilt() {
    while (!this.disposed && !this.run?.ready) {
      if (this.building) {
        await this.building
        continue
      }
      if (!this.video.videoWidth || !this.video.videoHeight) return
      this.building = this.build()
        .catch((error: unknown) => this.fail(error))
        .finally(() => {
          this.building = undefined
        })
    }
  }

  private resume() {
    if (this.disposed || this.video.paused) return
    void this.ensureBuilt().then(() => {
      const run = this.run
      if (!run?.ready || this.disposed || this.video.paused) return
      if (!this.frameCallback) this.frameCallback = this.video.requestVideoFrameCallback(this.onVideoFrame)
      if (!this.tickFrame) {
        this.lastTick = 0
        this.windowStart = performance.now()
        this.windowPresents = 0
        this.windowMids = 0
        this.tickFrame = requestAnimationFrame(this.onAnimationFrame)
      }
    })
  }

  private halt() {
    this.stopFrames()
    this.setStatus({ presenting: false })
  }

  /** A seek or a gap: the next frame starts a new pair instead of being interpolated from the last one shown. */
  private restart() {
    const run = this.run
    if (!run) return
    this.setStatus({ presenting: false })
    run.pacer.reset(performance.now())
    run.stream.reset()
    run.previous = -1
    run.recent = []
    run.outputFreeAt.fill(0)
  }

  /** A new size takes a new stream: the engine resizes nothing. */
  private rebuild() {
    if (this.disposed) return
    this.teardown()
    this.resume()
  }

  private readonly onAnimationFrame = (now: number) => {
    const run = this.run
    if (!run || this.disposed) return
    this.tickFrame = requestAnimationFrame(this.onAnimationFrame)
    if (this.lastTick && now - this.lastTick > STALL_MS) run.pacer.hostStall(now, now - this.lastTick)
    this.lastTick = now
    try {
      const tick = run.pacer.tick(now) as Tick
      if (tick.present) {
        run.presenter.present(tick.present.frame)
        if ('output' in tick.present.frame) run.outputFreeAt[tick.present.frame.output] = 0
        this.windowPresents += 1
        if (tick.present.mid) this.windowMids += 1
        if (!this.status.presenting) this.setStatus({ presenting: true })
      }
      this.generate(run, now, tick.generate)
    } catch (error) {
      this.fail(error)
      return
    }
    const elapsed = now - this.windowStart
    if (elapsed >= RATE_WINDOW_MS) {
      this.setStatus({ interpolating: this.windowMids > 0, outputFps: Math.round(this.windowPresents * 1000 / elapsed) })
      this.windowStart = now
      this.windowPresents = 0
      this.windowMids = 0
    }
  }

  private readonly onVideoFrame = (_now: number, metadata: VideoFrameCallbackMetadata) => {
    const run = this.run
    if (!run || this.disposed) return
    this.frameCallback = this.video.requestVideoFrameCallback(this.onVideoFrame)
    // a frame that comes while the last one still waits on its readback is let go, as the reference host does
    if (this.busy) return
    this.busy = true
    void this.takeFrame(run, metadata.mediaTime * 1000)
      .catch((error: unknown) => this.fail(error))
      .finally(() => {
        this.busy = false
      })
  }

  private async takeFrame(run: Run, pts: number) {
    const now = performance.now()
    const slot = run.stream.nextInput(run.recent)
    if (slot < 0) return
    run.source.write(slot, this.video)
    let kind = 'motion'
    let motion: number | undefined
    if (run.previous >= 0) {
      const classified = await this.bundle.nudge.wrap(run.stream.classify(run.previous, slot) as Promise<{ kind: string, motion: number }>)
      if (this.run !== run) return
      kind = classified.kind
      motion = classified.motion
    }
    // the in-betweens of the previous pair go out before the pair changes
    this.generate(run, now, run.pacer.sourceFrame(now, { id: slot, ptsMs: pts, kind, motion }) as Request[])
    const pushed = run.costs.push(run.stream, slot, pts)
    this.generate(run, now, run.pacer.pairReady(now) as Request[])
    if (pushed.statsPending) await this.bundle.nudge.wrap(run.stream.stats() as Promise<unknown>)
    if (this.run !== run) return
    run.previous = slot
    run.recent.push(slot)
    while (run.recent.length > HISTORY) run.recent.shift()
  }

  private acquireOutput(run: Run, now: number, dueMs: number) {
    const free = run.outputFreeAt
    let out = free.findIndex(at => at <= now)
    if (out < 0) {
      if (free.length < MAX_OUTPUTS) {
        out = run.stream.addOutput()
        free[out] = 0
      } else {
        out = free.indexOf(Math.min(...free))
      }
    }
    free[out] = Math.max(now, dueMs) + OUTPUT_HOLD_MS
    return out
  }

  private generate(run: Run, now: number, requests: readonly Request[]) {
    for (const request of requests) {
      const out = this.acquireOutput(run, now, request.due_ms)
      if (run.costs.generate(run.stream, request, out)) {
        run.pacer.generated(now, request.id, out)
      } else {
        run.pacer.skipped(request.id)
        run.outputFreeAt[out] = 0
      }
    }
  }
}
