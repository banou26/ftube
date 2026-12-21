import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const loadWithStorage = async (initial?: unknown) => {
  vi.resetModules()
  const store = new Map<string, string>()
  if (initial !== undefined) store.set('yt-client:dismissed', JSON.stringify(initial))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
  })
  const mod = await import('../../../src/components/dismissed-videos')
  return { mod, store }
}

describe('dismissed videos store', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('tracks dismissed videos and channels and supports undo across storage reload', async () => {
    const { mod, store } = await loadWithStorage()
    expect(mod.getDismissed().videos.size).toBe(0)
    expect(mod.getDismissed().channels.size).toBe(0)

    mod.dismissVideo('v1')
    mod.dismissChannel('UC1')
    expect(mod.isDismissedVideo(mod.getDismissed(), { id: 'v1' })).toBe(true)
    expect(mod.isDismissedVideo(mod.getDismissed(), { id: 'v2', channel: { id: 'UC1' } })).toBe(true)
    expect(mod.isDismissedVideo(mod.getDismissed(), { id: 'v2', channel: { id: 'UC2' } })).toBe(false)

    const saved = JSON.parse(store.get('yt-client:dismissed')!)
    expect(saved).toEqual({ videos: ['v1'], channels: ['UC1'] })

    const { mod: reloaded } = await loadWithStorage(saved)
    expect(reloaded.isDismissedVideo(reloaded.getDismissed(), { id: 'v1' })).toBe(true)
    reloaded.undismissVideo('v1')
    reloaded.undismissChannel('UC1')
    expect(reloaded.isDismissedVideo(reloaded.getDismissed(), { id: 'v1' })).toBe(false)
    expect(reloaded.isDismissedVideo(reloaded.getDismissed(), { id: 'v2', channel: { id: 'UC1' } })).toBe(false)
  })

  it('refreshes across tabs and exposes preference read, restore, and subscribe helpers', async () => {
    const winTarget = new EventTarget()
    const store = new Map<string, string>()
    vi.resetModules()
    const localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
    }
    vi.stubGlobal('localStorage', localStorage)
    vi.stubGlobal('window', winTarget)

    const mod = await import('../../../src/components/dismissed-videos')
    const seen: { videos: string[], channels: string[] }[] = []
    const off = mod.subscribeDismissed(next => seen.push({ videos: [...next.videos], channels: [...next.channels] }))

    store.set('yt-client:dismissed', JSON.stringify({ videos: ['other-tab-v'], channels: ['UCtab'] }))
    expect(mod.readDismissedPreferences()).toEqual({ videos: ['other-tab-v'], channels: ['UCtab'] })
    const event = Object.assign(new Event('storage'), { key: 'yt-client:dismissed', storageArea: localStorage })
    winTarget.dispatchEvent(event)
    expect(seen.at(-1)).toEqual({ videos: ['other-tab-v'], channels: ['UCtab'] })

    mod.restoreDismissedPreferences({ videos: ['restored-v', 'restored-v'], channels: ['UCrestored'] })
    expect(mod.readDismissedPreferences()).toEqual({ videos: ['restored-v'], channels: ['UCrestored'] })
    expect(JSON.parse(store.get('yt-client:dismissed')!)).toEqual({ videos: ['restored-v'], channels: ['UCrestored'] })
    off()
  })
})
