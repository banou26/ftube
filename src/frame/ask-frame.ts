import { keepOnSuccess } from '../keep-on-success'
import { FTUBE_SHARE_ORIGIN } from '../origins'
import { toResponse } from './lanes'

// it takes 0.1 to 0.2 s (measured 2026-12-25), and some seconds on a line that is slow and busy
const PAGE_MS = 8_000

/** Opens the page that `askThroughFrame` sends from, so that it is there for the first request. */
export const openAskPage = keepOnSuccess(() => {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.src = `${FTUBE_SHARE_ORIGIN}/__yt_engine__/ask`
  const comes = new Promise<Window>((resolve, reject) => {
    addEventListener('message', function hear({ source, data }) {
      if (source !== frame.contentWindow || data !== 'ftube-ask-ready') return
      removeEventListener('message', hear)
      resolve(frame.contentWindow!)
    })
    const fail = () => reject(new TypeError(`${frame.src} did not come`))
    setTimeout(fail, PAGE_MS)
    // offline, or where a network blocks that address: a frame tells nobody that its page failed
    fetch(frame.src, { mode: 'no-cors' }).catch(fail)
  })
  comes.catch(() => frame.remove())
  document.body.append(frame)
  return comes
})

/**
 * Sends an InnerTube POST from a page of youtube.fkn.app in a hidden frame, for a site that InnerTube does not answer
 * (`innertubeAnswers`). Through the relay YouTube would answer for the country of FKN's server. It fails as a fetch
 * does: with the signal's reason, else with a TypeError, also where that page does not come.
 */
export const askThroughFrame = (url: string, { body, signal }: RequestInit) => new Promise<Response>((resolve, reject) => {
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
  openAskPage().then(asker => asker.postMessage({ url, body }, FTUBE_SHARE_ORIGIN, [port2]), reject)
})
