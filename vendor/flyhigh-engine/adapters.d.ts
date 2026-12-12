// Types for adapters.js, which FlyHigh Engine ships without them. Only what FTube calls is typed.
import type { FhStream } from './flyhigh_web'

export declare const FIREFOX: boolean

export declare function pacerDefaults(): Record<string, unknown>

export declare class ReadbackNudge {
  constructor(device: GPUDevice, enabled?: boolean)
  wrap<T>(promise: Promise<T>): Promise<T>
}

export declare function warmUp(device: GPUDevice, sessionOrStream: FhStream): Promise<void>

export declare class VideoSource {
  constructor(device: GPUDevice, stream: FhStream)
  path: 'copy' | 'external' | 'canvas'
  write(slot: number, video: HTMLVideoElement): void
}

export declare class CanvasPresenter {
  constructor(device: GPUDevice, canvas: HTMLCanvasElement, stream: FhStream)
  present(frame: { source: number } | { output: number }): void
}

export declare class CostSampler {
  constructor(pacer: { costSample(now: number, stage: string, ms: number): boolean, wantsPair?(): boolean }, nudge: ReadbackNudge, every?: number)
  push(stream: FhStream, slot: number, pts: number): { ready: boolean, baseSlot: number, statsPending: boolean }
  generate(stream: FhStream, request: { t: number, probe?: boolean }, out: number): boolean
}
