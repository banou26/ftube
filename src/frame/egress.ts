import type { FrameEgressRequest, FrameEgressResponse } from './protocol'

type EgressResponsePayload = Extract<FrameEgressResponse, { response: unknown }>['response']

/** Direct in-realm fetch handler used by the engine frame to bypass a redundant local MessageChannel hop. */
export type DirectEgressHandler = (
  url: string,
  options: Extract<FrameEgressRequest, { type: 'fetch' }>['options'],
  signal?: AbortSignal,
) => Promise<EgressResponsePayload>

type EgressBackend =
  | { kind: 'port', port: MessagePort }
  | { kind: 'direct', handler: DirectEgressHandler }

let resolveBackend: (backend: EgressBackend) => void = () => {}
const backendReady = new Promise<EgressBackend>((resolve) => {
  resolveBackend = resolve
})
const pending = new Map<number, {
  resolve(response: EgressResponsePayload): void
  reject(error: unknown): void
}>()
let requestId = 0

/** Connects the media lane to the port egress-ports.ts serves; `egressFetch` waits for it. */
export const connectEgress = (port: MessagePort) => {
  port.addEventListener('message', (event) => {
    const message = event.data as FrameEgressResponse
    const request = pending.get(message.id)
    if (!request) {
      void message.response?.body?.cancel()
      return
    }
    pending.delete(message.id)
    if (message.error) request.reject(new Error(message.error))
    else request.resolve(message.response!)
  })
  port.start()
  resolveBackend({ kind: 'port', port })
}

/** Connects the media lane directly to an in-realm handler without posting through a local MessagePort. */
export const connectDirectEgress = (handler: DirectEgressHandler) => {
  resolveBackend({ kind: 'direct', handler })
}

const abortReason = (signal?: AbortSignal) => signal?.reason ?? new DOMException('The operation was aborted', 'AbortError')

const wrapResponse = (
  response: EgressResponsePayload,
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
  options: Extract<FrameEgressRequest, { type: 'fetch' }>['options'],
  signal?: AbortSignal,
) => {
  const backend = await backendReady
  if (signal?.aborted) throw abortReason(signal)
  if (backend.kind === 'direct') {
    const localAbort = new AbortController()
    const control: { abortStream?: (reason: unknown) => void } = {}
    const onAbort = () => {
      const reason = abortReason(signal)
      localAbort.abort(reason)
      control.abortStream?.(reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    let raw: EgressResponsePayload
    try {
      raw = await backend.handler(url, options, localAbort.signal)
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
    control.abortStream = wrapped.abortStream
    return wrapped.response
  }

  const port = backend.port
  const id = ++requestId
  const control: { abortStream?: (reason: unknown) => void } = {}
  let aborted = false
  const cancel = () => {
    if (aborted) return
    aborted = true
    const reason = abortReason(signal)
    port.postMessage({ type: 'cancel', id } satisfies FrameEgressRequest)
    const request = pending.get(id)
    pending.delete(id)
    request?.reject(reason)
    control.abortStream?.(reason)
  }
  signal?.addEventListener('abort', cancel, { once: true })
  const response = await new Promise<EgressResponsePayload>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    const message = { type: 'fetch', id, url, options } satisfies FrameEgressRequest
    port.postMessage(message, options.body ? [options.body] : [])
  })
  if (signal?.aborted) {
    cancel()
    throw abortReason(signal)
  }
  const wrapped = wrapResponse(
    response,
    () => {
      if (!aborted) {
        aborted = true
        port.postMessage({ type: 'cancel', id } satisfies FrameEgressRequest)
      }
    },
    signal,
    cancel,
  )
  control.abortStream = wrapped.abortStream
  return wrapped.response
}
