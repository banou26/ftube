import { CANNOT_START } from '../frame/protocol'
import { lineAnswers, lineWasGone } from './line'
import { startedSlowly } from './slow-start'

// over a normal line it speaks 1 to 3 s after the page began
const SILENT_MS = 3_000
// a page that works speaks within 30 ms of its load, and @fkn/lib loads one again that said nothing for so long
const SILENT_LOAD_MS = 5_000
const ASK_MS = 20_000
const GIVE_UP_MS = 30_000

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

/**
 * Waits for the first word of FKN's page in `frame`, and fails with CANNOT_START once it is known that it never comes:
 *
 * - The browser refuses a request for it, while FTube's own address answers. Asked after 3 s of silence, since the frame does not
 *   tell: Chromium fires `load` for a page that is kept away, Firefox and WebKit fire none (measured 2026-12-25).
 * - It loaded twice and said nothing, as where the browser lets it read no IndexedDB.
 * - Nothing of it in 30 s, over a line that answers and is none of the slow ones, where it can take that long.
 *
 * While the line is gone nothing is known. Once it is back the page is loaded anew at once: @fkn/lib does that too, but ever
 * more rarely. Asked again after it failed, it loads the page anew as well, since FKN may be let through by then.
 */
export const watchBroker = (frame: HTMLIFrameElement) => {
  const { src } = frame
  const { origin } = new URL(src)
  let since = Date.now()
  let heard = false
  let failed = false
  let silentLoads = 0
  let silence: ReturnType<typeof setTimeout> | undefined
  let waiting: Promise<boolean> | undefined
  let settle = (_never: boolean) => {}

  const listen = (event: MessageEvent) => {
    // FKN has other frames in the page, which can speak where this one cannot
    if (event.source !== frame.contentWindow || event.origin !== origin) return
    window.removeEventListener('message', listen)
    heard = true
    settle(false)
  }
  window.addEventListener('message', listen)
  frame.addEventListener('load', () => {
    clearTimeout(silence)
    silence = setTimeout(async () => {
      // Chromium fires `load` for a page that failed over a dead line too
      if (heard || !await lineAnswers()) return
      silentLoads += 1
      if (silentLoads > 1) settle(true)
    }, SILENT_LOAD_MS)
  })

  const isRefused = () => fetch(src, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(ASK_MS) })
    .then(() => false, (error: Error) => error.name === 'TypeError')

  const loadAnew = (silent: number) => {
    clearTimeout(silence)
    silentLoads = silent
    frame.contentWindow?.location.replace(src)
  }

  const neverComes = async (): Promise<boolean> => {
    await pause(since + SILENT_MS - Date.now())
    if (heard) return false
    const late = pause(GIVE_UP_MS - SILENT_MS)
    if (await isRefused()) {
      // twice, since a line that has just come back can refuse one
      if (await lineAnswers() && await isRefused()) return true
    } else {
      await late
      if (heard || startedSlowly()) return false
      if (!lineWasGone() && await lineAnswers(1_000)) return true
    }
    while (!heard && !await lineAnswers()) await pause(1_000)
    if (heard) return false
    since = Date.now()
    loadAnew(0)
    return neverComes()
  }

  return async () => {
    if (heard) return
    if (failed) {
      failed = false
      loadAnew(1)
    }
    waiting ??= new Promise<boolean>((resolve) => {
      settle = resolve
      if (silentLoads > 1) resolve(true)
      else void neverComes().then(resolve)
    }).finally(() => { waiting = undefined })
    if (!await waiting) return
    failed = true
    throw new Error(CANNOT_START)
  }
}
