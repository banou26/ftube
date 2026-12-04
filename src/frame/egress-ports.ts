import type { ExtFetchRequest, ExtFetchResponse, TransportRequest, TransportResponse } from '../engine/protocol'

/** The extension's fetch from the app realm: null when the extension is not exposed or cannot make the request. */
export type ExtEgressFetch = (url: string, options: TransportRequest, signal?: AbortSignal) => Promise<TransportResponse | null>

/** The engine's end of the app realm's extension fetch (platform.ts `openExtFetchPort`). */
export const createExtFetch = (port: MessagePort): ExtEgressFetch => {
  let requestId = 0
  const pending = new Map<number, { resolve(value: TransportResponse | null): void, reject(reason: unknown): void }>()
  port.addEventListener('message', (event) => {
    const message = event.data as ExtFetchResponse
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    if (message.error) request.reject(new Error(message.error))
    else request.resolve(message.response ?? null)
  })
  port.start()
  return (url, options, signal) => new Promise<TransportResponse | null>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const id = ++requestId
    pending.set(id, { resolve, reject })
    signal?.addEventListener('abort', () => {
      if (!pending.delete(id)) return
      port.postMessage({ type: 'cancel', id } satisfies ExtFetchRequest)
      reject(signal.reason)
    }, { once: true })
    // `options.body` is NOT transferred: the caller reuses this same options object on the relay or libcurl, and a transferred ArrayBuffer would reach it detached.
    port.postMessage({ type: 'fetch', id, url, options } satisfies ExtFetchRequest)
  })
}
