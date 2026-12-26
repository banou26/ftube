import type { WorkerApi } from './worker/yoga'

import { expose } from 'osra'

import { startWorker } from './engine/line'
import { keepOnSuccess } from './keep-on-success'
import { awaitAnswer } from './perf'
import { sourceApi } from './sources/runtime'
import workerUrl from './worker/index?worker&url'

// Chrome asks for a worker's file after everything else, also after what is only fetched ahead: on a 2 Mbit/s line it came 6 to 10 s
// later than the page that waited for it (measured 2026-12-25). With `high` it comes with the page's own code.
const connect = keepOnSuccess(() => startWorker(workerUrl, (worker) => {
  void expose(sourceApi, { key: 'source', transport: worker })
  return expose<WorkerApi>({}, { key: 'graphql', transport: worker })
}, 'high'))

// No top-level await: the handshake must not delay first render or the engine frame boot
void connect().catch(() => {})

export const handleRequest = async (
  ...args: Parameters<WorkerApi['handleRequest']>
): Promise<Awaited<ReturnType<WorkerApi['handleRequest']>>> => {
  const answered = awaitAnswer()
  try {
    return await (await connect()).handleRequest(...args)
  } finally {
    answered()
  }
}
