import type { BrowseResult, InterfaceLayout, PlayerCommand } from '../../../src/interfaces/protocol'
import type { Catalogue } from '../../../src/interfaces/catalogue'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { bounded, compatible, createInterfaceHost } from '../../../src/interfaces/host'
import { createDirectoryHistory } from '../../../src/interfaces/navigation'
import { createPlayerOptions } from '../../../src/interfaces/player-options'

const layout: InterfaceLayout = {
  revision: 1,
  height: 440,
  video: { x: 20, y: 100, width: 320, height: 180 },
}

const setup = (browse?: () => Catalogue | undefined, history?: ReturnType<typeof createDirectoryHistory>) => {
  const controller = new AbortController()
  const current = vi.fn(() => true)
  const playback = vi.fn(() => ({
    seconds: 15, duration: 180, rate: 1.5, muted: false, paused: true,
    // New internal metadata must not implicitly expand the contract.
    title: 'Hidden title', source: 'private', channel: 'Hidden channel',
  }))
  const command = vi.fn((_command: PlayerCommand) => true)
  const place = vi.fn()
  const confirmLink = vi.fn((_url: string, _current: () => boolean) => true)
  const host = createInterfaceHost({
    current, playback, command, width: () => 360, place, browse, confirmLink, navigation: () => history,
  }, controller.signal)
  const approve = () => {
    const view = host.view('player')
    expect(host.api.layout({ ...layout, revision: view.revision })).toBe(true)
    expect(host.acknowledge(view.revision)).toBe(true)
    return view.player!.ref
  }
  return { controller, host, api: host.api, approve, current, playback, command, place, confirmLink }
}

beforeEach(() => {
  vi.stubGlobal('document', { documentElement: { lang: 'fr', dir: 'rtl', dataset: { theme: 'dark' } } })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('FTube interface grants', () => {
  it('accepts only known access, requiring browsing for comments', () => {
    const description = { protocol: 'ftube-ui@1', access: ['playback'] }
    expect(compatible(description)).toBe(true)
    for (const access of [['browse'], ['browse', 'comments'], ['playback', 'browse', 'comments'], ['browse', 'navigation'],
      ['playback', 'browse', 'comments', 'watch', 'navigation', 'links', 'home'], ['browse', 'links'], ['browse', 'home'],
      ['watch', 'browse', 'playback'], ['browse', 'comments', 'playback', 'watch'],
      ['playback', 'playerOptions'], ['browse', 'watch', 'playback', 'playerOptions']]) {
      expect(compatible({ ...description, access })).toBe(true)
    }
    for (const access of [[], ['comments'], ['browse', 'browse'], ['playback', 'comments'], ['browse', 'account'],
      ['watch'], ['watch', 'browse'], ['watch', 'playback'], ['watch', 'playback', 'comments'], ['navigation'], ['navigation', 'playback'],
      ['links'], ['playback', 'links'], ['home'], ['playback', 'home'],
      ['playerOptions'], ['browse', 'playerOptions'], ['playback', 'playerOptions', 'comments']]) {
      expect(compatible({ ...description, access })).toBe(false)
    }
    for (const value of [null, {}, { ...description, protocol: 'ftube-ui@2' }, { ...description, admin: true },
      { ...description, access: ['playback', 'history'] }, { ...description, access: 'playback' }]) {
      expect(compatible(value)).toBe(false)
    }
  })

  it('only asks for an issued link from the current view and retires a pending request on suspension', () => {
    const url = 'https://ftube.fkn.app/watch?v=xVa3FD9c938'
    let available = true
    const source: Catalogue = {
      read: async () => ({ kind: 'videos', items: [] }), open: () => 'denied',
      link: ref => ref === 'issued' && available ? url : undefined,
    }
    const { host, api, controller, confirmLink } = setup(() => source)
    const request = { revision: 1, ref: 'issued', disposition: 'new-tab' } as const
    expect(api.openLink(request)).toBe('denied')
    const { revision } = host.view('browse')
    expect(api.layout({ ...layout, revision, video: null })).toBe(true)
    expect(api.openLink(request)).toBe('denied')
    expect(host.acknowledge(revision)).toBe(true)
    for (const bad of [null, {}, { ...request, ref: url }, { ...request, url }, { ...request, revision: 0 },
      { ...request, disposition: 'current' }, { ...request, ref: [request.ref] }]) {
      expect(api.openLink(bad as typeof request)).toBe('denied')
    }
    expect(confirmLink).not.toHaveBeenCalled()
    expect(api.openLink(request)).toBe('requested')
    const [href, fresh] = confirmLink.mock.calls[0]!
    expect(href).toBe(url)
    expect(fresh()).toBe(true)
    available = false
    expect(fresh()).toBe(false)
    available = true
    host.suspend(true)
    expect(api.openLink(request)).toBe('denied')
    host.suspend(false)
    expect(fresh()).toBe(false)
    expect(api.openLink(request)).toBe('requested')
    controller.abort()
    expect(confirmLink.mock.calls[1]![1]()).toBe(false)
    expect(api.openLink(request)).toBe('denied')
  })

  it('only combines public reads and playback for the approved card, and retires both on Back', async () => {
    const video = { ref: 'issued', title: 'Movie', thumbnail: 'cover', url: 'public', short: false, live: false }
    const watch = { video, comments: true }
    const read = vi.fn(async (): Promise<BrowseResult> => ({ kind: 'comments', items: [], disabled: false }))
    const open = vi.fn(() => 'requested' as const)
    const source = { read, open }
    let available = true
    const { api, host, command } = setup(() => available ? source : undefined)
    const request = { kind: 'comments.v1', video: video.ref } as const
    const view = host.view('player', false, watch)
    expect(view).toMatchObject({ mode: 'player', watch })
    const play = { action: 'play', player: view.player!.ref } as const
    expect(api.command(play)).toBe('denied')
    expect(await api.read(request)).toMatchObject({ reason: 'denied' })
    expect(api.layout(layout)).toBe(true)
    expect(host.acknowledge(view.revision)).toBe(true)
    expect(host.showing(view.revision)).toBe(true)
    expect(await api.read(request)).toMatchObject({ kind: 'comments' })
    expect(api.command(play)).toBe('ok')
    expect(api.open({ video: video.ref })).toBe('denied')
    expect(open).not.toHaveBeenCalled()
    available = false
    expect(api.command(play)).toBe('denied')
    expect(host.update()).toBeUndefined()
    available = true
    const answer = api.read(request)
    host.retire()
    expect(host.showing(view.revision)).toBe(false)
    expect(host.update()).toBeUndefined()
    expect(api.layout(layout)).toBe(false)
    expect(host.acknowledge(view.revision)).toBe(false)
    expect(api.command(play)).toBe('denied')
    expect(await answer).toMatchObject({ reason: 'stale' })
    const restored = host.view('browse', true)
    expect(api.layout({ ...layout, video: null, revision: restored.revision })).toBe(true)
    expect(host.acknowledge(restored.revision)).toBe(true)
    expect(host.showing(view.revision)).toBe(false)
    expect(api.command(play)).toBe('denied')
    expect(await api.read(request)).toMatchObject({ kind: 'comments' })
    expect(command).toHaveBeenCalledOnce()
  })

  it('keeps browsing, preview and player authority separate and discards stale reads', async () => {
    const page = Promise.withResolvers<BrowseResult>()
    const read = vi.fn(() => page.promise)
    const open = vi.fn(() => 'requested' as const)
    const grant = { read, open }
    const { api, host, approve, playback, controller } = setup(() => grant)
    const request = { kind: 'search.v1', query: 'videos' } as const
    const link = { video: 'issued' }
    const denied = async () => {
      expect(await api.read(request)).toEqual({ kind: 'error', reason: 'denied' })
      expect(api.open(link)).toBe('denied')
    }
    await denied()
    const preview = host.view('preview')
    expect(api.layout({ ...layout, video: null, revision: preview.revision })).toBe(true)
    expect(host.acknowledge(preview.revision)).toBe(true)
    await denied()
    const player = approve()
    await denied()
    playback.mockClear()
    const view = host.view('browse', true)
    expect(view).toMatchObject({ player: null, comments: true })
    expect(api.layout({ ...layout, revision: view.revision })).toBe(false)
    expect(api.layout({ ...layout, video: null, revision: view.revision })).toBe(true)
    await denied()
    expect(read).not.toHaveBeenCalled()
    expect(host.acknowledge(view.revision)).toBe(true)
    expect(api.open(link)).toBe('requested')
    expect(api.command({ player, action: 'play' })).toBe('denied')
    expect(host.update()).toBeUndefined()
    expect(playback).not.toHaveBeenCalled()
    const pending = api.read(request)
    host.suspend(true)
    await denied()
    host.suspend(false)
    const reply = { kind: 'videos', items: [] } as const
    page.resolve({ ...reply, items: [] })
    expect(await pending).toMatchObject({ reason: 'stale' })
    expect(await api.read(request)).toEqual(reply)
    controller.abort()
    await denied()
    expect(read).toHaveBeenCalledTimes(2)
    expect(open).toHaveBeenCalledOnce()
  })

  it('requires separate navigation permission, a matching revision and a fresh successful read', async () => {
    const push = vi.fn(() => true)
    const history = createDirectoryHistory(push, () => 0)
    const read = vi.fn(async (): Promise<BrowseResult> => ({ kind: 'videos', items: [] }))
    const grant = { read, open: () => 'denied' as const }
    let available = true
    const { host, api, controller } = setup(() => available ? grant : undefined, history)
    const search = { kind: 'search.v1', query: 'maps' } as const
    const request = { revision: 1, route: 'unissued' }
    expect(api.navigate(request)).toBe('denied')
    const approve = () => {
      const view = host.view('browse')
      expect(api.layout({ ...layout, video: null, revision: view.revision })).toBe(true)
      expect(host.acknowledge(view.revision)).toBe(true)
      return view
    }
    expect(approve()).toMatchObject({ navigation: {} })
    const first = async () => {
      const result = await api.read(search)
      if (result.kind !== 'videos' || !result.route) throw Error('No route')
      return result.route
    }
    const route = await first()
    const use = { revision: 1, route }
    for (const bad of [null, false, { route }, { ...use, url: '/signin' }, { ...use, route: 123 }]) {
      expect(api.navigate(bad as typeof use)).toBe('denied')
    }
    expect(api.navigate({ ...use, revision: 0 })).toBe('stale')
    expect(api.navigate(request)).toBe('stale')
    const disabled = setup(() => grant)
    const view = disabled.host.view('browse')
    expect(view).toMatchObject({ mode: 'browse' })
    disabled.api.layout({ ...layout, video: null })
    disabled.host.acknowledge(1)
    expect(await disabled.api.read(search)).not.toHaveProperty('route')
    expect(disabled.api.navigate(use)).toBe('denied')
    available = false
    expect(api.navigate(use)).toBe('denied')
    available = true
    host.suspend(true)
    expect(api.navigate(use)).toBe('denied')
    host.suspend(false)
    expect(api.navigate(use)).toBe('stale')
    expect(push).not.toHaveBeenCalled()
    const fresh = await first()
    const delayed = Promise.withResolvers<BrowseResult>()
    read.mockReturnValueOnce(delayed.promise)
    const pending = api.read(search)
    expect(api.navigate({ ...use, route: fresh })).toBe('ok')
    delayed.resolve({ kind: 'videos', items: [] })
    expect(await pending).toEqual({ kind: 'error', reason: 'stale' })
    expect(api.navigate({ ...use, route: fresh })).toBe('stale')
    const old = await first()
    host.retire()
    expect(approve()).toMatchObject({ navigation: { entry: fresh }, revision: 2 })
    expect(api.navigate({ route: old, revision: 2 })).toBe('stale')
    const next = await first()
    controller.abort()
    expect(api.navigate({ route: next, revision: 2 })).toBe('denied')
    expect(push).toHaveBeenCalledExactlyOnceWith('/results?search_query=maps', fresh)
  })

  it('never reads a viewer’s player during preview, even after the frame is ready', () => {
    const { host, api, playback, command } = setup()
    expect(Object.keys(api).sort()).toEqual(['command', 'layout', 'navigate', 'open', 'openLink', 'read'])
    expect(api.layout(layout)).toBe(false)
    const view = host.view('preview')
    expect(view).toEqual({
      revision: 1, mode: 'preview', inset: 48, locale: 'fr', direction: 'rtl', theme: 'dark',
      player: { ref: 'sample', seconds: 64, duration: 360, paused: true, muted: true, rate: 1 },
    })
    expect(api.layout(layout)).toBe(true)
    expect(host.acknowledge(view.revision)).toBe(true)
    expect(api.command({ action: 'play', player: view.player!.ref })).toBe('denied')
    expect(host.update()).toBeUndefined()
    expect(playback).not.toHaveBeenCalled()
    expect(command).not.toHaveBeenCalled()
  })

  it('projects the same limited state on first display and subsequent events', () => {
    const { host, api } = setup()
    const { player, revision } = host.view('player')
    expect(player!.ref).toBeTruthy()
    expect(player).toEqual({ ref: player!.ref, seconds: 15, duration: 180, rate: 1.5, muted: false, paused: true })
    expect(api.layout(layout)).toBe(true)
    expect(host.acknowledge(revision)).toBe(true)
    expect(host.update()).toEqual({ revision, player })
  })

  it('needs a current layout and acknowledgement before commands can take effect', () => {
    const { host, api, place, command } = setup()
    const { player, revision } = host.view('player')
    const play = { action: 'play', player: player!.ref } as const
    expect(host.acknowledge(revision)).toBe(false)
    for (const invalid of [
      null, {}, { ...layout, revision: 0 }, { ...layout, height: 8193 }, { ...layout, height: Number.NaN },
      { ...layout, height: 200 }, { ...layout, extra: true }, { ...layout, video: null },
      ...[{ x: -2 }, { y: 47 }, { width: 341 }, { width: Infinity }, { height: 0 }, { opacity: 0 }]
        .map(box => ({ ...layout, video: { ...layout.video, ...box } })),
    ]) expect(api.layout(invalid as InterfaceLayout)).toBe(false)
    expect(place).not.toHaveBeenCalled()
    expect(api.layout(layout)).toBe(true)
    expect(host.acknowledge(revision - 1)).toBe(false)
    expect(api.command(play)).toBe('denied')
    expect(command).not.toHaveBeenCalled()
    expect(host.acknowledge(revision)).toBe(true)
    expect(api.command(play)).toBe('ok')
    expect(command).toHaveBeenCalledOnce()
  })

  it('rejects old references and invalid commands, including out-of-range seeks', () => {
    const { api, approve, command } = setup()
    const stale = approve()
    const player = approve()
    const valid = { player, action: 'seek', seconds: 0 } as const
    for (const bad of [null, undefined, {}, { ...valid, player: stale }, { ...valid, play: true },
      { ...valid, action: 'delete' }, { action: 'pause', player, extra: 2 },
      ...[-1, 181, NaN, Infinity, '10', null].map(seconds => ({ ...valid, seconds })),
    ]) expect(api.command(bad as PlayerCommand)).toBe('denied')
    expect(command).not.toHaveBeenCalled()
    expect(api.command(valid)).toBe('ok')
    expect(command).toHaveBeenCalledWith(valid)
    command.mockReturnValue(false)
    expect(api.command({ player, action: 'pause' })).toBe('unavailable')
  })

  it('revokes the remote on suspension, account change or abort', () => {
    const { controller, current, host, api, approve, command, place } = setup()
    const request = { player: approve(), action: 'play' } as const
    host.suspend(true)
    expect(api.command(request)).toBe('denied')
    expect(api.layout(layout)).toBe(false)
    const resized = { ...layout, height: 540 }
    expect(api.layout(resized)).toBe(false)
    expect(place).toHaveBeenCalledOnce()
    expect(host.update()).toBeUndefined()
    host.suspend(false)
    expect(place).toHaveBeenCalledTimes(2)
    expect(place).toHaveBeenLastCalledWith(resized)
    expect(api.command(request)).toBe('ok')
    current.mockReturnValue(false)
    expect(api.command(request)).toBe('denied')
    expect(host.update()).toBeUndefined()
    current.mockReturnValue(true)
    controller.abort()
    expect(api.command(request)).toBe('denied')
    expect(api.layout(layout)).toBe(false)
    expect(host.acknowledge(1)).toBe(false)
    expect(host.update()).toBeUndefined()
    expect(command).toHaveBeenCalledOnce()
  })

  it('limits options to one approved display, including after suspension and grant replacement', () => {
    const { host, api, command } = setup()
    const chooseCaption = vi.fn(() => true)
    const video = { playbackRate: 1, defaultPlaybackRate: 1, videoWidth: 0, videoHeight: 0 }
    const source = {
      video, chooseCaption,
      captionTracks: [{ id: 'raw', label: 'English', languageCode: 'en', auto: false, translatable: true }],
    }
    const options = createPlayerOptions(() => source, () => 2)
    const ordinary = host.view('player')
    expect(ordinary.player).not.toHaveProperty('options')
    const request = { player: ordinary.player!.ref, action: 'rate', rate: 1.5 } as const
    expect(api.layout(layout)).toBe(true)
    expect(host.acknowledge(ordinary.revision)).toBe(true)
    expect(api.command(request)).toBe('denied')
    const approved = host.view('player', false, undefined, options)
    const player = approved.player!.ref
    const caption = { player, action: 'caption', track: approved.player!.options!.captions.tracks[0]!.ref } as const
    expect(api.command(caption)).toBe('denied')
    expect(api.layout({ ...layout, revision: approved.revision })).toBe(true)
    expect(host.acknowledge(approved.revision)).toBe(true)
    expect(host.update()?.player.options).toEqual(approved.player!.options)
    expect(api.command(request)).toBe('denied')
    expect(api.command({ ...request, player })).toBe('ok')
    expect(video.playbackRate).toBe(1.5)
    host.suspend(true)
    expect(api.command(caption)).toBe('denied')
    host.suspend(false)
    expect(api.command(caption)).toBe('ok')
    host.retire()
    expect(api.command(caption)).toBe('denied')
    const replacement = host.view('player')
    expect(replacement.player).not.toHaveProperty('options')
    expect(api.layout({ ...layout, revision: replacement.revision })).toBe(true)
    expect(host.acknowledge(replacement.revision)).toBe(true)
    expect(api.command({ ...caption, player: replacement.player!.ref })).toBe('denied')
    expect(chooseCaption).toHaveBeenCalledExactlyOnceWith('raw')
    expect(command).not.toHaveBeenCalled()
  })

  it('bounds playback requests per mount', () => {
    vi.useFakeTimers()
    const { api, approve, command } = setup()
    const request = { player: approve(), action: 'pause' } as const
    for (let n = 0; n < 25; n++) api.command(request)
    expect(command).toHaveBeenCalledTimes(20)
    vi.advanceTimersByTime(1_001)
    expect(api.command(request)).toBe('ok')
  })

  it('discards a reply after cancellation, including an already settled reply', async () => {
    const controller = new AbortController()
    const { promise, resolve } = Promise.withResolvers<void>()
    const pending = bounded(promise, controller.signal, 5_000)
    controller.abort()
    resolve()
    await expect(pending).rejects.toThrow()
    await expect(bounded(Promise.resolve(true), controller.signal, 5_000)).rejects.toThrow()
  })

  it('stops waiting for a silent package and removes deadlines on completion', async () => {
    vi.useFakeTimers()
    const { signal } = new AbortController()
    const waiting = expect(bounded(new Promise(() => {}), signal, 1_000)).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(1_000)
    await waiting
    await expect(bounded(Promise.resolve(14), signal, 1_000)).resolves.toBe(14)
    expect(vi.getTimerCount()).toBe(0)
  })
})
