import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const answers: ((value: unknown) => void)[] = []
const refusals: ((error: Error) => void)[] = []
const handle = vi.fn(() => new Promise((resolve, reject) => {
  answers.push(resolve)
  refusals.push(reject)
}))
vi.mock('osra', () => ({ expose: async () => ({ handleRequest: handle }) }))
vi.mock('../../src/sources/runtime', () => ({ sourceApi: {} }))

const steps: string[] = []

describe("the page's requests", () => {
  beforeEach(() => {
    vi.resetModules()
    answers.length = 0
    refusals.length = 0
    steps.length = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      steps.push(`${init.priority}: ${url}`)
      return new Response()
    }))
    vi.stubGlobal('Worker', class {
      constructor(url: string) { steps.push(`worker: ${url}`) }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("have their worker's file brought with the page's own code", async () => {
    await import('../../src/worker')
    const [asked, worker] = steps
    expect(asked).toMatch(/^high: .*worker/)
    expect(worker).toBe(asked!.replace('high', 'worker'))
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
