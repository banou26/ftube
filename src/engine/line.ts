// how long a line that gave no answer counts as one that has just been gone. After 90 s without it Chromium goes on for another 17
// to 55 s with the connections that fell silent, FTube's own among them (measured 2026-12-25)
const JUST_GONE_MS = 30_000

let heardAt = -Infinity
let goneAt = -Infinity
// Worker files can come from cache. Progress while a probe waits is useful on
// a slow connection, but a completed download must not suppress the next probe.
let fileProgress = 0
// what is asked for right as the browser is back online can still fail while the connection settles (a real drop, 2026-11-11)
globalThis.addEventListener?.('online', () => { goneAt = Date.now() })

const lifetime = new AbortController()
const { signal: left } = lifetime
let restored: Promise<void> | undefined
globalThis.window?.addEventListener?.('pagehide', event => {
  if (!event.persisted) return lifetime.abort()
  // The visibility change on the way into the Back cache can wake a pending retry.
  restored = new Promise(resolve => window.addEventListener('pageshow', () => {
    restored = undefined
    resolve()
  }, { once: true }))
})

// Worker startup also runs on Firefox 121 to 123, before AbortSignal.any.
const pageRequest = (timeout?: number) => {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = timeout === undefined ? undefined : setTimeout(abort, timeout)
  left.addEventListener('abort', abort)
  return {
    signal: controller.signal, abort,
    release() {
      clearTimeout(timer)
      left.removeEventListener('abort', abort)
    },
  }
}

/** Tells that something came over the line just now. */
export const noteLine = () => {
  heardAt = Date.now()
}

/** Whether the line gave no answer a moment ago, be it back since or not. */
export const lineWasGone = () => Date.now() - goneAt < JUST_GONE_MS

/** The same, and nothing came over it since. */
export const lineIsGone = () => lineWasGone() && heardAt < goneAt

/**
 * Whether something comes over the line: FTube's own address answers within `patienceMs`, with whatever. A line can go silent
 * without failing anything, and then no request ever ends.
 */
export const lineAnswers = async (patienceMs = 10_000) => {
  if (restored) await restored
  if (left.aborted) return false
  const askedAt = Date.now()
  if (!lineIsGone() && askedAt - heardAt < 1_000) return true
  const before = fileProgress
  const probe = pageRequest(patienceMs)
  try {
    // The service worker answers no HEAD. Without credentials it has a connection of its own in Chromium, which nothing else that
    // loads holds up: the longest answer over 400 kbit/s took 8 s there, and 58 s with them (measured 2026-12-25).
    const answered = navigator.onLine !== false
      && await fetch('/', { method: 'HEAD', cache: 'no-store', credentials: 'omit', signal: probe.signal }).then(() => true, () => false)
    if (answered) noteLine()
  } finally {
    probe.release()
  }
  // over a slow line the answer waits behind what comes for a video
  if (heardAt >= askedAt || fileProgress !== before) return true
  goneAt = Date.now()
  return false
}

/** Whether the line is why something failed or got no answer just now, which then says nothing of anything else. */
export const lineIsToBlame = async () => lineWasGone() || !await lineAnswers()

/**
 * Brings the file at `url`, into the browser's cache too, and asks for it again as long as the line is why it does not come. A
 * request over a line that fell silent never fails, nor does one over a connection that fell silent with it.
 */
export const bringFile = async (url: string, priority?: RequestPriority): Promise<Blob> => {
  if (restored) await restored
  left.throwIfAborted()
  const reading = pageRequest()
  // WebKit cancels the fetch before pagehide, sometimes seconds earlier. Only wait for a
  // kept page to draw again while it is visible. Background tabs can suspend animation frames.
  let resumed: Promise<void> | undefined
  const onBeforeUnload = () => {
    reading.abort()
    if (document.hidden) return
    resumed = new Promise(resolve => {
      const resume = () => {
        cancelAnimationFrame(frame)
        left.removeEventListener('abort', resume)
        document.removeEventListener('visibilitychange', resume)
        resolve()
      }
      const frame = requestAnimationFrame(resume)
      left.addEventListener('abort', resume)
      document.addEventListener('visibilitychange', resume)
    })
  }
  globalThis.window?.addEventListener?.('beforeunload', onBeforeUnload, { once: true })
  let cameAt = Date.now()
  const watch = setInterval(async () => {
    if (!reading.signal.aborted && Date.now() - cameAt >= 5_000 && await lineIsToBlame()) reading.abort()
  }, 5_000)
  try {
    const { signal } = reading
    const { ok, status, body, headers } = await fetch(url, { priority, signal })
    if (!ok) throw new Error(`${url} was answered with ${status}`)
    const parts: Uint8Array<ArrayBuffer>[] = []
    await body?.pipeTo(new WritableStream({
      write: (part) => {
        parts.push(part)
        cameAt = Date.now()
        fileProgress++
      },
    }), { signal })
    return new Blob(parts, { type: headers.get('content-type') ?? '' })
  } catch (error) {
    left.throwIfAborted()
    if (!reading.signal.aborted && !await lineIsToBlame()) throw error
    left.throwIfAborted()
    await new Promise((resolve) => { setTimeout(resolve, 1_000) })
    if (resumed) await resumed
    return bringFile(url, priority)
  } finally {
    reading.release()
    globalThis.window?.removeEventListener?.('beforeunload', onBeforeUnload)
    clearInterval(watch)
  }
}

/**
 * Starts the worker at `url` and hands it to `meet`, which answers once the worker does. One without its file stays dead and only
 * says `error`, so it is started again: a private window of Safari keeps no file, and asks for it once more here.
 */
export const startWorker = async <Met>(
  url: string, meet: (worker: Worker) => Promise<Met>, priority?: RequestPriority, tries = 3,
): Promise<Met> => {
  await bringFile(url, priority)
  if (restored) await restored
  left.throwIfAborted()
  const worker = new Worker(url, { type: 'module' })
  const lost = Promise.withResolvers<undefined>()
  const stop = () => lost.resolve(undefined)
  worker.addEventListener('error', stop, { once: true })
  left.addEventListener('abort', stop)
  let met: { answer: Met } | undefined
  try {
    met = await Promise.race([meet(worker).then(answer => ({ answer })), lost.promise])
  } finally {
    worker.removeEventListener('error', stop)
    left.removeEventListener('abort', stop)
    if (!met || left.aborted) worker.terminate()
  }
  left.throwIfAborted()
  if (met) return met.answer
  if (tries === 1) throw new Error(`${url} did not start`)
  await new Promise((resolve) => { setTimeout(resolve, 1_000) })
  return startWorker(url, meet, priority, tries - 1)
}

const SILENT_MS = 10_000

let silentSince: number | undefined

/** Passes on what FKN's servers are asked for, and notes whether anything comes back: a site's refusal is an answer too. */
export const throughFkn = async <Answer>(request: Promise<Answer>) => {
  silentSince ??= Date.now()
  const answer = await request
  silentSince = undefined
  return answer
}

const broughtAt = new Map<string, number>()

/** Headers tell us the line works. Only bytes of a segment count toward its player's progress. */
export const noteFkn = (sessionId?: string) => {
  noteLine()
  const now = Date.now()
  if (silentSince !== undefined) silentSince = now
  if (!sessionId) return
  // A long visit can open hundreds of previews. Discard old sessions when a new one starts.
  if (!broughtAt.has(sessionId)) {
    for (const [id, at] of broughtAt) if (now - at >= SILENT_MS) broughtAt.delete(id)
  }
  broughtAt.set(sessionId, now)
}

/** Whether a piece for this playback is on its way from there, however slowly. */
export const fknBrings = (sessionId = '') => Date.now() - (broughtAt.get(sessionId) ?? -Infinity) < SILENT_MS

/** Whether FKN's servers were asked for something a while ago and nothing came from them since. */
export const fknIsSilent = () => silentSince !== undefined && Date.now() - silentSince > SILENT_MS
