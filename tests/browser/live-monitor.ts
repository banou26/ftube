import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'

type Start = { engineLoads: number, openPlayback: number }

type FrameApiLog = Start & {
  firstStream?: Start
  selectedVideoKeys: string[]
  videoKeys: string[]
  chatAnswers: number[]
}

declare global {
  interface Window { frameApiLog?: FrameApiLog }
}

export const installFrameApiMonitor = (page: Page) => installEngineHook(page, () => {
  const log: FrameApiLog = { engineLoads: 0, openPlayback: 0, selectedVideoKeys: [], videoKeys: [], chatAnswers: [] }
  window.frameApiLog = log
  const generations = new Set<number>()
  return {
    call: async ({ method, args, generation, next }) => {
      generations.add(generation)
      log.engineLoads = generations.size
      const opening = method === 'openPlayback'
        ? { engineLoads: log.engineLoads, openPlayback: ++log.openPlayback }
        : undefined
      const segment = method === 'requestSegment' ? (args[0] as { track?: string, kind?: string, formatKey?: string } | undefined) : undefined
      if (segment?.track === 'video' && segment.kind === 'media' && segment.formatKey) log.videoKeys.push(segment.formatKey)
      const result = await next(...args) as { selectedVideoKey?: string } | undefined
      if (opening && result?.selectedVideoKey) {
        log.firstStream ??= opening
        log.selectedVideoKeys.push(result.selectedVideoKey)
      }
      if (method === 'liveChat') log.chatAnswers.push(Date.now())
      return result
    },
  }
})

export const frameApiLog = (page: Page) => page.evaluate(() => window.frameApiLog!)
