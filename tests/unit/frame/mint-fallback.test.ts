import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { AGENT_REPLACED, AGENT_UNAVAILABLE } from '../../../src/engine/agent-host'
import { GLOBAL_NAME, INTERPRETER, PROGRAM } from '../engine/agent-fakes'
import { streamed, watchPage } from './watch-page-fakes'

const egress = vi.hoisted(() => ({ egressFetch: vi.fn() }))
vi.mock('../../../src/frame/egress', () => egress)

type Request = { id: number, method: string, args: unknown[] }
type Reply = { result?: unknown, error?: string } | undefined

const endpoint = (url: string) => {
  if (url.includes('interpreter.js')) return 'interpreter'
  if (url.includes('GenerateIT')) return 'GenerateIT'
  return url
}

// Google as the frame's egress answers the attestation calls
const answerEgress = (url: string) => {
  const name = endpoint(url)
  if (name === 'interpreter') return new Response(INTERPRETER)
  if (name === 'GenerateIT') return new Response(JSON.stringify(['aXQ=', 3_600, null, 'fallback']))
  return new Response(null, { status: 404 })
}

// the engine frame: its storage, and its fetch of watch pages, each with an EVENT_ID of its own; it runs no VM, so a
// script element that ran BotGuard's interpreter here would show in `scripts`
// signed in, where a session takes YouTube's first answer
const installRealm = ({ challenge = true, signedIn = true } = {}) => {
  const storage = new Map<string, string>(signedIn ? [['yt-client:signed-in', '1']] : [])
  const scripts: string[] = []
  const watched: string[] = []
  vi.stubGlobal('window', {})
  vi.stubGlobal('fetch', async (url: string) => {
    watched.push(url)
    return streamed([watchPage({ eventId: `event-${watched.length}`, challenge })])
  })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
    removeItem: (key: string) => { storage.delete(key) },
  })
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
    createElement: () => ({ textContent: '', remove: () => {} }),
    head: { appendChild: (element: { textContent: string }) => { scripts.push(element.textContent) } },
  })
  return { scripts, watched }
}

// the frame's read of a watch page, which offers its challenge to the next session
const readWatchPage = async (videoId = 'video-1') => {
  const { fetchPlayerResponse } = await import('../../../src/frame/watch-page')
  await fetchPlayerResponse(videoId)
}

// the app realm's end of the agent bridge, answering as a test case says the FKN page does
const connectAgent = async (answer: (request: Request) => Reply) => {
  const channel = new MessageChannel()
  const requests: string[] = []
  const creates: unknown[] = []
  const reports: unknown[] = []
  const cancels: number[] = []
  channel.port2.addEventListener('message', (event) => {
    const message = event.data as Request | { type: 'report' } | { type: 'cancel', id: number }
    if ('type' in message) {
      if (message.type === 'cancel') cancels.push(message.id)
      else reports.push(message)
      return
    }
    requests.push(message.method)
    if (message.method === 'create') creates.push(message.args[0])
    const reply = answer(message)
    if (reply) channel.port2.postMessage({ id: message.id, ...reply })
  })
  channel.port2.start()
  const { connectAgent: connect } = await import('../../../src/frame/agent')
  connect(channel.port1)
  const reply = (id: number, answer: NonNullable<Reply>) => channel.port2.postMessage({ id, ...answer })
  return { requests, creates, reports, cancels, reply, close: () => { channel.port1.close(); channel.port2.close() } }
}

// the FKN page's VM, numbering its sessions from 1, each minting tokens of its own
const sessionAgent = async () => {
  let created = 0
  const shutdowns: unknown[] = []
  const connected = await connectAgent(({ method, args }) => {
    if (method === 'create') return { result: ++created }
    if (method === 'snapshot') return { result: 'agent snapshot' }
    if (method === 'mint') return { result: `token-of-${String(args[0])}` }
    if (method === 'shutdown') shutdowns.push(args[0])
    return { result: undefined }
  })
  return { ...connected, shutdowns }
}

const immediate = () => new Promise((resolve) => { setImmediate(resolve) })
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 500 && !check(); tries++) await immediate()
}

const cleanUp = () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (globalThis as Record<string, unknown>)[GLOBAL_NAME]
  delete (globalThis as Record<string, unknown>).yt
}

describe('minting when the FKN page fails', () => {
  let realm: ReturnType<typeof installRealm>
  let agent: Awaited<ReturnType<typeof connectAgent>> | undefined

  beforeEach(() => {
    vi.resetModules()
    egress.egressFetch.mockReset()
    egress.egressFetch.mockImplementation(async (url: string) => answerEgress(url))
    realm = installRealm()
  })

  afterEach(() => {
    agent?.close()
    agent = undefined
    cleanUp()
  })

  it('with the FKN page unavailable, the token is cold at once and no VM runs in the engine frame', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await connectAgent(() => ({ error: AGENT_UNAVAILABLE }))
    await readWatchPage()
    expect(await mintPoToken('video-1')).not.toMatch(/^token-of-/)
    expect(agent.requests).toEqual(['create'])
    expect(realm.scripts).toEqual([])
    await until(() => agent!.reports.length === 1)
    expect(agent.reports).toEqual([{ type: 'report', mint: 'cold' }])
  })

  it('a recovery that gets no session is no error of its own: the stream says whether it plays without one (APP-2260)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { recoverPoTokenSession } = await import('../../../src/frame/botguard')
    agent = await connectAgent(() => ({ error: AGENT_UNAVAILABLE }))
    await readWatchPage()
    await expect(recoverPoTokenSession()).resolves.toBeUndefined()
    expect(agent.requests).toEqual(['create'])
  })

  it("the FKN page's VM is handed the challenge and the ytcfg of the watch page the frame read", async () => {
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await connectAgent(({ method }) => {
      if (method === 'create') return { result: 7 }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'mint') return { result: 'agent-token' }
      return { result: undefined }
    })
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('agent-token')
    expect(agent.creates).toEqual([{
      interpreter: INTERPRETER,
      program: PROGRAM,
      globalName: GLOBAL_NAME,
      config: expect.objectContaining({ EVENT_ID: 'event-1' }),
    }])
    expect(egress.egressFetch.mock.calls.map(([url]) => endpoint(url as string))).toEqual(['interpreter', 'GenerateIT'])
    await until(() => agent!.reports.length === 2)
    expect(agent.reports).toEqual([{ type: 'report', engine: 'agent' }, { type: 'report', mint: 'session' }])
  })

  it('a refused GenerateIT is no second attestation, and the token is cold', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    egress.egressFetch.mockImplementation(async (url: string) =>
      endpoint(url) === 'GenerateIT' ? new Response(null, { status: 403 }) : answerEgress(url))
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await connectAgent(({ method }) => {
      if (method === 'create') return { result: 7 }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      return { result: undefined }
    })
    await readWatchPage()
    expect(await mintPoToken('video-1')).not.toMatch(/agent/)
    expect(egress.egressFetch.mock.calls.map(([url]) => endpoint(url as string))).toEqual(['interpreter', 'GenerateIT'])
    expect(realm.scripts).toEqual([])
  })

  it('a fresh session whose first mint fails is dropped, and a new session of the page mints inside the wait', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { mintPoToken } = await import('../../../src/frame/botguard')
    let mints = 0
    let created = 0
    agent = await connectAgent(({ method }) => {
      if (method === 'create') return { result: ++created }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'mint') return ++mints === 1 ? { error: AGENT_REPLACED } : { result: `token-of-${created}` }
      return { result: undefined }
    })
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('token-of-2')
    expect(agent.requests).toEqual(['create', 'snapshot', 'minter', 'mint', 'shutdown', 'create', 'snapshot', 'minter', 'mint'])
    // the new session read the last video's watch page again for a challenge of its own
    expect(realm.watched).toHaveLength(2)
  })

  it('the new session shares the wait: 10000 ms from the call, the token is cold', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let integrityTokens = 0
    // the second session's GenerateIT never answers
    egress.egressFetch.mockImplementation(async (url: string) =>
      endpoint(url) === 'GenerateIT' && ++integrityTokens > 1 ? new Promise<never>(() => {}) : answerEgress(url))
    const { mintPoToken } = await import('../../../src/frame/botguard')
    let creates = 0
    let first = 0
    agent = await connectAgent(({ id, method }) => {
      if (method === 'create') {
        if (++creates > 1) return { result: creates }
        first = id
        return undefined
      }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'mint') return { error: AGENT_REPLACED }
      return { result: undefined }
    })
    await readWatchPage()
    let settled = false
    const token = mintPoToken('video-1').finally(() => { settled = true })
    await until(() => first !== 0)
    // the first session takes 4000 ms, under the agent's own 5000 ms call timeout
    await vi.advanceTimersByTimeAsync(4_000)
    agent.reply(first, { result: 1 })
    await until(() => integrityTokens === 2)
    await vi.advanceTimersByTimeAsync(5_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await until(() => settled)
    expect(await token).not.toMatch(/^token-of-/)
    await until(() => agent!.reports.length === 2)
    expect(agent.reports).toEqual([{ type: 'report', engine: 'agent' }, { type: 'report', mint: 'cold' }])
  })

  it('with a watch page that carries no challenge, the token is cold and the frame reports it cold, with no attestation call', async () => {
    vi.unstubAllGlobals()
    realm = installRealm({ challenge: false })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await connectAgent(() => ({ result: undefined }))
    await readWatchPage()
    await mintPoToken('video-1')
    await until(() => agent!.reports.length === 1)
    expect(agent.reports).toEqual([{ type: 'report', mint: 'cold' }])
    expect(agent.requests).toEqual([])
    expect(egress.egressFetch).not.toHaveBeenCalled()
  })

  it('with the FKN page timed out, the token is cold after the call timeout, and the call is cancelled', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await connectAgent(() => undefined)
    await readWatchPage()
    let settled = false
    const token = mintPoToken('video-1').finally(() => { settled = true })
    await until(() => agent!.requests.length === 1)
    await vi.advanceTimersByTimeAsync(4_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await until(() => settled)
    expect(await token).not.toMatch(/^token-of-/)
    expect(agent.requests).toEqual(['create'])
    // the call it gave up on is cancelled, so a page still attaching never runs it
    await until(() => agent!.cancels.length === 1)
    expect(agent.cancels).toEqual([1])
  })

  it('with the FKN page detached mid-session, the next mint asks it for a new session', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let detached = false
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await connectAgent(({ method }) => {
      if (detached) return { error: method === 'mint' ? AGENT_REPLACED : AGENT_UNAVAILABLE }
      if (method === 'create') return { result: 7 }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'mint') return { result: 'agent-token' }
      return { result: undefined }
    })
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('agent-token')

    detached = true
    expect(await mintPoToken('video-2')).not.toBe('agent-token')
    expect(agent.requests).toEqual(['create', 'snapshot', 'minter', 'mint', 'mint', 'shutdown', 'create'])
    expect(realm.scripts).toEqual([])
  })
})

describe('the session wait', () => {
  let agent: Awaited<ReturnType<typeof sessionAgent>> | undefined

  beforeEach(() => {
    vi.resetModules()
    egress.egressFetch.mockReset()
    egress.egressFetch.mockImplementation(async (url: string) => answerEgress(url))
  })

  afterEach(() => {
    agent?.close()
    agent = undefined
    cleanUp()
  })

  it('a session one mint waited its whole wait for sends the next mints cold at once, until a session settles', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let answerIntegrity: (() => void) | undefined
    egress.egressFetch.mockImplementation(async (url: string) => endpoint(url) === 'GenerateIT'
      ? new Promise<Response>((resolve) => { answerIntegrity = () => resolve(answerEgress(url)) })
      : answerEgress(url))
    installRealm()
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()

    let firstSettled = false
    const first = mintPoToken('video-1').finally(() => { firstSettled = true })
    await until(() => answerIntegrity !== undefined)
    await vi.advanceTimersByTimeAsync(9_999)
    expect(firstSettled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await first).not.toMatch(/^token-of-/)

    // no timer advances from here: a mint that waited on that session or the one started in its place would never settle
    let secondSettled = false
    const second = mintPoToken('video-2').finally(() => { secondSettled = true })
    await until(() => secondSettled)
    expect(secondSettled).toBe(true)
    expect(await second).not.toMatch(/^token-of-/)
    await until(() => egress.egressFetch.mock.calls.length === 4)
    expect(egress.egressFetch.mock.calls.map(([url]) => endpoint(url as string))).toEqual(['interpreter', 'GenerateIT', 'interpreter', 'GenerateIT'])

    answerIntegrity!()
    await vi.waitFor(async () => { expect(await mintPoToken('video-3')).toMatch(/^token-of-/) })
  })

  it('once the session started in place of a waited-out one fails, the next mint waits on a new one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const integrityAnswers: ((ok: boolean) => void)[] = []
    egress.egressFetch.mockImplementation(async (url: string) => endpoint(url) === 'GenerateIT'
      ? new Promise<Response>((resolve) => {
        integrityAnswers.push(ok => resolve(ok ? answerEgress(url) : new Response(null, { status: 500 })))
      })
      : answerEgress(url))
    installRealm()
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()

    const first = mintPoToken('video-1')
    await until(() => integrityAnswers.length === 1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await first).not.toMatch(/^token-of-/)
    await until(() => integrityAnswers.length === 2)
    integrityAnswers[1]!(false)
    await until(() => error.mock.calls.length === 1)

    await readWatchPage('video-2')
    const second = mintPoToken('video-2')
    await until(() => integrityAnswers.length === 3)
    integrityAnswers[2]!(true)
    expect(await second).toBe('token-of-3')
  })

  it("a session runs on the challenge and the ytcfg of the watch page read, and the next mint is the same session's", async () => {
    const realm = installRealm()
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('token-of-1')
    expect(agent.creates).toEqual([expect.objectContaining({ config: expect.objectContaining({ EVENT_ID: 'event-1' }) })])
    expect(await mintPoToken('video-2')).toBe('token-of-1')
    expect(egress.egressFetch).toHaveBeenCalledTimes(2)
    expect(realm.watched).toHaveLength(1)
  })

  it("a recovered session runs on a new read of the last video's watch page, not on the page the first session took", async () => {
    const realm = installRealm()
    const { mintPoToken, recoverPoTokenSession } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    await mintPoToken('video-1')
    await recoverPoTokenSession()
    expect(realm.watched).toEqual(['https://www.youtube.com/watch?v=video-1&app=desktop', 'https://www.youtube.com/watch?v=video-1&app=desktop'])
    expect(agent.creates).toEqual([
      expect.objectContaining({ config: expect.objectContaining({ EVENT_ID: 'event-1' }) }),
      expect.objectContaining({ config: expect.objectContaining({ EVENT_ID: 'event-2' }) }),
    ])
  })

  it('no session is made ahead while a slow line is busy, only for a token that a video asks for', async () => {
    const realm = installRealm()
    const { mintPoToken, warmPoTokenSession } = await import('../../../src/frame/botguard')
    const { freeLine, noteStart } = await import('../../../src/engine/slow-start')
    agent = await sessionAgent()
    await readWatchPage()
    noteStart(3_400)
    warmPoTokenSession('video-1')
    // longer than a session takes to begin here
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(agent.creates).toEqual([])
    expect(await mintPoToken('video-1')).toBe('token-of-1')
    expect(realm.watched).toHaveLength(1)
    freeLine()
  })

  it('a session asked for before any watch page was read waits for the first page', async () => {
    const realm = installRealm()
    const { mintPoToken, warmPoTokenSession } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    warmPoTokenSession('visitor')
    await immediate()
    expect(egress.egressFetch).not.toHaveBeenCalled()
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('token-of-1')
    expect(realm.watched).toHaveLength(1)
    expect(egress.egressFetch).toHaveBeenCalledTimes(2)
  })
})

describe('drawing a token that lasts', () => {
  const TOKENS = 'www.youtube.com@yt-client:po-tokens'
  let agent: Awaited<ReturnType<typeof connectAgent>> | undefined
  let minters: number[]

  // YouTube's answers one after another, 100 ms each: integrity tokens of that many bytes, the last one for good. None comes before `together` are asked for
  const open = async (sizes: (number | 'refused')[], { signedIn = false, kept = {}, together = 1 } = {}) => {
    let asked = 0
    const enough = Promise.withResolvers<void>()
    egress.egressFetch.mockImplementation(async (url: string) => {
      if (endpoint(url) !== 'GenerateIT') return answerEgress(url)
      const size = sizes[Math.min(asked++, sizes.length - 1)]!
      if (asked === together) enough.resolve()
      await enough.promise
      vi.advanceTimersByTime(100)
      return size === 'refused' ? new Response(null, { status: 429 }) : new Response(JSON.stringify([btoa('a'.repeat(size)), 3_600, null, 'fallback']))
    })
    installRealm({ signedIn })
    localStorage.setItem(TOKENS, JSON.stringify(kept))
    minters = []
    agent = await connectAgent(({ method, args }) => {
      if (method === 'create') return { result: 1 }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'minter') minters.push(atob((args[1] as { integrityToken: string }).integrityToken).length)
      if (method === 'mint') return { result: 'token' }
      return { result: undefined }
    })
    const botguard = await import('../../../src/frame/botguard')
    await readWatchPage()
    return botguard
  }
  const snapshots = () => agent!.requests.filter(method => method === 'snapshot').length
  const kept = () => JSON.parse(localStorage.getItem(TOKENS)!) as Record<string, unknown>

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['performance'] })
    egress.egressFetch.mockReset()
  })

  afterEach(() => {
    agent?.close()
    agent = undefined
    cleanUp()
  })

  it.each([
    ['the last one is the smaller', [67, 67, 67, 67, 67, 65], 6, 65],
    // on a later visit, in base64 as long as each other
    ['both are larger than before', [69, 69, 69, 69, 69, 69, 69, 67], 12, 67],
    ['the first one is the smaller', [65, 67], 6, 65],
  ])('a program answers six times at once until two sizes were seen and mints with the smaller: %s', async (_name, sizes, asked, smaller) => {
    const { mintPoToken } = await open(sizes, { together: 6 })
    expect(await mintPoToken('video-1')).toBe('token')
    expect(agent!.requests).toEqual(['create', ...Array<string>(asked).fill('snapshot'), 'minter', 'mint'])
    expect(minters).toEqual([smaller])
    expect(kept()).toHaveProperty('video-1')
  })

  it('it gives up after 6000 ms, and no later visit gets a token of such a session', async () => {
    const { mintPoToken } = await open([...Array<number>(200).fill(67), 65])
    expect(await mintPoToken('video-1')).toBe('token')
    expect(snapshots()).toBe(60)
    expect(minters).toEqual([67])
    expect(kept()).toEqual({})
  })

  it('a refusal ends it too, and a token that came beside it is used', async () => {
    const { mintPoToken } = await open([67, 67, 'refused'])
    expect(await mintPoToken('video-1')).toBe('token')
    expect(snapshots()).toBe(6)
    expect(minters).toEqual([67])
  })

  it('a token kept from an earlier visit goes before one of a session that gave up, which mints for the other videos', async () => {
    const { awaitWarmPoTokenSession, mintPoToken } = await open([67], { kept: { 'video-1': { token: 'kept', expiresAt: Date.now() + 3_600_000 } } })
    expect(await awaitWarmPoTokenSession()).toBe(true)
    expect(await mintPoToken('video-1')).toBe('kept')
    expect(await mintPoToken('video-2')).toBe('token')
  })

  it('signed in, the first answer is taken', async () => {
    const { mintPoToken } = await open([67], { signedIn: true })
    expect(await mintPoToken('video-1')).toBe('token')
    expect(snapshots()).toBe(1)
    expect(kept()).toHaveProperty('video-1')
  })
})

describe('a session that never settles', () => {
  let agent: Awaited<ReturnType<typeof sessionAgent>> | undefined
  let interpreters: ((error?: Error) => void)[]

  // the first mint waits the whole 10000 ms on the first session, whose interpreter fetch has not answered
  const waitOutFirst = async (mintPoToken: (identifier: string) => Promise<string>) => {
    const first = mintPoToken('video-1')
    await until(() => interpreters.length === 1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await first).not.toMatch(/^token-of-/)
  }

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    interpreters = []
    egress.egressFetch.mockReset()
    egress.egressFetch.mockImplementation(async (url: string) => endpoint(url) === 'interpreter'
      ? new Promise<Response>((resolve, reject) => {
        interpreters.push((error) => error ? reject(error) : resolve(answerEgress(url)))
      })
      : answerEgress(url))
    installRealm()
  })

  afterEach(() => {
    agent?.close()
    agent = undefined
    cleanUp()
  })

  it('once a mint waited it out, a new session starts in the background and the next mint takes its token', async () => {
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    await waitOutFirst(mintPoToken)
    await until(() => interpreters.length === 2)
    expect(interpreters).toHaveLength(2)
    interpreters[1]!()
    await vi.waitFor(async () => { expect(await mintPoToken('video-2')).toBe('token-of-1') })
  })

  it('never more than one session is started in place of it, however many mints go cold', async () => {
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    await waitOutFirst(mintPoToken)
    for (const video of ['video-2', 'video-3', 'video-4']) {
      const token = mintPoToken(video)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await token).not.toMatch(/^token-of-/)
    }
    expect(interpreters).toHaveLength(2)
  })

  it('the session waited out is used if it settles late, while the one started in its place is still pending', async () => {
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    await waitOutFirst(mintPoToken)
    await until(() => interpreters.length === 2)
    interpreters[0]!()
    await vi.waitFor(async () => { expect(await mintPoToken('video-2')).toBe('token-of-1') })
  })

  it('the session waited out failing late leaves the one started in its place pending, and starts no other', async () => {
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    await waitOutFirst(mintPoToken)
    await until(() => interpreters.length === 2)
    interpreters[0]!(new Error('the connection was reset'))
    await until(() => vi.mocked(console.error).mock.calls.length === 1)

    // no timer advances from here: a mint that waited on a new session would never settle
    let settled = false
    const next = mintPoToken('video-2').finally(() => { settled = true })
    await until(() => settled)
    expect(settled).toBe(true)
    expect(await next).not.toMatch(/^token-of-/)
    expect(interpreters).toHaveLength(2)
    interpreters[1]!()
    await vi.waitFor(async () => { expect(await mintPoToken('video-3')).toBe('token-of-1') })
  })

  it('of the two, the first to settle is kept and the later one is shut down', async () => {
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    await waitOutFirst(mintPoToken)
    await until(() => interpreters.length === 2)
    interpreters[1]!()
    await vi.waitFor(async () => { expect(await mintPoToken('video-2')).toBe('token-of-1') })
    interpreters[0]!()
    await vi.waitFor(() => { expect(agent!.shutdowns).toEqual([2]) })
    expect(await mintPoToken('video-3')).toBe('token-of-1')
  })

  it('a recovery waits on it for 10000 ms, not for good, and starts the new session', async () => {
    const { mintPoToken, recoverPoTokenSession, warmPoTokenSession } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    warmPoTokenSession('video-1')
    await until(() => interpreters.length === 1)
    let recovered = false
    const recovery = recoverPoTokenSession().finally(() => { recovered = true })
    await vi.advanceTimersByTimeAsync(9_999)
    expect(recovered).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await recovery
    await until(() => interpreters.length === 2)
    interpreters[1]!()
    await vi.waitFor(async () => { expect(await mintPoToken('video-1')).toBe('token-of-1') })
  })

  it('a recovery drops the session that settled late, even while the one started in its place is pending', async () => {
    const { mintPoToken, recoverPoTokenSession } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    await waitOutFirst(mintPoToken)
    await until(() => interpreters.length === 2)
    interpreters[0]!()
    await vi.waitFor(async () => { expect(await mintPoToken('video-2')).toBe('token-of-1') })
    await recoverPoTokenSession()
    expect(agent.shutdowns).toEqual([1])
    expect(await mintPoToken('video-3')).not.toMatch(/^token-of-/)
  })
})

describe('the interpreter cache', () => {
  let agent: Awaited<ReturnType<typeof sessionAgent>> | undefined

  beforeEach(() => {
    vi.resetModules()
    egress.egressFetch.mockReset()
    egress.egressFetch.mockImplementation(async (url: string) => answerEgress(url))
  })

  afterEach(() => {
    agent?.close()
    agent = undefined
    cleanUp()
  })

  it('reuses a cached content-addressed interpreter from CacheStorage without re-fetching it over egress', async () => {
    const stored = new Map<string, string>()
    const keyOf = (input: RequestInfo | URL) =>
      (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).replace(/#.*$/, '')
    const matchedUrls: string[] = []
    vi.stubGlobal('caches', {
      open: async () => ({
        match: async (input: RequestInfo | URL) => {
          matchedUrls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
          const text = stored.get(keyOf(input))
          return text === undefined ? undefined : new Response(text)
        },
        put: async (input: RequestInfo | URL, response: Response) => {
          stored.set(keyOf(input), await response.text())
        },
        keys: async () => [...stored.keys()].map((url) => ({ url })),
        delete: async (input: RequestInfo | URL) => stored.delete(keyOf(input)),
      }),
    })
    installRealm()
    const { mintPoToken, recoverPoTokenSession } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('token-of-1')
    expect(egress.egressFetch.mock.calls.map(([url]) => endpoint(url as string))).toEqual(['interpreter', 'GenerateIT'])
    await vi.waitFor(() => expect(stored.size).toBe(1))
    expect(matchedUrls.length).toBeGreaterThan(0)
    expect(matchedUrls.every((url) => url.endsWith('#'))).toBe(true)

    await recoverPoTokenSession()
    expect(egress.egressFetch.mock.calls.map(([url]) => endpoint(url as string))).toEqual(['interpreter', 'GenerateIT', 'GenerateIT'])
  })

  it('drops a silent 0-byte CacheStorage write and keeps any older cached interpreter', async () => {
    const oldUrl = 'https://www.google.com/js/th/old/base.js'
    const newUrl = 'https://www.google.com/js/th/interpreter.js'
    const stored = new Map<string, string>([[oldUrl, '/* old interpreter */']])
    const deleted: string[] = []
    const keyOf = (input: RequestInfo | URL) =>
      (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).replace(/#.*$/, '')
    vi.stubGlobal('caches', {
      has: async () => true,
      open: async () => ({
        match: async (input: RequestInfo | URL) => {
          const text = stored.get(keyOf(input))
          return text === undefined ? undefined : new Response(text)
        },
        put: async (input: RequestInfo | URL) => {
          // Simulate Firefox 153 resolving put with 0 bytes on a full disk.
          stored.set(keyOf(input), '')
        },
        keys: async () => [...stored.keys()].map((url) => ({ url })),
        delete: async (input: RequestInfo | URL) => {
          const key = keyOf(input)
          deleted.push(key)
          return stored.delete(key)
        },
      }),
    })
    installRealm()
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('token-of-1')
    await vi.waitFor(() => expect(deleted).toContain(newUrl))
    expect(deleted).not.toContain(oldUrl)
    expect(stored.get(oldUrl)).toBe('/* old interpreter */')
    expect(stored.size).toBe(1)
  })

  it('keeps older cached interpreters when cache.put drops a write completely', async () => {
    const oldUrl = 'https://www.google.com/js/th/old/base.js'
    const stored = new Map<string, string>([[oldUrl, '/* old interpreter */']])
    const deleted: string[] = []
    let putCalls = 0
    const keyOf = (input: RequestInfo | URL) =>
      (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).replace(/#.*$/, '')
    vi.stubGlobal('caches', {
      has: async () => true,
      open: async () => ({
        match: async (input: RequestInfo | URL) => {
          const text = stored.get(keyOf(input))
          return text === undefined ? undefined : new Response(text)
        },
        put: async () => {
          putCalls += 1
        },
        keys: async () => [...stored.keys()].map((url) => ({ url })),
        delete: async (input: RequestInfo | URL) => {
          const key = keyOf(input)
          deleted.push(key)
          return stored.delete(key)
        },
      }),
    })
    installRealm()
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('token-of-1')
    await vi.waitFor(() => expect(putCalls).toBe(1))
    await Promise.resolve()
    await Promise.resolve()
    expect(deleted).toEqual([])
    expect(stored.get(oldUrl)).toBe('/* old interpreter */')
  })

  it('treats an already-stored 0-byte interpreter as missing, deletes it, and re-fetches over egress', async () => {
    const interpreterUrl = 'https://www.google.com/js/th/interpreter.js'
    const stored = new Map<string, string>([[interpreterUrl, '']])
    const deleted: string[] = []
    const keyOf = (input: RequestInfo | URL) =>
      (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).replace(/#.*$/, '')
    vi.stubGlobal('caches', {
      has: async () => true,
      open: async () => ({
        match: async (input: RequestInfo | URL) => {
          const text = stored.get(keyOf(input))
          return text === undefined ? undefined : new Response(text)
        },
        put: async (input: RequestInfo | URL, response: Response) => {
          stored.set(keyOf(input), await response.text())
        },
        keys: async () => [...stored.keys()].map((url) => ({ url })),
        delete: async (input: RequestInfo | URL) => {
          const key = keyOf(input)
          deleted.push(key)
          return stored.delete(key)
        },
      }),
    })
    installRealm()
    const { mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('token-of-1')
    expect(egress.egressFetch.mock.calls.map(([url]) => endpoint(url as string))).toEqual(['interpreter', 'GenerateIT'])
    await vi.waitFor(() => expect(stored.get(interpreterUrl)?.length ?? 0).toBeGreaterThan(0))
    expect(deleted).toContain(interpreterUrl)
  })

  it('clearStoredToken removes only the named identifier while preserving other cached tokens', async () => {
    installRealm()
    const { clearStoredToken, mintPoToken } = await import('../../../src/frame/botguard')
    agent = await sessionAgent()
    await readWatchPage()
    expect(await mintPoToken('video-1')).toBe('token-of-1')
    expect(await mintPoToken('video-2')).toBe('token-of-1')

    clearStoredToken('video-1')
    const stored = JSON.parse(localStorage.getItem('www.youtube.com@yt-client:po-tokens') ?? '{}') as Record<string, unknown>
    expect(stored['video-1']).toBeUndefined()
    expect(stored['video-2']).toBeDefined()
  })

  it('allowColdStart returns a cold token immediately while warming the BotGuard session in the background', async () => {
    installRealm()
    let releaseCreate!: (value: number) => void
    let created = 0
    const { mintPoToken } = await import('../../../src/frame/botguard')
    const connected = await connectAgent(({ method }) => {
      if (method === 'create') {
        if (++created === 1) {
          return undefined
        }
        return { result: created }
      }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'mint') return { result: 'token-of-1' }
      return { result: undefined }
    })
    agent = { ...connected, shutdowns: [] }
    await readWatchPage()

    const firstCreateCheck = until(() => connected.requests.includes('create')).then(() => {
      releaseCreate = (id) => connected.reply(1, { result: id })
    })

    const opening = await mintPoToken('video-1', { allowColdStart: true })
    expect(opening).not.toBe('token-of-1')
    await firstCreateCheck
    expect(connected.requests).toContain('create')
    await until(() => connected.reports.some((entry) => (entry as { mint?: string }).mint === 'cold'))

    releaseCreate(1)
    await vi.waitFor(async () => {
      expect(await mintPoToken('video-1', { allowColdStart: true })).toBe('token-of-1')
    })
    await until(() => connected.reports.some((entry) => (entry as { mint?: string }).mint === 'session'))
    expect(connected.reports).toContainEqual({ type: 'report', mint: 'session' })
  })

  it('awaitWarmPoTokenSession awaits an in-flight warmPoTokenSession without shutting down the VM or clearing stored tokens', async () => {
    installRealm()
    localStorage.setItem('www.youtube.com@yt-client:po-tokens', JSON.stringify({
      'other-video': { token: 'kept-stored-token', expiresAt: Date.now() + 60_000 },
    }))
    let created = 0
    const shutdowns: unknown[] = []
    const { awaitWarmPoTokenSession, mintPoToken, warmPoTokenSession } = await import('../../../src/frame/botguard')
    const connected = await connectAgent(({ method, args }) => {
      if (method === 'create') {
        if (++created === 1) return undefined
        return { result: created }
      }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'mint') return { result: `token-of-${String(args[0])}` }
      if (method === 'shutdown') shutdowns.push(args[0])
      return { result: undefined }
    })
    agent = { ...connected, shutdowns }
    await readWatchPage()

    warmPoTokenSession('video-1')
    await until(() => connected.requests.includes('create'))
    const releaseCreate = (id: number) => connected.reply(1, { result: id })

    let upgraded: boolean | undefined
    const waiting = awaitWarmPoTokenSession().then((ok) => { upgraded = ok; return ok })
    await immediate()
    expect(upgraded).toBeUndefined()

    releaseCreate(1)
    expect(await waiting).toBe(true)
    expect(shutdowns).toEqual([])
    expect(connected.requests).toEqual(['create', 'snapshot', 'minter'])
    expect(JSON.parse(localStorage.getItem('www.youtube.com@yt-client:po-tokens') ?? '{}')).toHaveProperty('other-video')
    expect(await mintPoToken('video-1', { allowColdStart: true })).toBe('token-of-1')
  })

  it('mintPoToken reports cold, session, and stored kinds via onMintKind', async () => {
    installRealm()
    let created = 0
    const shutdowns: unknown[] = []
    const { mintPoToken, resetPoTokenSession } = await import('../../../src/frame/botguard')
    const connected = await connectAgent(({ method, args }) => {
      if (method === 'create') {
        if (++created === 1) return undefined
        return { error: AGENT_UNAVAILABLE }
      }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'mint') return { result: `token-of-${String(args[0])}` }
      if (method === 'shutdown') shutdowns.push(args[0])
      return { result: undefined }
    })
    agent = { ...connected, shutdowns }
    await readWatchPage()

    const kinds: string[] = []
    await mintPoToken('video-1', { allowColdStart: true, onMintKind: (kind) => kinds.push(kind) })
    await until(() => connected.requests.includes('create'))
    connected.reply(1, { result: 1 })
    await vi.waitFor(async () => {
      expect(await mintPoToken('video-1', { allowColdStart: true })).toBe('token-of-1')
    })
    await mintPoToken('video-1', { allowColdStart: true, onMintKind: (kind) => kinds.push(kind) })
    await resetPoTokenSession()
    expect(await mintPoToken('video-1', { allowColdStart: true, onMintKind: (kind) => kinds.push(kind) })).toBe('token-of-1')
    expect(kinds).toEqual(['cold', 'session', 'stored'])
  })

  it('starts a fresh session cleanly when resetWatchPageState and resetPoTokenSession(dropPending) run before the first watch read', async () => {
    installRealm()
    const { resetWatchPageState } = await import('../../../src/frame/watch-page')
    const { mintPoToken, resetPoTokenSession, warmPoTokenSession } = await import('../../../src/frame/botguard')
    let created = 0
    const shutdowns: unknown[] = []
    const connected = await connectAgent(({ method, args }) => {
      if (method === 'create') return { result: ++created }
      if (method === 'snapshot') return { result: 'agent snapshot' }
      if (method === 'mint') return { result: `token-${String(args[0])}-${String(args[1])}` }
      if (method === 'shutdown') shutdowns.push(args[0])
      return { result: undefined }
    })
    agent = { ...connected, shutdowns }

    warmPoTokenSession('pre-reset')
    await immediate()
    expect(egress.egressFetch).not.toHaveBeenCalled()

    resetWatchPageState()
    await resetPoTokenSession({ dropPending: true })
    await readWatchPage('video-after-reset')

    expect(await mintPoToken('video-after-reset')).toBe('token-2-video-after-reset')
    await vi.waitFor(() => expect(shutdowns).toEqual([1]))
  })
})
