import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const load = async (initial?: Record<string, unknown>) => {
  vi.resetModules()
  const storage = new Map<string, string>()
  if (initial) storage.set('yt-client:settings', JSON.stringify(initial))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value)
    },
    removeItem: (key: string) => {
      storage.delete(key)
    },
  })
  const [settings, session] = await Promise.all([
    import('../../../src/settings'),
    import('../../../src/player/session'),
  ])
  return { storage, ...settings, ...session }
}

describe('player session theater persistence and sync', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('persists theater mode changes made from the player into settings and localStorage', async () => {
    const { storage, getSettings, getPlayerSession, openPlayer, setTheater, closePlayer } = await load()
    openPlayer({ videoId: 'dQw4w9WgXcQ', title: 'Test video' })

    setTheater('theater')
    expect(getPlayerSession().theater).toBe('theater')
    expect(getSettings().theater).toBe('theater')
    expect(JSON.parse(storage.get('yt-client:settings') ?? '{}').theater).toBe('theater')

    setTheater('fullscreen')
    expect(getPlayerSession().theater).toBe('fullscreen')
    expect(getSettings().theater).toBe('fullscreen')
    expect(JSON.parse(storage.get('yt-client:settings') ?? '{}').theater).toBe('fullscreen')

    // Closing the active player resets session state without clobbering stored theater preference.
    closePlayer()
    expect(getPlayerSession().theater).toBe('default')
    expect(getSettings().theater).toBe('fullscreen')
  })

  it('syncs external theater setting changes into an open player session', async () => {
    const { updateSettings, getPlayerSession, openPlayer } = await load({ theater: 'default' })
    openPlayer({ videoId: 'dQw4w9WgXcQ', title: 'Test video' })
    expect(getPlayerSession().theater).toBe('default')

    updateSettings({ theater: 'fullscreen' })
    expect(getPlayerSession().theater).toBe('fullscreen')

    updateSettings({ theater: 'theater' })
    expect(getPlayerSession().theater).toBe('theater')
  })

  it('remembers playback across a playlist until closed and ignores late events', async () => {
    const { openPlayer, closePlayer, markPlayerPlayed, getPlayerSession } = await load()
    openPlayer({ videoId: 'first' })
    expect(getPlayerSession().hasPlayed).toBe(false)
    markPlayerPlayed('first')
    openPlayer({ videoId: 'second' })
    expect(getPlayerSession().hasPlayed).toBe(true)
    closePlayer()
    openPlayer({ videoId: 'third' })
    markPlayerPlayed('second')
    expect(getPlayerSession().hasPlayed).toBe(false)
  })

  it('tracks player pause state and resets it when opening a different video or closing playback', async () => {
    const { getPlayerSession, openPlayer, setPlayerPaused, closePlayer } = await load()
    openPlayer({ videoId: 'live-1', title: 'Live stream' })
    expect(getPlayerSession().paused).toBe(false)

    setPlayerPaused(true)
    expect(getPlayerSession().paused).toBe(true)

    // Metadata updates for the same video keep the active pause state intact.
    openPlayer({ videoId: 'live-1', title: 'Updated live stream' })
    expect(getPlayerSession().paused).toBe(true)

    openPlayer({ videoId: 'live-2', title: 'Next video' })
    expect(getPlayerSession().paused).toBe(false)

    setPlayerPaused(true)
    closePlayer()
    expect(getPlayerSession().paused).toBe(false)
  })

  it('tracks kind, poster, and channelName for docked Shorts and resets them cleanly', async () => {
    const { getPlayerSession, openPlayer, closePlayer } = await load()
    openPlayer({
      videoId: 'short-01',
      startAt: 4.5,
      title: 'Vertical Short',
      poster: 'data:image/png;base64,short',
      channelName: 'Short Creator',
      kind: 'short',
    })

    expect(getPlayerSession()).toMatchObject({
      videoId: 'short-01',
      startAt: 4.5,
      title: 'Vertical Short',
      poster: 'data:image/png;base64,short',
      channelName: 'Short Creator',
      kind: 'short',
    })

    // Re-opening the same id via Watch (default kind 'video') clears short mode without losing identity.
    openPlayer({ videoId: 'short-01', title: 'Vertical Short' })
    expect(getPlayerSession().kind).toBe('video')

    closePlayer()
    expect(getPlayerSession()).toMatchObject({
      videoId: undefined,
      kind: 'video',
      shortsFeed: undefined,
      channelName: undefined,
      poster: undefined,
    })
  })

  it('carries, updates, and clears docked Shorts feed state without dropping items on Short transitions', async () => {
    const { getPlayerSession, openPlayer, updateShortsFeed, closePlayer } = await load()
    const feed = {
      items: [
        { id: 's1', title: 'One', poster: 'p1' },
        { id: 's2', title: 'Two', poster: 'p2' },
      ],
      cursor: 'cursor-1',
      seed: 's1',
      sequence: 'seq-a',
    }
    openPlayer({ videoId: 's1', title: 'One', kind: 'short', shortsFeed: feed })
    expect(getPlayerSession().shortsFeed).toEqual(feed)

    // Stepping to another Short without re-passing shortsFeed preserves the active feed order.
    openPlayer({ videoId: 's2', startAt: 0, title: 'Two', kind: 'short' })
    expect(getPlayerSession().shortsFeed).toEqual(feed)

    const nextFeed = {
      ...feed,
      items: [...feed.items, { id: 's3', title: 'Three', poster: 'p3' }],
      cursor: null,
    }
    updateShortsFeed(nextFeed)
    expect(getPlayerSession().shortsFeed).toEqual(nextFeed)

    // Opening a standard Watch video clears the Shorts feed.
    openPlayer({ videoId: 's2', title: 'Two' })
    expect(getPlayerSession().shortsFeed).toBeUndefined()

    openPlayer({ videoId: 's1', title: 'One', kind: 'short', shortsFeed: feed })
    closePlayer()
    expect(getPlayerSession().shortsFeed).toBeUndefined()
  })

  it('tracks, updates, suspends, and exits Clip playback mode cleanly', async () => {
    const {
      getPlayerSession, openPlayer, setPlayerClip, exitClipMode, setClipPlaybackSuspended, closePlayer,
    } = await load()

    openPlayer({ videoId: 'clip-1', startAt: 40, clip: { start: 10, end: 25 }, title: 'Clip video' })
    expect(getPlayerSession().clip).toEqual({ start: 10, end: 25 })
    expect(getPlayerSession().startAt).toBe(10)
    expect(getPlayerSession().clipSuspended).toBe(false)

    // Metadata updates for the same video keep active clip mode intact.
    openPlayer({ videoId: 'clip-1', title: 'Clip video updated' })
    expect(getPlayerSession().clip).toEqual({ start: 10, end: 25 })

    setClipPlaybackSuspended(true)
    expect(getPlayerSession().clipSuspended).toBe(true)

    setPlayerClip({ start: 5, end: 15 }, 'clip-1')
    expect(getPlayerSession().clip).toEqual({ start: 5, end: 15 })
    expect(getPlayerSession().clipSuspended).toBe(false)

    // Changing another videoId does nothing.
    setPlayerClip({ start: 1, end: 2 }, 'other-id')
    expect(getPlayerSession().clip).toEqual({ start: 5, end: 15 })

    exitClipMode()
    expect(getPlayerSession().clip).toBeUndefined()
    expect(getPlayerSession().clipSuspended).toBe(false)
    expect(getPlayerSession().videoId).toBe('clip-1')

    openPlayer({ videoId: 'short-clip', clip: { start: 2, end: 6 }, kind: 'short' })
    expect(getPlayerSession().clip).toBeUndefined()

    openPlayer({ videoId: 'clip-2', clip: { start: 3, end: 9 } })
    setClipPlaybackSuspended(true)
    closePlayer()
    expect(getPlayerSession().clip).toBeUndefined()
    expect(getPlayerSession().clipSuspended).toBe(false)
  })

  it('keeps playerHost inside Document PiP across claimPlayer calls and returns it to claimed watchSlot or dock cleanly', async () => {
    const createMockNode = (name: string) => {
      const node: {
        name: string
        className: string
        parentElement: unknown
        children: unknown[]
        append: (...items: unknown[]) => void
      } = {
        name,
        className: '',
        parentElement: null,
        children: [],
        append (...items: unknown[]) {
          for (const item of items) {
            const child = item as typeof node
            if (child.parentElement && child.parentElement !== this) {
              const prev = child.parentElement as typeof node
              prev.children = prev.children.filter(existing => existing !== child)
            }
            child.parentElement = this
            if (!this.children.includes(child)) this.children.push(child)
          }
        },
      }
      return node
    }

    vi.stubGlobal('document', {
      createElement: () => createMockNode('host'),
    })

    const sessionMod = await load() as Awaited<ReturnType<typeof load>> & {
      setDocumentPipActive?: (active: boolean) => void
      returnPlayerFromPip?: () => void
    }
    const {
      getPlayerSession, openPlayer, closePlayer, registerPlayerDock, claimPlayer, playerHost,
      setDocumentPipActive, returnPlayerFromPip,
    } = sessionMod

    expect(typeof setDocumentPipActive).toBe('function')
    expect(typeof returnPlayerFromPip).toBe('function')

    const dockEl = createMockNode('dock') as unknown as HTMLElement
    const watchSlotEl = createMockNode('watch-slot') as unknown as HTMLElement
    const pipStageEl = createMockNode('pip-stage') as unknown as HTMLElement

    registerPlayerDock(dockEl)
    openPlayer({ videoId: 'v-pip', title: 'PiP Video' })
    const host = playerHost() as unknown as { parentElement: unknown }
    pipStageEl.append(host as unknown as Node)

    setDocumentPipActive!(true)
    expect(getPlayerSession().inDocumentPip).toBe(true)

    // Navigating to /watch while Document PiP is open records claimed slot without pulling host out of PiP.
    claimPlayer(watchSlotEl)
    expect(getPlayerSession().claimed).toBe(true)
    expect(host.parentElement).toBe(pipStageEl)

    // Exiting Document PiP while claimed on Watch returns host directly to the claimed watchSlot.
    setDocumentPipActive!(false)
    returnPlayerFromPip!()
    expect(host.parentElement).toBe(watchSlotEl)

    // Entering Document PiP from Watch then leaving Watch (claimPlayer(null)) still keeps host in PiP until exit, then docks.
    pipStageEl.append(host as unknown as Node)
    setDocumentPipActive!(true)
    claimPlayer(null)
    expect(getPlayerSession().claimed).toBe(false)
    expect(host.parentElement).toBe(pipStageEl)

    setDocumentPipActive!(false)
    returnPlayerFromPip!()
    expect(host.parentElement).toBe(dockEl)

    closePlayer()
    expect((getPlayerSession() as { inDocumentPip?: boolean }).inDocumentPip).toBe(false)
  })
})

describe('closing the in-page miniplayer from the FTube logo', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('closes the player and its queue, and blocks a route from docking until the click\'s task ends', async () => {
    vi.useFakeTimers()
    const { getPlayerSession, openPlayer, closeInPageMiniplayer, canDockOnLeave } = await load()
    const { appendQueueEntry, getQueue } = await import('../../../src/player/queue')
    openPlayer({ videoId: 'dockvid0001', title: 'Docked video' })
    appendQueueEntry({ id: 'prevvid0002', title: 'Queued video' })
    expect(getQueue().items).toHaveLength(1)

    closeInPageMiniplayer()
    expect(getPlayerSession().videoId).toBeUndefined()
    expect(getQueue().items).toEqual([])
    expect(canDockOnLeave()).toBe(false)

    vi.runAllTimers()
    expect(canDockOnLeave()).toBe(true)
  })

  it('still blocks the dock with no player open, for a Short that docks only as its route leaves', async () => {
    vi.useFakeTimers()
    const { getPlayerSession, closeInPageMiniplayer, canDockOnLeave } = await load()
    closeInPageMiniplayer()
    expect(getPlayerSession().videoId).toBeUndefined()
    expect(canDockOnLeave()).toBe(false)
    vi.runAllTimers()
    expect(canDockOnLeave()).toBe(true)
  })

  it('keeps a video playing in Document picture in picture', async () => {
    vi.useFakeTimers()
    const { getPlayerSession, openPlayer, setDocumentPipActive, closeInPageMiniplayer, canDockOnLeave } = await load()
    openPlayer({ videoId: 'dockvid0001', title: 'Docked video' })
    setDocumentPipActive(true)

    closeInPageMiniplayer()
    expect(getPlayerSession()).toMatchObject({ videoId: 'dockvid0001', inDocumentPip: true })
    expect(canDockOnLeave()).toBe(true)

    setDocumentPipActive(false)
    closeInPageMiniplayer()
    expect(getPlayerSession().videoId).toBeUndefined()
  })

  // Safari has no Document PiP, so a Short goes to native picture in picture in its own element, outside the host:
  // that element leaves with the Shorts page, and docking it would open the miniplayer the click closes
  it('blocks the dock for a Short outside the host in native picture in picture, and keeps a host video in it', async () => {
    vi.useFakeTimers()
    const pip: { element?: object } = {}
    const doc = { get pictureInPictureElement() { return pip.element ?? null } }
    const hostVideo = { ownerDocument: doc }
    const short = { ownerDocument: doc }
    vi.stubGlobal('document', { createElement: () => ({ querySelector: () => hostVideo }), querySelectorAll: () => [hostVideo, short] })
    const { getPlayerSession, openPlayer, playerHost, closeInPageMiniplayer, canDockOnLeave } = await load()
    playerHost()

    pip.element = short
    closeInPageMiniplayer()
    expect(canDockOnLeave()).toBe(false)
    vi.runAllTimers()

    openPlayer({ videoId: 'dockvid0001', title: 'Docked video' })
    pip.element = hostVideo
    closeInPageMiniplayer()
    expect(getPlayerSession().videoId).toBe('dockvid0001')
    expect(canDockOnLeave()).toBe(true)
  })

  it('closes on leave in claimPlayer(null) when close-on-navigation is on unless explicitly docked or staying on watch', async () => {
    vi.useFakeTimers()
    const loc = { origin: 'https://youtube.fkn.app', pathname: '/channel/UCone', search: '' }
    vi.stubGlobal('window', { location: loc })
    vi.stubGlobal('document', { createElement: () => ({ querySelector: () => null }) })
    const {
      getPlayerSession, openPlayer, claimPlayer, allowNextMiniplayerDock, isExplicitMiniplayerDock,
    } = await load({ logoClosesMiniplayer: true })

    openPlayer({ videoId: 'vid-a', title: 'Video A' })
    claimPlayer(null)
    expect(getPlayerSession().videoId).toBeUndefined()
    expect(getPlayerSession().claimed).toBe(false)

    // Staying on /watch or /live/ keeps the session alive across Watch remounts.
    loc.pathname = '/watch'
    openPlayer({ videoId: 'vid-b', title: 'Video B' })
    claimPlayer(null)
    expect(getPlayerSession().videoId).toBe('vid-b')

    loc.pathname = '/live/vid-b'
    claimPlayer(null)
    expect(getPlayerSession().videoId).toBe('vid-b')

    // Explicit miniplayer dock allows leaving /watch to non-watch routes until the task ends.
    loc.pathname = '/'
    allowNextMiniplayerDock()
    expect(isExplicitMiniplayerDock()).toBe(true)
    claimPlayer(null)
    expect(getPlayerSession().videoId).toBe('vid-b')
    expect(getPlayerSession().claimed).toBe(false)
    vi.runAllTimers()
    expect(isExplicitMiniplayerDock()).toBe(false)
  })

  it('filters anchors that should close an open miniplayer on navigation', async () => {
    const { shouldCloseMiniplayerForAnchor } = await load()
    const current = { origin: 'https://youtube.fkn.app', pathname: '/', search: '' }
    const makeAnchor = (href: string, { target = '', download = false, inDock = false, noNav = false } = {}) => ({
      href,
      target,
      hasAttribute: (name: string) => (download && name === 'download') || (noNav && name === 'data-no-nav'),
      closest: (selector: string) => (inDock && selector.includes('Miniplayer') ? ({} as Element) : null),
    })

    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/channel/UCone'), current)).toBe(true)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/feed/subscriptions'), current)).toBe(true)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/'), current)).toBe(true)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/watch?v=abc'), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/watch/abc'), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/shorts/short1'), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/live/stream1'), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('https://example.com/out'), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/channel/UCone', { target: '_blank' }), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/channel/UCone', { download: true }), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/channel/UCone', { inDock: true }), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/results?search_query=cats', { noNav: true }), current)).toBe(false)
    expect(shouldCloseMiniplayerForAnchor(makeAnchor('/#top'), current)).toBe(false)
  })
})
