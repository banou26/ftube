import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const answers: ((value: unknown) => void)[] = []
const refusals: ((error: Error) => void)[] = []
const handle = vi.fn(() => new Promise((resolve, reject) => {
  answers.push(resolve)
  refusals.push(reject)
}))
// one whose file was lost never answers
const lost = new Set<unknown>()
vi.mock('osra', () => ({ expose: (_: unknown, { transport }: { transport: unknown }) => lost.has(transport) ? new Promise(() => {}) : Promise.resolve({ handleRequest: handle }) }))
vi.mock('../../src/sources/runtime', () => ({ sourceApi: {} }))

const steps: string[] = []
const fetchFile = vi.fn(async (url: string, init: RequestInit) => {
  steps.push(`${init.priority}: ${url}`)
  return new Response()
})

describe("the page's requests", () => {
  beforeEach(() => {
    vi.resetModules()
    answers.length = 0
    refusals.length = 0
    steps.length = 0
    vi.stubGlobal('fetch', fetchFile)
    vi.stubGlobal('Worker', class extends EventTarget {
      constructor(url: string) {
        super()
        steps.push(`worker: ${url}`)
      }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("have their worker's file brought with the page's own code, and the worker started once it is there", async () => {
    let arrive = () => {}
    fetchFile.mockImplementationOnce(async (url, { priority }) => {
      steps.push(`${priority}: ${url}`)
      await new Promise<void>((resolve) => { arrive = resolve })
      return new Response()
    })
    await import('../../src/worker')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(steps).toEqual([expect.stringMatching(/^high: .*worker/)])
    arrive()
    await vi.waitFor(() => expect(steps).toHaveLength(2))
    expect(steps[1]).toBe(steps[0]!.replace('high', 'worker'))
  })

  it('ask for the file anew after one that did not come', async () => {
    let refuse = () => {}
    fetchFile.mockImplementationOnce(() => new Promise((resolve) => { refuse = () => resolve(new Response(null, { status: 404 })) }))
    const { handleRequest } = await import('../../src/worker')
    const refused = handleRequest('http://yt-client.local/graphql')
    refuse()
    await expect(refused).rejects.toThrow('404')
    expect(steps.filter((step) => step.startsWith('worker'))).toEqual([])
    const session = handleRequest('http://yt-client.local/graphql')
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    answers[0]!('nobody')
    expect(await session).toBe('nobody')
  })

  it('go to another worker where the first one\'s file was lost as it started', async () => {
    let made = 0
    vi.stubGlobal('Worker', class extends EventTarget {
      constructor() {
        super()
        if (made++) return
        lost.add(this)
        setTimeout(() => this.dispatchEvent(new Event('error')))
      }

      terminate() {}
    })
    const { handleRequest } = await import('../../src/worker')
    const session = handleRequest('http://yt-client.local/graphql')
    await vi.waitFor(() => expect(answers).toHaveLength(1), { timeout: 5_000 })
    answers[0]!('nobody')
    expect(await session).toBe('nobody')
    expect(made).toBe(2)
  })

  it('are answered once none is still on its way, nor the code of a page that will ask, also by a refusal', async () => {
    const { awaitAnswer, onStartupMilestone } = await import('../../src/perf')
    const { handleRequest } = await import('../../src/worker')
    const answered = vi.fn()
    onStartupMilestone('answered', answered)
    vi.useFakeTimers()
    const codeIsThere = awaitAnswer()
    const session = handleRequest('http://yt-client.local/graphql')
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    answers[0]!('nobody')
    expect(await session).toBe('nobody')
    vi.advanceTimersByTime(5_000)
    expect(answered).not.toHaveBeenCalled()

    // a search asks only once it knows who is signed in
    codeIsThere()
    vi.advanceTimersByTime(200)
    const search = handleRequest('http://yt-client.local/graphql').catch(() => 'refused')
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    vi.advanceTimersByTime(5_000)
    expect(answered).not.toHaveBeenCalled()
    refusals[1]!(new Error('no answer'))
    expect(await search).toBe('refused')
    expect(answered).not.toHaveBeenCalled()
    vi.advanceTimersByTime(500)
    expect(answered).toHaveBeenCalledOnce()
  })
})
