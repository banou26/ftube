import type { TransportRequest, TransportResponse } from '../engine/protocol'

import { answerFromDevice } from './realm'

/** Direct in-realm fetch handler used by the engine frame to bypass a redundant local MessageChannel hop. */
export type DirectEgressHandler = (
  url: string,
  options: TransportRequest,
  signal?: AbortSignal,
) => Promise<TransportResponse>

let currentHandler: DirectEgressHandler | undefined
let resolveHandler: (handler: DirectEgressHandler) => void = () => {}
const handlerReady = new Promise<DirectEgressHandler>((resolve) => {
  resolveHandler = resolve
})

let leave: () => Promise<boolean> = async () => false

/** Connects the media lane directly to an in-realm handler without posting through a local MessagePort. */
export const connectDirectEgress = (handler: DirectEgressHandler, leaves: typeof leave) => {
  currentHandler = handler
  leave = leaves
  resolveHandler(handler)
}

/** Has the media lane go by another of FKN's servers from now on. False where it goes by none. */
export const leaveServer = () => leave().catch(() => false)

const abortReason = (signal?: AbortSignal) => signal?.reason ?? new DOMException('The operation was aborted', 'AbortError')

const wrapResponse = (
  response: TransportResponse,
  onCancel: (reason: unknown) => void,
  signal: AbortSignal | undefined,
  onAbort: () => void,
): { response: Response, abortStream?: (reason: unknown) => void } => {
  if (!response.body) {
    signal?.removeEventListener('abort', onAbort)
    return {
      response: new Response(null, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      }),
    }
  }
  const responseBody = response.body.getReader()
  let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined
  let aborted = false
  const finish = () => {
    signal?.removeEventListener('abort', onAbort)
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      bodyController = controller
    },
    async pull(controller) {
      try {
        const chunk = await responseBody.read()
        if (aborted) return
        if (chunk.done) {
          finish()
          controller.close()
        } else {
          // Chunks crossing the extension/worker boundary are already fresh Uint8Arrays owned by this realm.
          controller.enqueue(chunk.value)
        }
      } catch (error) {
        finish()
        if (!aborted) controller.error(error)
      }
    },
    async cancel(reason) {
      aborted = true
      finish()
      onCancel(reason)
      await responseBody.cancel(reason).catch(() => {})
    },
  })
  return {
    response: new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    }),
    abortStream: (reason: unknown) => {
      aborted = true
      finish()
      bodyController?.error(reason)
      void responseBody.cancel(reason).catch(() => {})
    },
  }
}

export const egressFetch = async (
  url: string,
  options: TransportRequest,
  signal?: AbortSignal,
) => {
  const handler = currentHandler ?? await handlerReady
  if (signal?.aborted) throw abortReason(signal)
  const localAbort = new AbortController()
  const control: { abortStream?: (reason: unknown) => void } = {}
  const onAbort = () => {
    const reason = abortReason(signal)
    localAbort.abort(reason)
    control.abortStream?.(reason)
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  let raw: TransportResponse
  try {
    raw = await handler(url, options, localAbort.signal)
  } catch (error) {
    signal?.removeEventListener('abort', onAbort)
    throw error
  }
  if (signal?.aborted) {
    const reason = abortReason(signal)
    signal.removeEventListener('abort', onAbort)
    localAbort.abort(reason)
    void raw.body?.cancel(reason).catch(() => {})
    throw reason
  }
  const wrapped = wrapResponse(raw, (reason) => localAbort.abort(reason), signal, onAbort)
  if (raw.fromDevice !== undefined) answerFromDevice.set(wrapped.response, raw.fromDevice)
  control.abortStream = wrapped.abortStream
  return wrapped.response
}
