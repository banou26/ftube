import { toResponse } from './lanes'

/*
 * InnerTube answers a page only where its address holds "youtube", or where it has none, as this one, which its sandbox
 * takes the origin from (`Origin: null`: each kind of request FTube makes, measured 2026-12-25).
 */
const PAGE = `<!doctype html><script>
  onmessage = async ({ source, data, ports }) => {
    // FKN also sends package startup messages to frames on this page.
    if (source !== parent || !Array.isArray(data) || data.length !== 2 || ports.length !== 1) return
    const [url, init] = data
    if (typeof url !== 'string' || !init || typeof init !== 'object' || Array.isArray(init)) return
    const [port] = ports
    const stopped = new AbortController()
    port.onmessage = () => stopped.abort()
    try {
      const response = await fetch(url, { ...init, referrerPolicy: 'no-referrer', signal: stopped.signal })
      const body = await response.arrayBuffer()
      port.postMessage({ status: response.status, statusText: response.statusText, headers: [...response.headers], body }, [body])
    } catch (error) {
      port.postMessage({ failed: String(error) })
    }
  }
</script>`

let asker: Promise<Window> | undefined

/** Opens the frame that `askThroughFrame` sends from, so that it is there for the first request. */
export const openAskFrame = () => asker ??= new Promise<Window>((resolve) => {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.sandbox.add('allow-scripts')
  frame.srcdoc = PAGE
  frame.onload = () => resolve(frame.contentWindow!)
  document.body.append(frame)
})

/**
 * Sends an InnerTube POST from a hidden frame, for a site that InnerTube does not answer itself. Through the relay
 * YouTube would answer for the country of FKN's server. It fails as a fetch does: with the signal's reason, else with a
 * TypeError.
 */
export const askThroughFrame = (url: string, { signal, ...init }: RequestInit) => new Promise<Response>((resolve, reject) => {
  signal?.throwIfAborted()
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = ({ data }) => {
    port1.close()
    if (data.failed) reject(new TypeError(data.failed))
    else resolve(toResponse(data))
  }
  signal?.addEventListener('abort', () => {
    port1.postMessage('stop')
    reject(signal.reason)
  }, { once: true })
  void openAskFrame().then(frame => frame.postMessage([url, init], '*', [port2]))
})
