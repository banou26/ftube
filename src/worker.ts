import type { WorkerApi } from './worker/yoga'

import { expose } from 'osra'

import { awaitAnswer } from './perf'
import { sourceApi } from './sources/runtime'
import workerUrl from './worker/index?worker&url'

// Chrome asks for a worker's file after everything else, also after what is only fetched ahead: on a 2 Mbit/s line it came
// 6 to 10 s later than the page that waited for it (measured 2026-12-25). This request brings it with the page's own code
void fetch(workerUrl, { priority: 'high' }).catch(() => {})
const worker = new Worker(workerUrl, { type: 'module' })

void expose(sourceApi, {
  key: 'source',
  transport: worker,
})

// No top-level await: the handshake must not delay first render or the engine frame boot
const workerApi = expose<WorkerApi>({}, {
  key: 'graphql',
  transport: worker,
})

export const handleRequest = async (
  ...args: Parameters<WorkerApi['handleRequest']>
): Promise<Awaited<ReturnType<WorkerApi['handleRequest']>>> => {
  const answered = awaitAnswer()
  try {
    return await (await workerApi).handleRequest(...args)
  } finally {
    answered()
  }
}
