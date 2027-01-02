import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

beforeEach(() => { vi.resetModules() })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('knows of a line that is gone from the browser, from an error, and from an answer that does not come in time', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { lineAnswers } = await import('../../../src/engine/line')
  const ask = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 500 }))
  vi.stubGlobal('fetch', ask)
  vi.stubGlobal('navigator', { onLine: true })
  expect(await lineAnswers()).toBe(true)
  expect(ask).toHaveBeenCalledWith('/', expect.objectContaining({ method: 'HEAD', cache: 'no-store' }))

  vi.setSystemTime(Date.now() + 1_000)
  ask.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await lineAnswers()).toBe(false)

  ask.mockImplementationOnce((_url, { signal }) => new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)) }))
  expect(await lineAnswers(20)).toBe(false)

  ask.mockClear()
  vi.stubGlobal('navigator', { onLine: false })
  expect(await lineAnswers()).toBe(false)
  expect(ask).not.toHaveBeenCalled()
})

it('was gone for 30 s after a no, and is so no longer once something comes over it, which on a full line is answer enough', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
  const { lineAnswers, lineIsGone, lineIsToBlame, lineWasGone, noteLine } = await import('../../../src/engine/line')
  const ask = vi.fn(async (): Promise<Response> => new Response(null))
  vi.stubGlobal('fetch', ask)
  expect(await lineIsToBlame()).toBe(false)
  later(5_000)
  ask.mockRejectedValue(new TypeError('Failed to fetch'))
  expect(await lineIsToBlame()).toBe(true)
  expect([lineWasGone(), lineIsGone()]).toEqual([true, true])
  ask.mockClear()
  later(29_000)
  noteLine()
  expect([lineWasGone(), lineIsGone()]).toEqual([true, false])
  expect(await lineIsToBlame()).toBe(true)
  expect(ask).not.toHaveBeenCalled()
  later(1_000)
  expect([lineWasGone(), lineIsGone()]).toEqual([false, false])

  ask.mockImplementationOnce(async () => {
    noteLine()
    throw new DOMException('too late', 'TimeoutError')
  })
  expect(await lineAnswers()).toBe(true)
})

it('counts as gone for a moment after the browser says that it is back', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const browser = new EventTarget()
  vi.stubGlobal('addEventListener', browser.addEventListener.bind(browser))
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  const { lineAnswers, lineWasGone, noteLine } = await import('../../../src/engine/line')
  noteLine()
  expect(await lineAnswers()).toBe(true)
  expect(lineWasGone()).toBe(false)
  vi.setSystemTime(Date.now() + 500)
  browser.dispatchEvent(new Event('online'))
  expect(lineWasGone()).toBe(true)
  // what came before that says nothing of it
  expect(await lineAnswers()).toBe(false)
})

it('does not treat two cached worker files as a connection during consecutive playback retries', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { bringFile, lineIsToBlame, lineIsGone } = await import('../../../src/engine/line')
  const head = vi.fn().mockRejectedValue(new TypeError('Offline'))
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', (url: string) => url === '/' ? head() : Promise.resolve(new Response('code')))

  await bringFile('/page.worker.js')
  vi.setSystemTime(Date.now() + 175)
  const first = await lineIsToBlame()
  vi.setSystemTime(Date.now() + 110)
  await bringFile('/egress.worker.js')
  vi.setSystemTime(Date.now() + 895)
  const second = await lineIsToBlame()
  expect([first, second, lineIsGone()]).toEqual([true, true, true])
  expect(head).toHaveBeenCalledTimes(1)
})

it('still notices a file making progress while a slow connection check is pending', async () => {
  const { bringFile, lineAnswers } = await import('../../../src/engine/line')
  const pending = Promise.withResolvers<Response>()
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', (url: string) => url === '/' ? pending.promise : Promise.resolve(new Response('code')))
  const check = lineAnswers()
  await bringFile('/page.worker.js')
  pending.reject(new DOMException('too late', 'TimeoutError'))
  expect(await check).toBe(true)
})

it('has a file asked for again until it comes, after an error and after silence, and fails for one that it did not lose', async () => {
  vi.useFakeTimers()
  const { bringFile } = await import('../../../src/engine/line')
  let line: 'gone' | 'silent' | 'fine' = 'gone'
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string, { signal }: RequestInit) => {
    if (url !== '/') asked.push(url)
    if (line === 'silent' && url !== '/') await new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)) })
    if (line !== 'fine') throw new TypeError('Failed to fetch')
    return new Response('code', { status: url === '/missing.js' ? 404 : 200 })
  })
  const brought = vi.fn()
  const comes = bringFile('/worker.js').then(brought)
  await vi.advanceTimersByTimeAsync(5_000)
  expect(asked.length).toBeGreaterThan(3)

  line = 'silent'
  await vi.advanceTimersByTimeAsync(1_000)
  const before = asked.length
  await vi.advanceTimersByTimeAsync(3_000)
  expect(asked).toHaveLength(before)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(asked.length).toBeGreaterThan(before)
  expect(brought).not.toHaveBeenCalled()

  line = 'fine'
  await vi.advanceTimersByTimeAsync(7_000)
  await comes
  expect(brought).toHaveBeenCalledTimes(1)

  await vi.advanceTimersByTimeAsync(40_000)
  await expect(bringFile('/missing.js')).rejects.toThrow('/missing.js was answered with 404')
})

describe('a worker', () => {
  const started: string[] = []
  let ended = 0
  /** Starts workers whose file comes, or is lost, one after the other. */
  const workers = (...comes: boolean[]) => {
    started.length = ended = 0
    vi.stubGlobal('Worker', class extends EventTarget {
      constructor(url: string) {
        super()
        started.push(url)
        const event = comes.shift() ? 'message' : 'error'
        setTimeout(() => this.dispatchEvent(new Event(event)), 10)
      }

      terminate() { ended += 1 }
    })
  }
  const hello = (worker: Worker) => new Promise<string>((resolve) => { worker.addEventListener('message', () => resolve('hello')) })

  const pageTransitions = () => {
    const page = new EventTarget()
    vi.stubGlobal('window', page)
    return (type: 'pagehide' | 'pageshow' | 'beforeunload', persisted = false) =>
      page.dispatchEvent(Object.assign(new Event(type), { persisted }))
  }

  it('starts workers and checks the connection without AbortSignal.any', async () => {
    vi.stubGlobal('AbortSignal', { timeout: AbortSignal.timeout.bind(AbortSignal) })
    const { startWorker, lineAnswers } = await import('../../../src/engine/line')
    const ask = vi.fn(async () => new Response('code'))
    vi.stubGlobal('fetch', ask)
    vi.stubGlobal('navigator', { onLine: true })
    workers(true)
    await expect(lineAnswers()).resolves.toBe(true)
    await expect(startWorker('/worker.js', hello)).resolves.toBe('hello')
    expect(ask).toHaveBeenCalledTimes(2)
    expect(started).toEqual(['/worker.js'])
  })

  it.each(['closed', 'cancelled', 'restored', 'hidden', 'becomes hidden'])('handles a navigation that cancels fetch before pagehide (%s)', async result => {
    vi.useFakeTimers()
    const transition = pageTransitions()
    const document = Object.assign(new EventTarget(), { hidden: result === 'hidden' })
    vi.stubGlobal('document', document)
    let paint!: FrameRequestCallback
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { paint = callback })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const { startWorker } = await import('../../../src/engine/line')
    const file = Promise.withResolvers<Response>()
    const ask = vi.fn(async () => new Response('code')).mockImplementationOnce(() => file.promise)
    vi.stubGlobal('fetch', ask)
    workers(true)
    const answer = startWorker('/worker.js', hello).catch((error: unknown) => error)
    transition('beforeunload')
    file.reject(new TypeError('Load failed'))
    await vi.advanceTimersByTimeAsync(document.hidden ? 400 : 3_200)
    expect(ask).toHaveBeenCalledTimes(1)
    if (result === 'closed' || result === 'restored') transition('pagehide', result === 'restored')
    if (result === 'restored') {
      document.hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(50)
      expect(ask).toHaveBeenCalledTimes(1)
      document.hidden = false
      transition('pageshow', true)
    }
    if (result === 'cancelled' || result === 'restored') paint(3_200)
    if (result === 'becomes hidden') {
      document.hidden = true
      document.dispatchEvent(new Event('visibilitychange'))
    }
    await vi.advanceTimersByTimeAsync(2_000)
    if (result === 'closed') {
      expect(await answer).toMatchObject({ name: 'AbortError' })
      expect(ask).toHaveBeenCalledTimes(1)
      expect(started).toEqual([])
    } else {
      expect(ask).toHaveBeenCalledTimes(2)
      expect(started).toEqual(['/worker.js'])
      expect(await answer).toBe('hello')
    }
  })

  it.each(['cancelled', 'loaded'])('stops a worker download on departure even if it later reports %s', async result => {
    const transition = pageTransitions()
    const { startWorker } = await import('../../../src/engine/line')
    const file = Promise.withResolvers<Response>()
    const ask = vi.fn((url: string, _init: RequestInit) => url === '/' ? Promise.resolve(new Response()) : file.promise)
    vi.stubGlobal('fetch', ask)
    workers(true)
    const answer = startWorker('/worker.js', hello).catch((error: unknown) => error)
    transition('pagehide', false)
    if (result === 'cancelled') file.reject(new TypeError('Cancelled'))
    else file.resolve(new Response('code'))
    const error = await answer
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0]![1].signal?.aborted).toBe(true)
    expect(error).toMatchObject({ name: 'AbortError' })
    expect(started).toEqual([])
  })

  it('ends a pending connection check when the page closes', async () => {
    vi.useFakeTimers()
    const transition = pageTransitions()
    const { startWorker } = await import('../../../src/engine/line')
    const head = Promise.withResolvers<Response>()
    const ask = vi.fn((url: string, _init: RequestInit) => url === '/' ? head.promise : Promise.reject(new TypeError('Offline')))
    vi.stubGlobal('fetch', ask)
    const answer = startWorker('/worker.js', hello).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(1)
    expect(ask).toHaveBeenLastCalledWith('/', expect.objectContaining({ method: 'HEAD' }))
    transition('pagehide', false)
    head.reject(new TypeError('Cancelled'))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(ask).toHaveBeenCalledTimes(2)
    expect(ask.mock.calls[1]![1].signal?.aborted).toBe(true)
    expect(await answer).toMatchObject({ name: 'AbortError' })
  })

  it.each([1, 20])('stops on departure during startup or the retry delay (%i ms)', async delay => {
    vi.useFakeTimers()
    const transition = pageTransitions()
    const { startWorker } = await import('../../../src/engine/line')
    const ask = vi.fn(async () => new Response('code'))
    vi.stubGlobal('fetch', ask)
    workers(delay < 10, true)
    const answer = startWorker('/worker.js', hello).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(delay)
    expect(started).toHaveLength(1)
    transition('pagehide', false)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await answer).toMatchObject({ name: 'AbortError' })
    expect(ask).toHaveBeenCalledTimes(1)
    expect([started.length, ended]).toEqual([1, 1])
  })

  it('holds a completed file and a new connection check until Back restores the page', async () => {
    vi.useFakeTimers()
    const transition = pageTransitions()
    const { lineAnswers, startWorker } = await import('../../../src/engine/line')
    const file = Promise.withResolvers<Response>()
    const ask = vi.fn(async () => new Response()).mockImplementationOnce(() => file.promise)
    vi.stubGlobal('fetch', ask)
    vi.stubGlobal('navigator', { onLine: true })
    workers(true)
    const answer = startWorker('/worker.js', hello)
    transition('pagehide', true)
    file.resolve(new Response('code'))
    const check = lineAnswers()
    await vi.advanceTimersByTimeAsync(100)
    expect(started).toEqual([])
    expect(ask).toHaveBeenCalledTimes(1)
    transition('pageshow', true)
    await vi.advanceTimersByTimeAsync(100)
    expect(await check).toBe(true)
    expect(await answer).toBe('hello')
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('can recover a lost download after Back restores the page', async () => {
    vi.useFakeTimers()
    const transition = pageTransitions()
    const { startWorker } = await import('../../../src/engine/line')
    const file = Promise.withResolvers<Response>()
    const ask = vi.fn(async () => new Response('code'))
      .mockImplementationOnce(() => file.promise)
      .mockRejectedValueOnce(new TypeError('Offline'))
    vi.stubGlobal('fetch', ask)
    workers(true)
    const answer = startWorker('/worker.js', hello)
    transition('pagehide', true)
    transition('pageshow', true)
    file.reject(new TypeError('Offline'))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await answer).toBe('hello')
    expect(ask).toHaveBeenCalledTimes(3)
    expect([started.length, ended]).toEqual([1, 0])
  })

  it('is started again where its file was lost after it had come, as in a private window of Safari', async () => {
    vi.useFakeTimers()
    const { startWorker } = await import('../../../src/engine/line')
    let gone = false
    vi.stubGlobal('fetch', async () => {
      if (gone) throw new TypeError('Failed to fetch')
      return new Response('code')
    })
    workers(false, true)
    const answers = startWorker('/worker.js', hello)
    await vi.advanceTimersByTimeAsync(5)
    gone = true
    await vi.advanceTimersByTimeAsync(20_000)
    expect(started).toHaveLength(1)
    gone = false
    await vi.advanceTimersByTimeAsync(2_000)
    expect(await answers).toBe('hello')
    expect([started, ended]).toEqual([['/worker.js', '/worker.js'], 1])
  })

  it('that never starts is given up after three tries', async () => {
    vi.useFakeTimers()
    const { startWorker } = await import('../../../src/engine/line')
    vi.stubGlobal('fetch', async () => new Response('code'))
    workers()
    const refused = expect(startWorker('/worker.js', hello)).rejects.toThrow('/worker.js did not start')
    await vi.advanceTimersByTimeAsync(5_000)
    await refused
    expect([started.length, ended]).toEqual([3, 3])
  })

  it('that answers with a no is not started again', async () => {
    const { startWorker } = await import('../../../src/engine/line')
    vi.stubGlobal('fetch', async () => new Response('code'))
    workers(true)
    await expect(startWorker('/worker.js', () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect([started.length, ended]).toEqual([1, 1])
  })
})

it('leaves a file alone that comes late over a line that answers', async () => {
  vi.useFakeTimers()
  const { bringFile } = await import('../../../src/engine/line')
  const asked: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    if (url !== '/') await new Promise((resolve) => { setTimeout(resolve, 28_000) })
    return new Response('code')
  })
  const comes = bringFile('/worker.js')
  await vi.advanceTimersByTimeAsync(28_000)
  await comes
  expect(asked.filter(url => url === '/worker.js')).toHaveLength(1)
})

it('knows that a piece for one playback is on its way for 10 s after the last bit of it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const { fknBrings, noteFkn } = await import('../../../src/engine/line')
  noteFkn('a preview')
  expect(fknBrings('the video')).toBe(false)
  expect(fknBrings()).toBe(false)
  noteFkn('the video')
  vi.setSystemTime(Date.now() + 9_999)
  expect(fknBrings('the video')).toBe(true)
  vi.setSystemTime(Date.now() + 1)
  expect(fknBrings('the video')).toBe(false)
})

it('knows that FKN\'s servers are silent once they were asked for 10 s and answered nothing since, by whatever a site says', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
  const { fknIsSilent, throughFkn } = await import('../../../src/engine/line')
  later(60_000)
  expect(fknIsSilent()).toBe(false)
  await expect(throughFkn(Promise.reject(new Error('no route')))).rejects.toThrow('no route')
  expect(fknIsSilent()).toBe(false)
  later(8_000)
  await expect(throughFkn(Promise.reject(new Error('no route')))).rejects.toThrow('no route')
  later(2_001)
  expect(fknIsSilent()).toBe(true)
  expect(await throughFkn(Promise.resolve({ status: 403 }))).toEqual({ status: 403 })
  expect(fknIsSilent()).toBe(false)
  later(60_000)
  expect(fknIsSilent()).toBe(false)
  void throughFkn(new Promise(() => {}))
  later(10_001)
  expect(fknIsSilent()).toBe(true)
})
