import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { AgentFrame } from '../../../src/engine/agent-host'

import { AGENT_PAGE_ORIGIN } from '../../../src/engine/agent-protocol'
import { AGENT_REPLACED, AGENT_UNAVAILABLE, createAgentHost, RETRY_MS } from '../../../src/engine/agent-host'
import { installAgent } from '../../../src/engine/botguard-agent'
import { agentClient, APP_ORIGIN, CHALLENGE, fakeAgentPage, INTEGRITY, mintedBy, turn } from './agent-fakes'

const AGENT_SOURCE = 'the agent bundle'

type EnginePage = {
  frame: AgentFrame
  detached: boolean
  scriptTags: string[]
  targetOrigins: string[]
  freeze(): void
  thaw(): void
  newDocument(): void
  /** What the page's BotGuard VMs did: a `load` line for each one created. */
  log(): string[]
  /** The page's current document, as the agent sees it. */
  realm(): ReturnType<typeof fakeAgentPage>
}

// an attachment as the app realm sees it, whose page runs the real agent; each document is a fresh realm with its own BotGuard
const enginePage = (label: string): EnginePage => {
  let realm = fakeAgentPage(label)
  let documents = 1
  let frozen = false
  const documentListeners = new Set<() => void>()
  const page: EnginePage = {
    detached: false,
    scriptTags: [],
    targetOrigins: [],
    frame: {
      addScriptTag: async ({ content }) => {
        page.scriptTags.push(content)
        installAgent({ scope: realm.scope, appOrigin: APP_ORIGIN, runScript: realm.runScript, fetch: realm.fetch, readCookie: realm.readCookie })
      },
      postMessage: async (message, { targetOrigin, transfer }) => {
        page.targetOrigins.push(targetOrigin)
        // a relay in front of the page, so the test can stop it answering without closing anything
        const appEnd = transfer[0] as MessagePort
        const inner = new MessageChannel()
        appEnd.addEventListener('message', (event) => { if (!frozen) inner.port1.postMessage(event.data) })
        inner.port1.addEventListener('message', (event) => { if (!frozen) appEnd.postMessage(event.data) })
        appEnd.start()
        inner.port1.start()
        realm.deliver({ origin: APP_ORIGIN, data: message, ports: [inner.port2] })
      },
      on: (_type, listener) => { documentListeners.add(listener) },
      flushCookies: async () => {},
    },
    freeze: () => { frozen = true },
    thaw: () => { frozen = false },
    log: () => realm.log,
    realm: () => realm,
    newDocument: () => {
      realm = fakeAgentPage(`${label}-document-${++documents}`)
      for (const listener of documentListeners) listener()
    },
  }
  return page
}

const startHost = (
  attachOutcome?: () => Promise<never>,
  options?: { lazy?: boolean, isBackground?: () => boolean, onForeground?: (listener: () => void) => () => void },
) => {
  const pages: EnginePage[] = []
  const published: [string, string][] = []
  const host = createAgentHost({
    attach: async () => {
      if (attachOutcome) return attachOutcome()
      const page = enginePage(`page-${pages.length + 1}`)
      pages.push(page)
      return { frame: page.frame, detach: () => { page.detached = true } }
    },
    source: async () => AGENT_SOURCE,
    publish: (name, value) => { published.push([name, value]) },
    lazy: options?.lazy,
    isBackground: options?.isBackground,
    onForeground: options?.onForeground,
  })
  return { host, pages, published }
}

const mintThrough = async (bridge: ReturnType<typeof agentClient>, identifier: string) => {
  const session = await bridge.call('create', CHALLENGE)
  await bridge.call('snapshot', session)
  await bridge.call('minter', session, INTEGRITY)
  return { session, token: await bridge.call('mint', session, identifier) }
}

const beat = async (times = 1) => {
  for (let index = 0; index < times; index++) {
    vi.advanceTimersByTime(5_000)
    await turn()
  }
}

describe('the engine page heartbeat', () => {
  let opened: MessagePort[] = []
  const bridgeOf = (host: ReturnType<typeof createAgentHost>) => {
    const port = host.openBridge()
    opened.push(port)
    return agentClient(port)
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
    for (const port of opened.splice(0)) port.close()
    opened = []
  })

  it('a missed heartbeat attaches again; a second engine generation gets working mints on a new port', async () => {
    const { host, pages } = startHost()
    const bridge = bridgeOf(host)

    const first = await mintThrough(bridge, 'video-1')
    expect(first.token).toBe(mintedBy('page-1', 'video-1'))
    expect(pages[0]!.scriptTags).toEqual([AGENT_SOURCE])
    expect(pages[0]!.targetOrigins).toEqual([AGENT_PAGE_ORIGIN])

    // a page that answers its pings is kept, however long it lives
    await beat(5)
    expect(pages).toHaveLength(1)

    pages[0]!.freeze()
    const stuck = expect(bridge.call('mint', first.session, 'video-x')).rejects.toThrow(AGENT_REPLACED)
    await beat(3)
    expect(pages).toHaveLength(1)
    await beat(1)
    // 15000 ms since the first ping nothing answered: the attachment goes and a fresh one is made
    expect(pages).toHaveLength(2)
    expect(pages[0]!.detached).toBe(true)
    await stuck

    const again = await mintThrough(bridge, 'video-2')
    expect(again.token).toBe(mintedBy('page-2', 'video-2'))

    // an engine reset: a new bridge, and the agent on the same page takes a new port
    const second = bridgeOf(host)
    const next = await mintThrough(second, 'video-3')
    expect(next.token).toBe(mintedBy('page-2', 'video-3'))
    expect(pages).toHaveLength(2)
    expect(pages[1]!.scriptTags).toEqual([AGENT_SOURCE, AGENT_SOURCE])
    // the earlier generation's sessions went with its port
    await expect(second.call('snapshot', again.session)).rejects.toThrow(/no session/)
  })

  it('a hidden tab whose heartbeat runs once a minute keeps a healthy page, and still replaces a stuck one', async () => {
    const { host, pages } = startHost()
    const bridge = bridgeOf(host)
    await mintThrough(bridge, 'video-1')
    await beat(2)
    expect(pages).toHaveLength(1)

    // Chrome's intensive throttling of a hidden tab wakes the 5000 ms interval about once a minute
    const throttledBeat = async () => {
      vi.setSystemTime(Date.now() + 55_000)
      await beat(1)
    }
    await throttledBeat()
    await throttledBeat()
    expect(pages).toHaveLength(1)

    pages[0]!.freeze()
    await throttledBeat()
    expect(pages).toHaveLength(1)
    await throttledBeat()
    expect(pages).toHaveLength(2)
  })

  it("a new bridge drops the previous generation's calls, queued or in flight, so none is answered on it", async () => {
    let release!: () => void
    const released = new Promise<void>((resolve) => { release = resolve })
    const page = enginePage('page-1')
    const host = createAgentHost({
      attach: async () => {
        await released
        return { frame: page.frame, detach: () => {} }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    // a frame's ids start over with each engine generation, so an old answer would land on the new frame's own call
    const listen = () => {
      const port = host.openBridge()
      opened.push(port)
      const heard: unknown[] = []
      port.addEventListener('message', (event) => heard.push(event.data))
      return { client: agentClient(port), heard }
    }

    const first = listen()
    void first.client.call('create', CHALLENGE).catch(() => {})
    await turn()
    const second = listen()
    release()
    await turn()
    expect(second.heard).toEqual([])

    page.freeze()
    void second.client.call('create', CHALLENGE).catch(() => {})
    await turn()
    const third = listen()
    page.thaw()
    await turn()
    expect(third.heard).toEqual([])

    // the control: the new frame's own calls are answered on its bridge
    expect((await mintThrough(third.client, 'video-1')).token).toBe(mintedBy('page-1', 'video-1'))
  })

  it('a call the frame gave up on while the page attached never runs, and the next call still does', async () => {
    let release!: () => void
    const released = new Promise<void>((resolve) => { release = resolve })
    const page = enginePage('page-1')
    const host = createAgentHost({
      attach: async () => {
        await released
        return { frame: page.frame, detach: () => {} }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const bridge = bridgeOf(host)
    void bridge.call('create', CHALLENGE).catch(() => {})
    bridge.post({ type: 'cancel', id: 1 })
    const kept = bridge.call('create', CHALLENGE)
    await turn()
    release()
    expect(await kept).toBe(1)
    expect(page.log()).toEqual(['page-1 load the program'])
  })

  it('a new document in the frame gets the agent again, without a new attachment', async () => {
    const { host, pages } = startHost()
    const bridge = bridgeOf(host)
    await mintThrough(bridge, 'video-1')

    pages[0]!.newDocument()
    const minted = await mintThrough(bridge, 'video-2')
    expect(minted.token).toBe(mintedBy('page-1-document-2', 'video-2'))
    expect(pages).toHaveLength(1)
    expect(pages[0]!.scriptTags).toHaveLength(2)
  })

  it('a refused attach answers every call as unavailable, at once', async () => {
    const { host } = startHost(async () => { throw new Error('cloud.attachFrame: this FKN page predates blank pages; reload the app to load the current one') })
    const bridge = bridgeOf(host)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    await beat(4)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
  })

  it('an install whose message is refused answers unavailable, and its wait for the agent ends handled', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    const host = createAgentHost({
      attach: async () => ({
        frame: {
          addScriptTag: async () => {},
          postMessage: async () => { throw new Error('cloud.attachFrame: the attached iframe left the document or was reloaded; attach a fresh iframe') },
          on: () => {},
          flushCookies: async () => {},
        },
        detach: () => {},
      }),
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const bridge = bridgeOf(host)
    const immediate = () => new Promise((resolve) => { setImmediate(resolve) })
    const refused = expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    for (let tries = 0; tries < 20; tries++) await immediate()
    await refused
    // past the install's own deadline, where a wait left unhandled would surface as an unhandled rejection
    await vi.advanceTimersByTimeAsync(20_000)
  })

  it("publishes the frame's mint, engine and direct lane reports on <html>, and nothing else", async () => {
    const { host, published } = startHost()
    const bridge = bridgeOf(host)
    bridge.post({ type: 'report', engine: 'agent' })
    bridge.post({ type: 'report', mint: 'session' })
    bridge.post({ type: 'report', mint: 'cold', engine: 'scramjet' as 'agent' })
    bridge.post({ type: 'report', direct: 'skipped' })
    bridge.post({ type: 'report', mint: '<b>', engine: 'other', direct: 'sideways' })
    await turn()
    expect(published).toEqual([['ytEngine', 'agent'], ['ytMint', 'session'], ['ytMint', 'cold'], ['ytDirect', 'skipped']])
  })

  it('after a failed attach, the next call attaches again once the backoff passed, and the backoff doubles', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let refuse = true
    let attaches = 0
    const pages: EnginePage[] = []
    const host = createAgentHost({
      attach: async () => {
        attaches++
        if (refuse) throw new Error('cloud.attachFrame: the handshake did not finish')
        const page = enginePage(`page-${pages.length + 1}`)
        pages.push(page)
        return { frame: page.frame, detach: () => { page.detached = true } }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const bridge = bridgeOf(host)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attaches).toBe(1)

    vi.setSystemTime(Date.now() + RETRY_MS - 1)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attaches).toBe(1)
    vi.setSystemTime(Date.now() + 1)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attaches).toBe(2)

    // a second failure in a row waits twice as long
    refuse = false
    vi.setSystemTime(Date.now() + RETRY_MS)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attaches).toBe(2)
    vi.setSystemTime(Date.now() + RETRY_MS)
    expect((await mintThrough(bridge, 'video-1')).token).toBe(mintedBy('page-1', 'video-1'))
    expect(attaches).toBe(3)
  })

  it('after a failed attach, the next engine generation attaches again once the backoff passed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let refuse = true
    let attaches = 0
    const host = createAgentHost({
      attach: async () => {
        attaches++
        if (refuse) throw new Error('cloud.attachFrame: the handshake did not finish')
        const page = enginePage('page-1')
        return { frame: page.frame, detach: () => {} }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const first = bridgeOf(host)
    await expect(first.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    refuse = false
    vi.setSystemTime(Date.now() + RETRY_MS)
    const second = bridgeOf(host)
    expect(attaches).toBe(2)
    expect((await mintThrough(second, 'video-1')).token).toBe(mintedBy('page-1', 'video-1'))
  })

  it("a cancel for a fetch in flight reaches the page and aborts it", async () => {
    const { host, pages } = startHost()
    const bridge = bridgeOf(host)
    await mintThrough(bridge, 'video-1')
    const realm = pages[0]!.realm()
    let signal: AbortSignal | undefined
    realm.page.answerFetch = (_url, init) => new Promise((_resolve, reject) => {
      signal = init.signal!
      init.signal!.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), { once: true })
    })
    const call = bridge.call('fetch', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', { method: 'GET' })
    await turn()
    expect(signal?.aborted).toBe(false)
    // the bridge's fifth call: four went to the mint
    bridge.post({ type: 'cancel', id: 5 })
    await expect(call).rejects.toThrow(/aborted/)
    expect(signal?.aborted).toBe(true)
  })

  it('stop detaches the page, answers every call unavailable and attaches nothing again', async () => {
    const { host, pages } = startHost()
    const bridge = bridgeOf(host)
    await mintThrough(bridge, 'video-1')
    host.stop()
    expect(pages[0]!.detached).toBe(true)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    vi.setSystemTime(Date.now() + 60_000)
    await beat(4)
    const next = bridgeOf(host)
    await expect(next.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(pages).toHaveLength(1)
  })

  it('defers attaching when lazy until warm() or the first bridged call', async () => {
    const warmed = startHost(undefined, { lazy: true })
    const warmedBridge = bridgeOf(warmed.host)
    await turn()
    expect(warmed.pages).toHaveLength(0)

    warmed.host.warm()
    await turn()
    expect(warmed.pages).toHaveLength(1)
    expect((await mintThrough(warmedBridge, 'video-warm')).token).toBe(mintedBy('page-1', 'video-warm'))

    const onCall = startHost(undefined, { lazy: true })
    const callBridge = bridgeOf(onCall.host)
    await turn()
    expect(onCall.pages).toHaveLength(0)

    expect((await mintThrough(callBridge, 'video-call')).token).toBe(mintedBy('page-1', 'video-call'))
    expect(onCall.pages).toHaveLength(1)
  })

  it('reattaches immediately via onClose on broker replacement, fails in-flight calls with AGENT_REPLACED, and serves queued calls on the new page', async () => {
    const pages: EnginePage[] = []
    const onCloses: (() => void)[] = []
    let releaseSecondAttach: (() => void) | undefined
    const secondAttachGate = new Promise<void>((resolve) => { releaseSecondAttach = resolve })
    let attaches = 0

    const host = createAgentHost({
      attach: async (onClose) => {
        attaches += 1
        onCloses.push(onClose)
        if (attaches === 2) await secondAttachGate
        const page = enginePage(`page-${attaches}`)
        pages.push(page)
        return { frame: page.frame, detach: () => { page.detached = true } }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const port = host.openBridge()
    opened.push(port)
    const bridge = agentClient(port)

    const first = await mintThrough(bridge, 'video-1')
    expect(first.token).toBe(mintedBy('page-1', 'video-1'))

    pages[0]!.freeze()
    const inFlight = expect(bridge.call('mint', first.session, 'video-inflight')).rejects.toThrow(AGENT_REPLACED)
    await turn()

    onCloses[0]!()
    await inFlight
    expect(pages[0]!.detached).toBe(true)

    const queuedMint = mintThrough(bridge, 'video-2')
    await turn()
    expect(pages).toHaveLength(1)

    releaseSecondAttach!()
    const second = await queuedMint
    expect(second.token).toBe(mintedBy('page-2', 'video-2'))
    expect(pages).toHaveLength(2)

    // Subsequent mints run cleanly on page-2.
    expect((await mintThrough(bridge, 'video-3')).token).toBe(mintedBy('page-2', 'video-3'))
  })

  it('handles onClose during install without entering backoff when the superseded install rejects', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pages: EnginePage[] = []
    const onCloses: (() => void)[] = []
    let rejectFirstInstall: ((error: Error) => void) | undefined
    let firstInstallStarted = false

    const host = createAgentHost({
      attach: async (onClose) => {
        const index = onCloses.length + 1
        onCloses.push(onClose)
        const base = enginePage(`page-${index}`)
        const page: EnginePage = index === 1
          ? {
            ...base,
            frame: {
              ...base.frame,
              addScriptTag: () => new Promise<void>((_resolve, reject) => {
                firstInstallStarted = true
                rejectFirstInstall = reject
              }),
            },
          }
          : base
        pages.push(page)
        return { frame: page.frame, detach: () => { page.detached = true } }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const port = host.openBridge()
    opened.push(port)
    const bridge = agentClient(port)

    await turn()
    expect(firstInstallStarted).toBe(true)

    onCloses[0]!()
    rejectFirstInstall!(new Error('FKN: the broker was replaced, which ended this attachment; open it again'))
    await turn()

    expect(pages[0]!.detached).toBe(true)
    expect(pages).toHaveLength(2)
    expect((await mintThrough(bridge, 'video-recovered')).token).toBe(mintedBy('page-2', 'video-recovered'))
  })

  it('ignores stale onClose callbacks from superseded attachments or after stop()', async () => {
    const pages: EnginePage[] = []
    const onCloses: (() => void)[] = []
    const host = createAgentHost({
      attach: async (onClose) => {
        const page = enginePage(`page-${pages.length + 1}`)
        pages.push(page)
        onCloses.push(onClose)
        return { frame: page.frame, detach: () => { page.detached = true } }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const port = host.openBridge()
    opened.push(port)
    const bridge = agentClient(port)

    expect((await mintThrough(bridge, 'video-1')).token).toBe(mintedBy('page-1', 'video-1'))
    onCloses[0]!()
    await turn()
    expect(pages).toHaveLength(2)

    // Firing page-1's stale onClose again does nothing while page-2 is active.
    onCloses[0]!()
    await turn()
    expect(pages).toHaveLength(2)

    host.stop()
    onCloses[1]!()
    await turn()
    expect(pages).toHaveLength(2)
  })

  it('retries once immediately when attach() fails mid-handshake due to broker replacement, then backs off on a second failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const replacedError = () => new Error('FKN: the broker was replaced, which ended this attachment; open it again')

    let attachesOnce = 0
    const hostRecovering = createAgentHost({
      attach: async () => {
        attachesOnce += 1
        if (attachesOnce === 1) throw replacedError()
        const page = enginePage('page-recovered')
        return { frame: page.frame, detach: () => { page.detached = true } }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const port1 = hostRecovering.openBridge()
    opened.push(port1)
    const bridge1 = agentClient(port1)
    expect((await mintThrough(bridge1, 'video-ok')).token).toBe(mintedBy('page-recovered', 'video-ok'))
    expect(attachesOnce).toBe(2)

    let attachesTwice = 0
    const hostFailingTwice = createAgentHost({
      attach: async () => {
        attachesTwice += 1
        throw replacedError()
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
    })
    const port2 = hostFailingTwice.openBridge()
    opened.push(port2)
    const bridge2 = agentClient(port2)
    await expect(bridge2.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attachesTwice).toBe(2)

    // Immediate call still hits backoff rather than looping attaches forever.
    await expect(bridge2.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attachesTwice).toBe(2)

    vi.setSystemTime(Date.now() + RETRY_MS)
    await expect(bridge2.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attachesTwice).toBe(4)
  })

  it('starts loading source() in parallel with attach() instead of waiting until attach finishes', async () => {
    const events: string[] = []
    let releaseAttach!: () => void
    let releaseSource!: () => void
    const attachReady = new Promise<void>((resolve) => { releaseAttach = resolve })
    const sourceReady = new Promise<void>((resolve) => { releaseSource = resolve })
    const page = enginePage('page-parallel')
    const host = createAgentHost({
      attach: async () => {
        events.push('attach:start')
        await attachReady
        events.push('attach:done')
        return { frame: page.frame, detach: () => {} }
      },
      source: async () => {
        events.push('source:start')
        await sourceReady
        events.push('source:done')
        return AGENT_SOURCE
      },
      publish: () => {},
    })
    const port = host.openBridge()
    opened.push(port)
    const bridge = agentClient(port)
    await turn()
    expect(events).toEqual(['source:start', 'attach:start'])

    releaseSource()
    releaseAttach()
    expect((await mintThrough(bridge, 'video-parallel')).token).toBe(mintedBy('page-parallel', 'video-parallel'))

    page.realm().page.answerFetch = async () => new Response(new Uint8Array([9, 8, 7]))
    const fetched = await bridge.call('fetch', 'https://www.youtube.com/watch?v=x', { method: 'GET' }) as { body: ArrayBuffer }
    expect([...new Uint8Array(fetched.body)]).toEqual([9, 8, 7])
  })

  it('keeps a throttled attachment while isBackground() is true across 5 minutes, probes on foreground, and still replaces a frozen page afterwards', async () => {
    let background = false
    const foregroundListeners = new Set<() => void>()
    const { host, pages } = startHost(undefined, {
      isBackground: () => background,
      onForeground: (listener) => {
        foregroundListeners.add(listener)
        return () => foregroundListeners.delete(listener)
      },
    })
    const bridge = bridgeOf(host)
    await mintThrough(bridge, 'video-1')

    background = true
    pages[0]!.freeze()
    for (let minute = 0; minute < 5; minute++) {
      vi.setSystemTime(Date.now() + 60_000)
      await beat(1)
    }
    expect(pages).toHaveLength(1)
    expect(pages[0]!.detached).toBe(false)

    // Returning to foreground thaws the iframe and probes cleanly without tearing down the attachment.
    background = false
    pages[0]!.thaw()
    for (const listener of foregroundListeners) listener()
    await turn()
    await beat(2)
    expect(pages).toHaveLength(1)
    expect((await bridge.call('mint', 1, 'video-after-nap'))).toBe(mintedBy('page-1', 'video-after-nap'))

    // If the page stays genuinely frozen after foreground return, it is replaced once SILENCE_MS elapses.
    pages[0]!.freeze()
    for (const listener of foregroundListeners) listener()
    await beat(3)
    expect(pages).toHaveLength(2)
    expect(pages[0]!.detached).toBe(true)
  })

  it('sends a fresh grace probe after a multi-minute App Nap clock jump instead of tearing down a healthy thawed page', async () => {
    const { host, pages } = startHost()
    const bridge = bridgeOf(host)
    await mintThrough(bridge, 'video-1')

    // Ping 1 goes out, then macOS App Nap suspends the process and thaws both realms 5 minutes later.
    await beat(1)
    vi.setSystemTime(Date.now() + 300_000)
    await beat(1)
    expect(pages).toHaveLength(1)
    expect((await bridge.call('mint', 1, 'video-thawed'))).toBe(mintedBy('page-1', 'video-thawed'))

    // If a clock-jumped page is actually dead on the wake probe too, the next SILENCE_MS window replaces it.
    pages[0]!.freeze()
    await beat(1)
    vi.setSystemTime(Date.now() + 300_000)
    await beat(1)
    expect(pages).toHaveLength(1)
    await beat(3)
    expect(pages).toHaveLength(2)
  })

  it('clears failed attach backoff immediately when the tab returns to foreground', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let refuse = true
    let attaches = 0
    const foregroundListeners = new Set<() => void>()
    const host = createAgentHost({
      attach: async () => {
        attaches++
        if (refuse) throw new Error('cloud.attachFrame: the handshake did not finish')
        const page = enginePage(`page-${attaches}`)
        return { frame: page.frame, detach: () => { page.detached = true } }
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
      onForeground: (listener) => {
        foregroundListeners.add(listener)
        return () => foregroundListeners.delete(listener)
      },
    })
    const bridge = bridgeOf(host)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attaches).toBe(1)

    refuse = false
    for (const listener of foregroundListeners) listener()
    await turn()
    expect(attaches).toBe(2)
    expect((await mintThrough(bridge, 'video-recovered')).token).toBe(mintedBy('page-2', 'video-recovered'))
  })

  it('throttles rapid focus-toggle retries within 2s while failed, allowing immediate retry once 2s pass', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let clock = 10_000
    let attaches = 0
    const foregroundListeners = new Set<() => void>()
    const host = createAgentHost({
      attach: async () => {
        attaches++
        throw new Error('cloud.attachFrame: offline')
      },
      source: async () => AGENT_SOURCE,
      publish: () => {},
      now: () => clock,
      onForeground: (listener) => {
        foregroundListeners.add(listener)
        return () => foregroundListeners.delete(listener)
      },
    })
    const bridge = bridgeOf(host)
    await expect(bridge.call('create', CHALLENGE)).rejects.toThrow(AGENT_UNAVAILABLE)
    expect(attaches).toBe(1)

    for (const listener of foregroundListeners) listener()
    await turn()
    expect(attaches).toBe(2)

    clock += 500
    for (const listener of foregroundListeners) listener()
    await turn()
    expect(attaches).toBe(2)

    clock += 1_500
    for (const listener of foregroundListeners) listener()
    await turn()
    expect(attaches).toBe(3)
  })
})
