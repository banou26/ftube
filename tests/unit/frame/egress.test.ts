import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

describe('direct frame egress', () => {
  afterEach(() => {
    vi.resetModules()
  })

  it('streams chunks directly without copying via Uint8Array.from and forwards aborts', async () => {
    const { connectDirectEgress, egressFetch } = await import('../../../src/frame/egress')
    const chunk = new Uint8Array([1, 2, 3, 4])
    let cancelled = false
    let handlerSignal!: AbortSignal

    connectDirectEgress(async (_url, _options, signal) => {
      handlerSignal = signal!
      return {
        status: 200,
        statusText: 'OK',
        headers: [['content-type', 'application/octet-stream']],
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(chunk)
          },
          cancel() {
            cancelled = true
          },
        }),
      }
    }, async () => false)

    const controller = new AbortController()
    const response = await egressFetch('https://rr1---sn.googlevideo.com/videoplayback', { method: 'POST', body: null }, controller.signal)
    const reader = response.body!.getReader()
    const first = await reader.read()
    expect(first.done).toBe(false)
    expect(first.value).toBe(chunk)
    expect(handlerSignal.aborted).toBe(false)

    controller.abort(new DOMException('aborted', 'AbortError'))
    expect(handlerSignal.aborted).toBe(true)
    await vi.waitFor(() => expect(cancelled).toBe(true))
  })
})
