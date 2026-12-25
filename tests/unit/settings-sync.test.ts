import { E2E_STALE_EPOCH_MESSAGE } from '@fkn/lib/messages'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { createPlayerProfile, switchPlayerProfile } from '../../src/player/control-profiles'
import { preferences } from '../../src/preferences'
import { BACKGROUND_DIR, backgroundImagePath, createSettingsSync, hasSettingsLink, SETTINGS_PATH, type BackgroundImageSyncStore } from '../../src/settings-sync'
import { resetFeedViewSettings, updateFeedViewSettings } from '../../src/feeds/settings'

const memory = (): Storage => {
  const data = new Map<string, string>()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: key => void data.delete(key),
    clear: () => data.clear(),
    key: index => [...data.keys()][index] ?? null,
    get length() { return data.size },
  }
}

const absent = new Error('missing')
const conflict = new Error('conflict')
const cloud = () => {
  const state = {
    availability: 'connected' as 'connected' | 'disconnected' | 'unknown',
    unlocked: true,
    /** the account FKN acts as, or undefined while it does not tell the ID */
    account: 'one' as string | undefined,
    text: '',
    revision: 0,
    files: new Map<string, Uint8Array>(),
  }
  const fs = {
    availability: async () => state.availability,
    encryption: async () => ({ unlocked: state.unlocked, enrolled: true, keyEpoch: 1 }),
    isNotFound: (e: unknown) => e === absent,
    isConflict: (e: unknown) => e === conflict,
    readFileSealed: vi.fn(async (path: string) => {
      expect(path).toBe(SETTINGS_PATH)
      if (!state.text) throw absent
      return { data: new TextEncoder().encode(state.text), updatedAt: String(state.revision), sealedAt: null }
    }),
    promises: {
      readFile: vi.fn(async (path: string) => {
        const bytes = state.files.get(path)
        if (!bytes) throw absent
        return bytes
      }),
      writeFile: vi.fn(async (path: string, data: string | Uint8Array, options?: { ifUpdatedAt?: string | null } | string | null) => {
        if (path !== SETTINGS_PATH) {
          state.files.set(path, typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data))
          return
        }
        if (options !== undefined && (!options || typeof options === 'string' || options.ifUpdatedAt !== (state.text ? String(state.revision) : null))) {
          throw conflict
        }
        state.text = typeof data === 'string' ? data : new TextDecoder().decode(data)
        state.revision++
      }),
      unlink: vi.fn(async (path: string) => {
        state.files.delete(path)
      }),
    },
  }
  return { fs, state, accountId: async () => state.account }
}

const memoryImages = () => {
  const entries = new Map<string, { bytes: Uint8Array, name: string, mimeType: string }>()
  let protectedId: string | undefined
  const store: BackgroundImageSyncStore = {
    read: vi.fn(async (id: string) => {
      const entry = entries.get(id)
      return entry ? { bytes: new Uint8Array(entry.bytes), name: entry.name, mimeType: entry.mimeType } : undefined
    }),
    save: vi.fn(async (id: string, bytes: Uint8Array, name: string) => {
      entries.set(id, { bytes: new Uint8Array(bytes), name, mimeType: 'image/png' })
      return true
    }),
    remove: vi.fn(async (id: string) => {
      if (id !== protectedId) entries.delete(id)
    }),
    protect: vi.fn((id: string | undefined) => {
      protectedId = id
    }),
  }
  return { store, entries, getProtected: () => protectedId }
}

// one at a time over one storage, as navigator.locks gives the tabs of a browser
const locks = new WeakMap<Storage, Promise<void>>()
const lockOf = (storage: Storage) => (work: () => Promise<void>) => {
  const turn = (locks.get(storage) ?? Promise.resolve()).then(work)
  locks.set(storage, turn.catch(() => {}))
  return turn
}

const client = (
  server: ReturnType<typeof cloud>,
  storage = memory(),
  initial = structuredClone(preferences()),
  backgroundImages?: BackgroundImageSyncStore,
  // shared by the tabs of one device, as its storage is
  local = { values: initial },
) => {
  const forget = vi.fn()
  const sync = createSettingsSync({
    fs: server.fs, accountId: server.accountId, storage, read: () => local.values, apply: next => { local.values = next }, forget,
    lock: lockOf(storage),
    backgroundImages,
  })
  return { ...sync, local, storage, forget }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
  resetFeedViewSettings()
})

describe('FKN settings', () => {
  it('knows of no account where the browser refuses a site its storage', () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    // already to name it throws
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new DOMException('Denied', 'SecurityError') } })
    try {
      expect(hasSettingsLink()).toBe(false)
    } finally {
      if (own) Object.defineProperty(globalThis, 'localStorage', own)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('keeps edits with the profile they belonged to when another device switches', async () => {
    const server = cloud()
    const one = client(server)
    const two = client(server)
    await one.check()
    await two.check()
    const cinema = createPlayerProfile(one.local.values.settings, 'Cinema')
    Object.assign(one.local.values.settings, cinema, { showMostReplayed: false })
    await one.check()
    two.local.values.settings.playerMenuHidden = ['quality']
    two.local.values.settings.volume = 0.3
    await two.check()
    await one.check()
    for (const { local } of [one, two]) {
      const synced = local.values.settings
      expect(synced.playerProfiles.activeId).toBe(cinema.playerProfiles.activeId)
      expect(synced.showMostReplayed).toBe(false)
      expect(synced.playerMenuHidden).toEqual(cinema.playerMenuHidden)
      expect(synced.volume).toBe(0.3)
      expect(switchPlayerProfile(synced, 'default')).toMatchObject({
        playerMenuHidden: ['quality'], showMostReplayed: true,
      })
    }
  })

  it.each([
    ['Music', 'Music'],
    ['cinema', 'cinema (2)'],
  ])('keeps both setups when two devices independently create Cinema and %s', async (name, expected) => {
    const server = cloud()
    const one = client(server)
    const two = client(server)
    await one.check()
    await two.check()
    const cinema = createPlayerProfile(one.local.values.settings, 'Cinema')
    const second = createPlayerProfile(two.local.values.settings, name)
    Object.assign(one.local.values.settings, cinema, { showFullscreenActions: false })
    Object.assign(two.local.values.settings, second, { frameGeneration: true })
    await one.check()
    await two.check()
    await one.check()
    const synced = one.local.values.settings
    expect(synced.playerProfiles.items.map(item => item.name)).toEqual(['Default', 'Cinema', expected])
    expect(synced.playerProfiles.activeId).toBe(second.playerProfiles.activeId)
    expect(synced).toMatchObject({ showFullscreenActions: true, frameGeneration: true })
    expect(switchPlayerProfile(synced, cinema.playerProfiles.activeId)).toMatchObject({
      showFullscreenActions: false, frameGeneration: false,
    })
  })

  it('keeps the last pick whole when two devices change a setting whose parts belong together', async () => {
    const server = cloud()
    const [phone, computer] = [client(server), client(server)]
    for (const device of [phone, computer]) await device.check()
    phone.local.values.settings.seekHandle = { kind: 'emoji', value: '🚀' }
    phone.local.values.settings.miniplayerPosition = { x: 1, y: 1 }
    for (const device of [phone, computer]) await device.check()
    phone.local.values.settings.seekHandle = { kind: 'icon', value: 'Star' }
    phone.local.values.settings.miniplayerPosition = { x: 1, y: 0 }
    computer.local.values.settings.seekHandle = { kind: 'emoji', value: '🎈' }
    computer.local.values.settings.miniplayerPosition = { x: 0, y: 1 }
    for (const device of [phone, computer, phone]) await device.check()
    for (const { local } of [phone, computer]) {
      expect(local.values.settings).toMatchObject({ seekHandle: { kind: 'emoji', value: '🎈' }, miniplayerPosition: { x: 0, y: 1 } })
    }
  })

  it('joins what two devices block, follow and filter by, and what one blocks before its account is unlocked', async () => {
    const server = cloud()
    const [phone, computer] = [client(server), client(server)]
    const filter = (id: string, keyword: string) => ({ id, name: id, keyword, durationPreset: 'any' as const, uploadDate: 'any' as const })
    const tag = (value: string) => ({ kind: 'keyword' as const, value })
    Object.assign(phone.local.values.feed, {
      blockedKeywords: ['old', 'Gone'], blockedChannels: ['UCold'], customFilters: [filter('one', 'first')],
      home: { tags: [tag('chess')], excluded: [], hiddenTopics: ['news'] },
    })
    for (const device of [phone, computer]) await device.check()
    const change = (device: typeof phone, values: object) => {
      device.local.values = structuredClone(device.local.values)
      Object.assign(device.local.values.feed, values)
    }
    change(phone, {
      blockedKeywords: ['old', 'phone'], blockedChannels: ['UCold', 'UCphone'], customFilters: [filter('one', 'changed'), filter('two', 'second')],
      home: { tags: [tag('chess'), tag('jazz')], excluded: [], hiddenTopics: ['news'] },
    })
    change(computer, {
      blockedKeywords: ['old', 'Gone', 'computer'], blockedChannels: [], customFilters: [filter('one', 'first'), filter('three', 'third')],
      home: { tags: [tag('chess')], excluded: [tag('football')], hiddenTopics: ['news', 'gaming'] },
    })
    for (const device of [phone, computer, phone]) await device.check()
    for (const { local } of [phone, computer]) {
      expect(local.values.feed).toMatchObject({
        blockedKeywords: ['old', 'phone', 'computer'], blockedChannels: ['UCphone'],
        customFilters: [filter('one', 'changed'), filter('two', 'second'), filter('three', 'third')],
        home: { tags: [tag('chess'), tag('jazz')], excluded: [tag('football')], hiddenTopics: ['news', 'gaming'] },
      })
    }

    server.state.unlocked = false
    const tablet = client(server)
    await tablet.check()
    change(tablet, { blockedKeywords: ['tablet'] })
    tablet.edited()
    server.state.unlocked = true
    await tablet.check()
    expect(JSON.parse(server.state.text).values.feed.blockedKeywords).toEqual(['old', 'phone', 'computer', 'tablet'])
  })

  it('boots from the account, keeps local changes through reload and merges independent edits and resets', async () => {
    const server = cloud()
    const one = client(server)
    one.local.values.settings.captionsLanguage = 'fr'
    await one.check()
    const two = client(server)
    await two.check()
    expect(two.local.values.settings.captionsLanguage).toBe('fr')
    expect(server.state.revision).toBe(1)
    two.local.values.settings.volume = 0.4
    two.local.values.feed.hide.live = true
    await two.check()
    delete one.local.values.settings.captionsLanguage
    one.local.values.feed.hide.watched = true
    const reload = client(server, one.storage, one.local.values)
    await reload.check()
    await two.check()
    expect(two.local.values.settings.captionsLanguage).toBeUndefined()
    expect(two.local.values.feed.hide).toMatchObject({ live: true, watched: true })
    expect(reload.local.values.settings.volume).toBe(0.4)
    expect(server.state.revision).toBe(3)
  })

  it('retries a conditional conflict and never overwrites another device’s edit', async () => {
    const server = cloud()
    const one = client(server)
    const two = client(server)
    await one.check()
    await two.check()
    one.local.values.settings.muted = true
    two.local.values.settings.ambientMode = false
    await Promise.all([one.check(), two.check()])
    await one.check()
    expect(one.local.values.settings).toMatchObject({ muted: true, ambientMode: false })
    expect(server.fs.promises.writeFile).toHaveBeenCalledTimes(4)
  })

  it('never prompts on a locked account, retains offline edits, and restores the device on logout', async () => {
    const server = cloud()
    const laptop = client(server)
    laptop.local.values.settings.quality = 1080
    server.state.unlocked = false
    await laptop.check()
    expect(server.fs.readFileSealed).not.toHaveBeenCalled()
    server.state.unlocked = true
    await laptop.check()
    laptop.local.values.settings.quality = 720
    server.state.availability = 'unknown'
    await laptop.check()
    expect(server.state.revision).toBe(1)
    server.state.availability = 'connected'
    await laptop.check()
    expect(server.state.revision).toBe(2)
    server.state.availability = 'disconnected'
    await laptop.check()
    expect(laptop.local.values.settings.quality).toBe(1080)
    expect(laptop.storage.length).toBe(0)
    expect(server.state.text).toContain('"quality":720')
  })

  it('drops the old account on a switch even if its read finishes later', async () => {
    const server = cloud()
    const tab = client(server)
    await tab.check()
    tab.local.values.feed.blockedKeywords = ['private']
    const held = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const old = await server.fs.readFileSealed(SETTINGS_PATH)
    server.fs.readFileSealed.mockImplementationOnce(async () => {
      started.resolve()
      await held.promise
      return old
    })
    const inFlight = tab.check()
    await started.promise
    server.state.text = ''
    tab.accountChanged(true)
    held.resolve()
    await Promise.all([inFlight, tab.check()])
    expect(server.state.text).not.toContain('private')
    expect(tab.local.values.feed.blockedKeywords).toEqual([])
    expect(server.state.revision).toBe(2)
  })

  it('retains a new edit during a slow save and coalesces repeated notifications', async () => {
    vi.useFakeTimers()
    const server = cloud()
    const tab = client(server)
    await tab.check()
    const save = server.fs.promises.writeFile.getMockImplementation()!
    server.fs.promises.writeFile.mockImplementationOnce(async (...args) => {
      tab.local.values.settings.volume = 0.2
      await save(...args)
    })
    tab.local.values.settings.volume = 0.5
    tab.edited()
    tab.edited()
    await vi.advanceTimersByTimeAsync(500)
    expect(server.state.revision).toBe(2)
    expect(tab.local.values.settings.volume).toBe(0.2)
    await vi.advanceTimersByTimeAsync(500)
    expect(server.state.text).toContain('"volume":0.2')
  })

  it('leaves unreadable and unrecognized account files untouched', async () => {
    const server = cloud()
    const tab = client(server)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    server.state.text = 'private-invalid'
    await tab.check()
    server.state.text = '{"file":"future","values":{}}'
    await tab.check()
    server.fs.readFileSealed.mockRejectedValueOnce(new Error('unavailable'))
    await tab.check()
    expect(server.fs.promises.writeFile).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-invalid')
  })

  it('preserves dismissed shelves when an older build strips newer keys from cloud storage', async () => {
    const server = cloud()
    const modern = client(server)
    modern.local.values.feed.hide.homeMissed = true
    modern.local.values.feed.hide.channelMissed = true
    modern.local.values.feed.hide.homeNews = true
    await modern.check()

    // Simulate an older npm build (e.g. 0.0.86) syncing and rewriting the file without those keys.
    const olderPayload = JSON.parse(server.state.text) as { file: string, values: ReturnType<typeof preferences> }
    const hide = olderPayload.values.feed.hide as Record<string, unknown>
    delete hide.homeMissed
    delete hide.channelMissed
    delete hide.homeNews
    server.state.text = JSON.stringify(olderPayload)
    server.state.revision++

    await modern.check()
    expect(modern.local.values.feed.hide).toMatchObject({ homeMissed: true, channelMissed: true, homeNews: true })
    const repaired = JSON.parse(server.state.text) as { values: ReturnType<typeof preferences> }
    expect(repaired.values.feed.hide).toMatchObject({ homeMissed: true, channelMissed: true, homeNews: true })

    // An explicit un-hide (false) from another modern client still restores normally.
    const secondModern = client(server)
    await secondModern.check()
    secondModern.local.values.feed.hide.homeMissed = false
    await secondModern.check()
    await modern.check()
    expect(modern.local.values.feed.hide.homeMissed).toBe(false)
  })

  it('never strips unrecognized future cloud keys that local coercion drops', async () => {
    const server = cloud()
    const local = { values: structuredClone(preferences()) }
    const sync = createSettingsSync({
      fs: server.fs, accountId: server.accountId,
      storage: memory(),
      read: () => local.values,
      apply: next => {
        // Simulate real store coercion stripping keys unknown to this build.
        const feed = updateFeedViewSettings(next.feed)
        local.values = { ...next, feed }
      },
      lock: work => work(),
    })

    const initialPayload = {
      file: 'future-file-id',
      values: {
        ...structuredClone(preferences()),
        feed: {
          ...structuredClone(preferences().feed),
          hide: { ...structuredClone(preferences().feed.hide), futureShelf: true },
        },
      },
    }
    server.state.text = JSON.stringify(initialPayload)
    server.state.revision = 1

    await sync.check()
    local.values.feed.hide.homeMissed = true
    await sync.check()

    const saved = JSON.parse(server.state.text) as { values: { feed: { hide: Record<string, unknown> } } }
    expect(saved.values.feed.hide.futureShelf).toBe(true)
    expect(saved.values.feed.hide.homeMissed).toBe(true)
  })

  it('refreshes the linked base from shared storage across tabs so one tab cannot revert another', async () => {
    const server = cloud()
    const sharedStorage = memory()
    const sharedLocal = { values: structuredClone(preferences()) }
    const tabA = createSettingsSync({
      fs: server.fs, accountId: server.accountId, storage: sharedStorage, read: () => sharedLocal.values,
      apply: next => { sharedLocal.values = next }, lock: work => work(),
    })
    const tabB = createSettingsSync({
      fs: server.fs, accountId: server.accountId, storage: sharedStorage, read: () => sharedLocal.values,
      apply: next => { sharedLocal.values = next }, lock: work => work(),
    })

    // Both tabs start linked with homeMissed: true.
    sharedLocal.values.feed.hide.homeMissed = true
    await tabA.check()
    await tabB.check()

    // Tab A un-hides homeMissed and syncs to cloud (updating sharedStorage[LINK] to false).
    sharedLocal.values.feed.hide.homeMissed = false
    await tabA.check()

    // Another device dismisses "In case you missed it" again in cloud.
    const phone = client(server)
    await phone.check()
    phone.local.values.feed.hide.homeMissed = true
    await phone.check()

    // Tab B wakes up on focus and must refresh LINK (false) from sharedStorage rather than
    // mistaking `base(true) -> local(false)` as a new local edit and overwriting phone's dismissal.
    await tabB.check()
    expect(sharedLocal.values.feed.hide.homeMissed).toBe(true)
    expect(JSON.parse(server.state.text).values.feed.hide.homeMissed).toBe(true)
  })

  it('retains local edits made during boot before first link and across reloads while locked', async () => {
    const server = cloud()
    const remote = client(server)
    await remote.check()
    expect(JSON.parse(server.state.text).values.feed.hide.homeMissed).toBe(true)

    // Boot-race case: initial captured before first sync, user re-enabled before first sync runs.
    const bootBaseline = structuredClone(preferences())
    const editedBeforeSync = structuredClone(preferences())
    editedBeforeSync.feed.hide.homeMissed = false
    const bootState = { values: editedBeforeSync }
    const raceClient = createSettingsSync({
      fs: server.fs, accountId: server.accountId,
      storage: memory(),
      initial: bootBaseline,
      read: () => bootState.values,
      apply: next => { bootState.values = next },
      lock: work => work(),
    })
    await raceClient.check()
    expect(bootState.values.feed.hide.homeMissed).toBe(false)
    expect(JSON.parse(server.state.text).values.feed.hide.homeMissed).toBe(false)

    // Locked-reload case: remote has homeMissed false, then dismiss locally while locked and reload before unlock.
    remote.local.values.feed.hide.homeMissed = false
    await remote.check()
    server.state.unlocked = false
    const deviceInitial = structuredClone(preferences())
    deviceInitial.feed.hide.homeMissed = false
    const device = client(server, memory(), deviceInitial)
    await device.check() // locked
    device.local.values.feed.hide.homeMissed = true
    device.edited()

    const reloaded = client(server, device.storage, structuredClone(device.local.values))
    server.state.unlocked = true
    await reloaded.check()
    expect(reloaded.local.values.feed.hide.homeMissed).toBe(true)
    expect(JSON.parse(server.state.text).values.feed.hide.homeMissed).toBe(true)

    // Signing out removes temporary pending base along with LINK.
    server.state.availability = 'disconnected'
    await reloaded.check()
    expect(reloaded.storage.length).toBe(0)
  })

  it('flushes pending debounced edits immediately when requested and is a no-op otherwise', async () => {
    vi.useFakeTimers()
    const server = cloud()
    const tab = client(server)
    await tab.check()
    const callsBefore = server.fs.readFileSealed.mock.calls.length

    expect(tab.flush()).toBeUndefined()
    expect(server.fs.readFileSealed).toHaveBeenCalledTimes(callsBefore)

    tab.local.values.feed.hide.homeMissed = false
    tab.edited()
    // Should not sync before 500 ms unless flushed.
    await vi.advanceTimersByTimeAsync(100)
    expect(JSON.parse(server.state.text).values.feed.hide.homeMissed).toBe(true)

    await tab.flush()
    expect(JSON.parse(server.state.text).values.feed.hide.homeMissed).toBe(false)
  })

  it('syncs custom background image bytes, cleans up replaced cloud images, retries failed uploads, and restores device image on sign-out', async () => {
    const server = cloud()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pngA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const pngB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7, 8])
    const pngDevice = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9])

    expect(backgroundImagePath('bg-one')).toBe(`${BACKGROUND_DIR}/bg-one`)
    expect(() => backgroundImagePath('../escape')).toThrow()

    const imagesOne = memoryImages()
    imagesOne.entries.set('bg-one', { bytes: pngA, name: 'aurora.png', mimeType: 'image/png' })
    const one = client(server, memory(), structuredClone(preferences()), imagesOne.store)
    one.local.values.settings.pageBackground.kind = 'image'
    one.local.values.settings.pageBackground.imageId = 'bg-one'
    one.local.values.settings.pageBackground.imageName = 'aurora.png'
    await one.check()

    expect(server.state.files.get(backgroundImagePath('bg-one'))).toEqual(pngA)
    expect(imagesOne.getProtected()).toBe('bg-one')

    const imagesTwo = memoryImages()
    imagesTwo.entries.set('bg-device', { bytes: pngDevice, name: 'local.png', mimeType: 'image/png' })
    const initialTwo = structuredClone(preferences())
    initialTwo.settings.pageBackground.kind = 'image'
    initialTwo.settings.pageBackground.imageId = 'bg-device'
    initialTwo.settings.pageBackground.imageName = 'local.png'
    const two = client(server, memory(), initialTwo, imagesTwo.store)
    await two.check()

    expect(two.local.values.settings.pageBackground).toMatchObject({
      kind: 'image', imageId: 'bg-one', imageName: 'aurora.png',
    })
    expect(imagesTwo.entries.get('bg-one')?.bytes).toEqual(pngA)
    expect(imagesTwo.getProtected()).toBe('bg-device')

    // Upload failure for a new image keeps the rest of settings syncing and retries later.
    imagesOne.entries.set('bg-two', { bytes: pngB, name: 'sunset.png', mimeType: 'image/png' })
    one.local.values.settings.pageBackground.imageId = 'bg-two'
    one.local.values.settings.pageBackground.imageName = 'sunset.png'
    one.local.values.settings.volume = 0.25
    const statuses: string[] = []
    const retryOne = createSettingsSync({
      fs: server.fs, accountId: server.accountId, storage: one.storage, read: () => one.local.values,
      apply: next => { one.local.values = next }, lock: work => work(),
      backgroundImages: imagesOne.store, onStatus: s => statuses.push(s),
    })
    const realWrite = server.fs.promises.writeFile.getMockImplementation()!
    server.fs.promises.writeFile.mockImplementationOnce(async (path, data, options) => {
      if (path === backgroundImagePath('bg-two')) throw new Error('upload failed')
      return realWrite(path, data, options)
    })
    await retryOne.check()
    expect(statuses.at(-1)).toBe('error')
    expect(warn).toHaveBeenCalled()
    expect(JSON.parse(server.state.text).values.settings.volume).toBe(0.25)
    expect(JSON.parse(server.state.text).values.settings.pageBackground.imageId).toBe('bg-one')

    await retryOne.check()
    expect(statuses.at(-1)).toBe('synced')
    expect(server.state.files.get(backgroundImagePath('bg-two'))).toEqual(pngB)
    expect(server.state.files.has(backgroundImagePath('bg-one'))).toBe(false)

    // Older build stripping imageId while keeping kind: 'image' preserves modern image metadata.
    const stripped = JSON.parse(server.state.text) as { file: string, values: Record<string, unknown> }
    const bg = (stripped.values.settings as { pageBackground: Record<string, unknown> }).pageBackground
    delete bg.imageId
    delete bg.imageName
    server.state.text = JSON.stringify(stripped)
    server.state.revision++
    await retryOne.check()
    expect(one.local.values.settings.pageBackground).toMatchObject({
      kind: 'image', imageId: 'bg-two', imageName: 'sunset.png',
    })

    // Sign-out restores Device B's pre-login image metadata and removes the account image from cache.
    server.state.availability = 'disconnected'
    await two.check()
    expect(two.local.values.settings.pageBackground).toMatchObject({
      kind: 'image', imageId: 'bg-device', imageName: 'local.png',
    })
    expect(imagesTwo.entries.has('bg-device')).toBe(true)
    expect(imagesTwo.entries.has('bg-one')).toBe(false)
    expect(imagesTwo.getProtected()).toBeUndefined()
  })

  it('keeps a setting changed while the account’s background image downloads', async () => {
    vi.useFakeTimers()
    const server = cloud()
    const firstImages = memoryImages()
    await firstImages.store.save('bg-1', new Uint8Array([1, 2, 3]), 'one.png')
    const first = client(server, memory(), structuredClone(preferences()), firstImages.store)
    first.local.values.settings.pageBackground = { ...first.local.values.settings.pageBackground, kind: 'image', imageId: 'bg-1', imageName: 'one.png' }
    await first.check()

    const second = client(server, memory(), structuredClone(preferences()), memoryImages().store)
    server.fs.promises.readFile.mockImplementationOnce(async () => {
      second.local.values = structuredClone(second.local.values)
      second.local.values.settings.historyPaused = true
      second.edited()
      return new Uint8Array([1, 2, 3])
    })
    await second.check()
    expect(second.local.values.settings).toMatchObject({ historyPaused: true, pageBackground: { imageId: 'bg-1' } })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(JSON.parse(server.state.text).values.settings.historyPaused).toBe(true)
  })

  it('leaves the account as it is at sign-in when another tab changed this device while signed out', async () => {
    const server = cloud()
    const account = client(server)
    await account.check()

    server.state.availability = 'disconnected'
    const tab = client(server)
    await tab.check()
    // a change followed from the other tab, which this tab does not count as its own edit
    tab.local.values = structuredClone(tab.local.values)
    tab.local.values.settings.showMostReplayed = false
    server.state.availability = 'connected'
    tab.accountChanged(true)
    await tab.check()
    expect(JSON.parse(server.state.text).values.settings.showMostReplayed).toBe(true)
    expect(tab.local.values.settings.showMostReplayed).toBe(true)
  })

  /** Two tabs of one device, which has its own theme and volume, beside an account that has others. */
  const twoTabs = async () => {
    const server = cloud()
    const elsewhere = client(server)
    Object.assign(elsewhere.local.values.settings, { theme: 'light', volume: 0.2 })
    await elsewhere.check()
    const account = () => JSON.parse(server.state.text).values.settings
    server.state.availability = 'disconnected'
    const storage = memory()
    const device = { values: structuredClone(preferences()) }
    Object.assign(device.values.settings, { theme: 'dark', themeChosen: true, volume: 0.9 })
    const awake = client(server, storage, structuredClone(device.values), undefined, device)
    const asleep = client(server, storage, structuredClone(device.values), undefined, device)
    await awake.check()
    await asleep.check()
    const change = (values: object) => {
      device.values = structuredClone(device.values)
      Object.assign(device.values.settings, values)
    }
    return { server, awake, asleep, device, account, change }
  }

  it('leaves the account alone when a tab hears late of a sign-in that another tab already synced', async () => {
    const { server, awake, asleep, device, account } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })

    // the read fails for the tab that wakes up, so nothing corrects what it does first
    server.fs.readFileSealed.mockRejectedValueOnce(new Error('network'))
    asleep.accountChanged(true)
    await asleep.check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })
    await awake.check()
    await asleep.check()
    expect(account()).toMatchObject({ theme: 'light', volume: 0.2 })
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })
  })

  it('keeps what changed after a sign-out when another tab hears late of it', async () => {
    const { server, awake, asleep, device, account, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    await asleep.check()

    server.state.availability = 'disconnected'
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })
    change({ volume: 0.4 })
    asleep.accountChanged(true)
    await asleep.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.4 })
    expect(account()).toMatchObject({ theme: 'light', volume: 0.2 })
  })

  it('keeps edits that are not synced yet when a tab hears late of a sign-out and a new sign-in', async () => {
    const { server, awake, asleep, device, account, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    await asleep.check()
    server.state.availability = 'disconnected'
    awake.accountChanged(true)
    await awake.check()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()

    change({ hoverPreview: false })
    asleep.accountChanged(true)
    await asleep.check()
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2, hoverPreview: false })
    expect(account()).toMatchObject({ theme: 'light', volume: 0.2, hoverPreview: false })
  })

  it('puts the device’s own settings back on a switch to an account that is still locked', async () => {
    const { server, awake, device } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })

    Object.assign(server.state, { unlocked: false, account: 'two' })
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })
  })

  it('puts them back too when an older build saved the link again, or another tab made a new one', async () => {
    const { server, awake, asleep, device } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    const { file, values, device: own } = JSON.parse(awake.storage.getItem('yt-client:settings-sync')!)
    awake.storage.setItem('yt-client:settings-sync', JSON.stringify({ file, device: own, values }))
    Object.assign(server.state, { unlocked: false, account: 'two' })
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })

    // the other tab slept through the sign-in, and hears only of the switch
    Object.assign(server.state, { unlocked: true, account: 'one' })
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })
    Object.assign(server.state, { unlocked: false, account: 'two' })
    asleep.accountChanged(true)
    await asleep.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })
  })

  it('never takes what only a newer build knows for an edit made here, whichever build saved the link', async () => {
    const server = cloud()
    const newer = client(server)
    Object.assign(newer.local.values.settings, { addedLater: 'one', theater: 'cinema', liveActivity: { ...newer.local.values.settings.liveActivity, showQuality: true } })
    await newer.check()
    const account = () => JSON.parse(server.state.text).values.settings
    // the first upload holds this build's reading, so write the newer build's own words
    const text = JSON.parse(server.state.text)
    Object.assign(text.values.settings, { addedLater: 'one', theater: 'cinema' })
    text.values.settings.liveActivity.showQuality = true
    server.state.text = JSON.stringify(text)

    const here = client(server)
    await here.check()
    expect(here.local.values.settings).toMatchObject({ addedLater: 'one', theater: 'cinema', liveActivity: { showQuality: true } })
    // an older tab saves the settings and the link as it knows them
    here.local.values = structuredClone(here.local.values)
    Object.assign(here.local.values.settings, { addedLater: undefined, theater: 'default' })
    const link = JSON.parse(here.storage.getItem('yt-client:settings-sync')!)
    expect(link.values.settings).not.toHaveProperty('addedLater')
    here.storage.setItem('yt-client:settings-sync', JSON.stringify({ file: link.file, device: link.device, values: { ...link.values, settings: { ...link.values.settings, theater: 'cinema' } } }))
    const writes = server.state.revision
    await here.check()
    expect(server.state.revision).toBe(writes)
    here.local.values.settings.volume = 0.3
    await here.check()
    expect(account()).toMatchObject({ addedLater: 'one', theater: 'cinema', liveActivity: { showQuality: true }, volume: 0.3 })
  })

  it('leaves feed, chat and party options of a newer build in the account, whichever build saved the link or the base', async () => {
    const server = cloud()
    await client(server).check()
    const added = (values: ReturnType<typeof preferences>) => {
      const later = structuredClone(values)
      for (const group of [later.settings, later.feed, later.feed.hide, later.chat, later.party, later.party.overScreen]) Object.assign(group, { addedLater: ['one'] })
      return later
    }
    const text = JSON.parse(server.state.text)
    const theirs = added(text.values)
    server.state.text = JSON.stringify({ ...text, values: theirs })
    const kept = () => expect(JSON.parse(server.state.text).values).toEqual(theirs)

    // this build's stores read them away
    const here = client(server)
    await here.check()
    here.local.values = structuredClone(preferences())
    const link = JSON.parse(here.storage.getItem('yt-client:settings-sync')!)
    here.storage.setItem('yt-client:settings-sync', JSON.stringify({ ...link, values: added(link.values) }))
    const writes = server.state.revision
    await here.check()
    kept()
    expect(server.state.revision).toBe(writes)

    // the newer build kept the base of a device whose account is locked
    const storage = memory()
    storage.setItem('yt-client:settings-sync-base', JSON.stringify(added(preferences())))
    await client(server, storage).check()
    kept()
    expect(server.state.revision).toBe(writes)
  })

  it('keeps a change made after a sign-in whose first sync failed or found the account locked', async () => {
    const { server, awake, asleep, device, account, change } = await twoTabs()
    server.state.availability = 'connected'
    server.fs.readFileSealed.mockRejectedValueOnce(new Error('network'))
    awake.accountChanged(true)
    await awake.check()
    change({ quality: 240 })
    awake.edited()
    // told again, and the other tab hears of it for the first time
    awake.accountChanged(false)
    await awake.check()
    asleep.accountChanged(true)
    await asleep.check()
    expect(account()).toMatchObject({ quality: 240, theme: 'light' })
    expect(device.values.settings).toMatchObject({ quality: 240, theme: 'light' })
  })

  it('keeps this device’s own choices out of the account when FKN did not answer once before the sign-in', async () => {
    const { server, awake, asleep, device, account, change } = await twoTabs()
    // chosen in the other tab while signed out, and followed here
    change({ volume: 0.5, hoverPreview: false })
    server.state.availability = 'unknown'
    await asleep.check()
    server.state.availability = 'connected'
    asleep.accountChanged(true)
    await asleep.check()
    awake.accountChanged(true)
    await awake.check()
    for (const settings of [account(), device.values.settings]) expect(settings).toMatchObject({ theme: 'light', volume: 0.2, hoverPreview: true })
    server.state.availability = 'disconnected'
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.5, hoverPreview: false })
  })

  it.each([
    ['is locked here', { unlocked: false, account: 'two' }],
    ['failed at its first sync', { unlocked: true, account: 'two' }],
    ['FKN could not name', { unlocked: false, account: undefined }],
  ])('keeps a change made under an account that %s out of the account signed in next', async (_case, two) => {
    const { server, awake, asleep, device, account, change } = await twoTabs()
    const one = { unlocked: true, account: 'one', text: server.state.text, revision: server.state.revision }
    const pressed = (values: object) => {
      change(values)
      awake.edited()
    }
    Object.assign(server.state, one, { availability: 'connected' })
    awake.accountChanged(true)
    await awake.check()
    Object.assign(server.state, two, { text: '' })
    server.fs.readFileSealed.mockRejectedValue(new Error('network'))
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject(two.unlocked ? { theme: 'dark' } : { theme: 'dark', volume: 0.9 })
    pressed({ quality: 240, hoverPreview: false })
    await awake.check()
    server.fs.readFileSealed.mockReset()
    server.fs.readFileSealed.mockImplementation(async () => ({ data: new TextEncoder().encode(server.state.text), updatedAt: String(server.state.revision), sealedAt: null }))

    // back to the first one. What is chosen from now on is for that account, whichever tab syncs it.
    Object.assign(server.state, one)
    awake.accountChanged(true)
    pressed({ autoplay: false })
    await awake.check()
    asleep.accountChanged(true)
    await asleep.check()
    for (const settings of [account(), device.values.settings]) expect(settings).toMatchObject({ theme: 'light', volume: 0.2, hoverPreview: true, autoplay: false })
    expect(account().quality).not.toBe(240)
    server.state.availability = 'disconnected'
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9, quality: 240, hoverPreview: false })
  })

  it('knows an account by its ID when no tab was open during the switch, and keeps its settings when only its key is new', async () => {
    const { server, awake, device, account, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    const opened = () => client(server, awake.storage, structuredClone(device.values), undefined, device)

    // the same account reset its key, which leaves a file that nobody can open
    server.state.unlocked = false
    await opened().check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })
    server.state.unlocked = true
    server.fs.readFileSealed.mockRejectedValueOnce(new Error(E2E_STALE_EPOCH_MESSAGE))
    await opened().check()
    for (const settings of [account(), device.values.settings]) expect(settings).toMatchObject({ theme: 'light', volume: 0.2 })

    Object.assign(server.state, { unlocked: false, account: 'two', text: '' })
    const tab = opened()
    await tab.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })
    change({ autoplay: false })
    tab.edited()
    server.state.unlocked = true
    await tab.check()
    for (const settings of [account(), device.values.settings]) expect(settings).toMatchObject({ theme: 'dark', volume: 0.9, autoplay: false })
  })

  it('keeps the settings of a link that an older build saved, learns whose it is, and does not forget it', async () => {
    const { server, awake, device, account, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    const { account: _account, ...older } = JSON.parse(awake.storage.getItem('yt-client:settings-sync')!)
    awake.storage.setItem('yt-client:settings-sync', JSON.stringify(older))
    change({ quality: 240 })
    const opened = () => client(server, awake.storage, structuredClone(device.values), undefined, device)
    server.state.unlocked = false
    await opened().check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2, quality: 240 })
    server.state.unlocked = true
    await opened().check()
    expect(account().quality).toBe(240)

    server.state.account = undefined
    change({ quality: 480 })
    await opened().check()
    expect(account().quality).toBe(480)
    Object.assign(server.state, { unlocked: false, account: 'two' })
    await opened().check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })
  })

  it('waits with a change made under a locked account while FKN does not tell whose account it is now', async () => {
    const { server, awake, device, account, change } = await twoTabs()
    const one = { unlocked: true, text: server.state.text, revision: server.state.revision }
    Object.assign(server.state, { availability: 'connected', unlocked: false, account: 'two', text: '' })
    awake.accountChanged(true)
    await awake.check()
    change({ quality: 240 })
    awake.edited()
    // FTube was closed when the account changed
    const opened = client(server, awake.storage, structuredClone(device.values), undefined, device)
    Object.assign(server.state, one, { account: undefined })
    await opened.check()
    expect(server.state.text).toBe(one.text)
    server.state.account = 'one'
    await opened.check()
    expect(account().quality).not.toBe(240)
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })
    server.state.availability = 'disconnected'
    opened.accountChanged(true)
    await opened.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9, quality: 240 })
  })

  it('takes a sign-in that FKN tells of before its first answer for no switch', async () => {
    const { server, account } = await twoTabs()
    server.state.availability = 'unknown'
    const tab = client(server)
    tab.local.values.settings.quality = 240
    tab.edited()
    await tab.check()
    server.state.availability = 'connected'
    tab.accountChanged(true)
    await tab.check()
    expect(account()).toMatchObject({ theme: 'light', volume: 0.2, quality: 240 })

    // FKN tells of its own sign-in like this at every start, here with the account still locked and not named yet
    Object.assign(server.state, { unlocked: false, account: undefined })
    const again = client(server, tab.storage, structuredClone(tab.local.values), undefined, tab.local)
    const { theme } = preferences().settings
    for (const shown of ['light', theme]) {
      again.accountChanged(true)
      await again.check()
      expect(tab.local.values.settings.theme).toBe(shown)
    }
  })

  it('keeps whose a change is while FKN tells of a sign-in and not yet of whom', async () => {
    const { server, awake, account, change } = await twoTabs()
    Object.assign(server.state, { availability: 'connected', unlocked: false })
    awake.accountChanged(true)
    await awake.check()
    change({ quality: 240 })
    awake.edited()
    for (const state of [{ account: undefined }, { account: 'one', unlocked: true }]) {
      Object.assign(server.state, state)
      awake.accountChanged(true)
      await awake.check()
    }
    expect(account()).toMatchObject({ theme: 'light', quality: 240 })
  })

  it('knows a change after a reload though the storage had no room for whose it is', async () => {
    const { server, account } = await twoTabs()
    server.state.availability = 'unknown'
    const tab = client(server)
    const { storage, local } = tab
    await tab.check()
    local.values.settings.quality = 240
    const full = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('full') })
    Object.assign(server.state, { availability: 'connected', unlocked: false })
    await tab.check()
    expect(full).toHaveBeenCalled()
    full.mockRestore()
    server.state.unlocked = true
    await client(server, storage, structuredClone(local.values), undefined, local).check()
    expect(account()).toMatchObject({ theme: 'light', quality: 240 })
  })

  it('joins what two devices changed around a key reset, and uploads the picture again', async () => {
    const server = cloud()
    const images = memoryImages()
    const bytes = new Uint8Array([1, 2, 3])
    images.entries.set('bg-one', { bytes, name: 'one.png', mimeType: 'image/png' })
    const laptop = client(server, memory(), undefined, images.store)
    const phone = client(server)
    Object.assign(laptop.local.values.settings.pageBackground, { kind: 'image', imageId: 'bg-one', imageName: 'one.png' })
    for (const device of [laptop, phone]) await device.check()

    phone.local.values.settings.quality = 240
    laptop.local.values.settings.volume = 0.2
    server.state.files.clear()
    server.fs.readFileSealed.mockRejectedValueOnce(new Error(E2E_STALE_EPOCH_MESSAGE))
    for (const device of [laptop, phone, laptop]) await device.check()
    expect(server.state.files.get(backgroundImagePath('bg-one'))).toEqual(bytes)
    for (const { local } of [laptop, phone]) expect(local.values.settings).toMatchObject({ volume: 0.2, quality: 240, pageBackground: { imageId: 'bg-one' } })
  })

  it('gives an account whose file cannot be opened none of the settings of the account before', async () => {
    const { server, awake, asleep, device, account } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })
    const link = awake.storage.getItem('yt-client:settings-sync')!
    const shown = device.values
    // the other tab slept through that sign-in, and hears only of the switch to an account that reset its key
    server.state.account = 'two'
    server.fs.readFileSealed.mockRejectedValueOnce(new Error(E2E_STALE_EPOCH_MESSAGE))
    asleep.accountChanged(true)
    await asleep.check()
    for (const settings of [account(), device.values.settings]) expect(settings).toMatchObject({ theme: 'dark', volume: 0.9 })

    // no tab was open, and FKN does not tell whose account it is at first
    device.values = shown
    awake.storage.setItem('yt-client:settings-sync', link)
    server.fs.readFileSealed.mockRejectedValue(new Error(E2E_STALE_EPOCH_MESSAGE))
    const { text } = server.state
    const opened = client(server, awake.storage, structuredClone(shown), undefined, device)
    server.state.account = undefined
    await opened.check()
    expect(server.state.text).toBe(text)
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })
    server.state.account = 'two'
    await opened.check()
    for (const settings of [account(), device.values.settings]) expect(settings).toMatchObject({ theme: 'dark', volume: 0.9 })
  })

  it('keeps what is not synced yet when a tab hears late of a switch while FKN fails', async () => {
    const { server, awake, asleep, device, account, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    await asleep.check()
    const other = client(cloud())
    Object.assign(other.local.values.settings, { theme: 'device', volume: 0.6 })
    Object.assign(server.state, { account: 'two', text: JSON.stringify({ file: 'two', values: other.local.values }) })
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'device', volume: 0.6 })

    // no ID, and the key that only the other tab holds looks locked
    Object.assign(server.state, { account: undefined, unlocked: false })
    change({ quality: 240 })
    asleep.accountChanged(true)
    await asleep.check()
    Object.assign(server.state, { account: 'two', unlocked: true })
    await asleep.check()
    for (const settings of [account(), device.values.settings]) expect(settings).toMatchObject({ theme: 'device', volume: 0.6, quality: 240 })
  })

  it('forgets what the storage refused once another tab took the account apart, and not before', async () => {
    const { server, awake, asleep, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    await asleep.check()
    change({ volume: 0.3 })
    await awake.check()
    asleep.linkChanged()
    expect(asleep.forget).not.toHaveBeenCalled()

    // a switch, which the other tab handles first
    server.state.text = ''
    awake.accountChanged(true)
    await awake.check()
    asleep.linkChanged()
    expect(asleep.forget).toHaveBeenCalledTimes(1)
    server.state.availability = 'disconnected'
    awake.accountChanged(true)
    await awake.check()
    asleep.linkChanged()
    expect(asleep.forget).toHaveBeenCalledTimes(2)
  })

  it('gives the lock back at once on a sign-out, and keeps what changes while an old read still waits', async () => {
    const { server, awake, device, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    server.fs.readFileSealed.mockImplementationOnce(() => new Promise(() => {}))
    void awake.check()
    await vi.waitFor(() => expect(server.fs.readFileSealed).toHaveBeenCalledTimes(3))
    server.state.availability = 'disconnected'
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })
    change({ autoplay: false })
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', autoplay: false })
  })

  it('gives the lock back on a sign-out in FTube itself too, which FKN does not call a switch', async () => {
    const { server, awake, device, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    server.fs.readFileSealed.mockImplementationOnce(() => new Promise(() => {}))
    void awake.check()
    await vi.waitFor(() => expect(server.fs.readFileSealed).toHaveBeenCalledTimes(3))
    server.state.availability = 'disconnected'
    awake.accountChanged(false)
    await vi.waitFor(() => expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 }))
    change({ autoplay: false })
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', autoplay: false })
  })

  it('syncs a change of another tab that closed before it could, and reads nothing when that tab did it', async () => {
    vi.useFakeTimers()
    const { server, awake, asleep, account, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    await asleep.check()
    const reads = () => server.fs.readFileSealed.mock.calls.length

    change({ volume: 0.3 })
    asleep.followed()
    await awake.check()
    const before = reads()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reads()).toBe(before)

    change({ volume: 0.7 })
    asleep.followed()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(account().volume).toBe(0.7)
  })

  it('makes room for the device’s own settings before it puts them back', async () => {
    const { server, awake, device } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    const size = () => awake.storage.getItem('yt-client:settings-sync')!.length
    const linked = size()
    let room = 0
    const { theme } = device.values.settings
    const setItem = vi.spyOn(awake.storage, 'removeItem').mockImplementationOnce(() => { room = linked - size() })
    server.state.availability = 'disconnected'
    awake.accountChanged(true)
    await awake.check()
    setItem.mockRestore()
    expect(theme).toBe('light')
    expect(device.values.settings.theme).toBe('dark')
    expect(room).toBeGreaterThan(linked / 3)
  })

  it('gives a device linked before its hidden videos were synced those back at the sign-out', async () => {
    const server = cloud()
    await client(server).check()
    const images = memoryImages()
    images.entries.set('own-picture', { bytes: new Uint8Array([1]), name: 'own.png', mimeType: 'image/png' })
    const here = client(server, memory(), structuredClone(preferences()), images.store)
    await here.check()
    // the first releases kept no more than this of a device, and did not touch the rest
    const link = JSON.parse(here.storage.getItem('yt-client:settings-sync')!)
    for (const values of [link.values, link.device]) for (const key of ['dismissed', 'inboxFilters']) delete values[key]
    here.storage.setItem('yt-client:settings-sync', JSON.stringify(link))
    here.local.values = structuredClone(here.local.values)
    Object.assign(here.local.values, { dismissed: { videos: ['own'], channels: ['UCown'] } })
    Object.assign(here.local.values.settings.pageBackground, { imageId: 'own-picture', imageName: 'own.png' })

    await here.check()
    server.state.availability = 'disconnected'
    await here.check()
    expect(here.local.values.dismissed).toEqual({ videos: ['own'], channels: ['UCown'] })
    expect(here.local.values.settings.pageBackground).toMatchObject({ imageId: 'own-picture', imageName: 'own.png' })
    expect([...images.entries.keys()]).toEqual(['own-picture'])
  })

  it('waits a moment before it believes a sign-out that contradicts another tab’s new link', async () => {
    vi.useFakeTimers()
    const { server, awake, asleep, device, account, change } = await twoTabs()
    server.state.availability = 'connected'
    awake.accountChanged(true)
    await awake.check()
    change({ hoverPreview: false })
    // the tab gets the focus before FKN tells it of the sign-in
    server.state.availability = 'disconnected'
    const focus = asleep.check()
    await vi.advanceTimersByTimeAsync(100)
    server.state.availability = 'connected'
    asleep.accountChanged(true)
    await vi.advanceTimersByTimeAsync(5_000)
    await focus
    await asleep.check()
    expect(device.values.settings).toMatchObject({ theme: 'light', hoverPreview: false })
    expect(account()).toMatchObject({ theme: 'light', hoverPreview: false })
  })

  it('leaves the device as it was when the browser has no room for the first link', async () => {
    const { server, awake, device } = await twoTabs()
    server.state.availability = 'connected'
    const setItem = vi.spyOn(awake.storage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })
    setItem.mockRestore()
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'light', volume: 0.2 })
    server.state.availability = 'disconnected'
    awake.accountChanged(true)
    await awake.check()
    expect(device.values.settings).toMatchObject({ theme: 'dark', volume: 0.9 })
  })

  it('leaves none of the account’s background pictures in this browser after a sign-out', async () => {
    const server = cloud()
    const phoneImages = memoryImages()
    const phone = client(server, memory(), structuredClone(preferences()), phoneImages.store)
    const images = memoryImages()
    const here = client(server, memory(), structuredClone(preferences()), images.store)
    for (const id of ['pic-1', 'pic-2']) {
      await phoneImages.store.save(id, new Uint8Array([1, 2, 3]), id)
      phone.local.values.settings.pageBackground = { ...phone.local.values.settings.pageBackground, kind: 'image', imageId: id, imageName: id }
      await phone.check()
      await here.check()
    }
    await vi.waitFor(() => expect([...images.entries.keys()]).toEqual(['pic-2']))
    // the sign-out comes while the next one is being stored
    await phoneImages.store.save('pic-3', new Uint8Array([1, 2, 3]), 'pic-3')
    phone.local.values.settings.pageBackground = { ...phone.local.values.settings.pageBackground, imageId: 'pic-3', imageName: 'pic-3' }
    await phone.check()
    const save = vi.mocked(images.store.save).getMockImplementation()!
    vi.mocked(images.store.save).mockImplementationOnce(async (...args) => {
      const saved = await save(...args)
      server.state.availability = 'disconnected'
      here.accountChanged(true)
      return saved
    })
    await here.check()
    await here.check()
    await vi.waitFor(() => expect([...images.entries.keys()]).toEqual([]))
  })

  it('leaves no picture behind that never reached the account, or whose link had no room', async () => {
    const server = cloud()
    const picture = (values: ReturnType<typeof preferences>, id: string) =>
      Object.assign(values.settings.pageBackground, { kind: 'image', imageId: id, imageName: id })
    const phoneImages = memoryImages()
    const phone = client(server, memory(), structuredClone(preferences()), phoneImages.store)
    await phone.check()
    const images = memoryImages()
    const here = client(server, memory(), structuredClone(preferences()), images.store)
    await here.check()
    await images.store.save('new-here', new Uint8Array([1, 2, 3]), 'new-here')
    picture(here.local.values, 'new-here')
    server.state.availability = 'disconnected'
    here.accountChanged(true)
    await here.check()
    expect([...images.entries.keys()]).toEqual([])

    server.state.availability = 'connected'
    await phoneImages.store.save('pic', new Uint8Array([1, 2, 3]), 'pic')
    picture(phone.local.values, 'pic')
    await phone.check()
    vi.spyOn(here.storage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    here.accountChanged(true)
    await here.check()
    expect(images.store.save).toHaveBeenLastCalledWith('pic', expect.anything(), 'pic')
    expect([...images.entries.keys()]).toEqual([])
  })

  it('keeps the mark of a choice made before the first sync, without which it reads as never made', async () => {
    const server = cloud()
    await client(server).check()
    const storage = memory()
    const start = structuredClone(preferences())
    Object.assign(start.settings, { theme: 'light', themeChosen: true, captionsEnabled: true, captionsChosen: true, appIcon: 'dark', appIconChosen: true })
    const device = client(server, storage, structuredClone(start))
    Object.assign(device.local.values.settings, { theme: 'dark', captionsEnabled: false, appIcon: 'light' })
    // the choices were made after this tab read the device, and before it first reached the account
    const tab = createSettingsSync({
      fs: server.fs, accountId: server.accountId, storage, read: () => device.local.values, apply: next => { device.local.values = next },
      lock: work => work(), initial: start,
    })
    await tab.check()
    const choices = { theme: 'dark', themeChosen: true, captionsEnabled: false, captionsChosen: true, appIcon: 'light', appIconChosen: true }
    expect(device.local.values.settings).toMatchObject(choices)
    expect(JSON.parse(server.state.text).values.settings).toMatchObject(choices)
  })

  it('merges dismissed videos and channels concurrently and propagates undismiss and restore all', async () => {
    const server = cloud()
    const one = client(server)
    const two = client(server)
    await one.check()
    await two.check()

    one.local.values.dismissed = { videos: ['v1'], channels: ['UC1'] }
    two.local.values.dismissed = { videos: ['v2'], channels: ['UC2'] }
    await one.check()
    await two.check()
    await one.check()

    expect(one.local.values.dismissed.videos).toEqual(['v1', 'v2'])
    expect(one.local.values.dismissed.channels).toEqual(['UC1', 'UC2'])
    expect(two.local.values.dismissed.videos).toEqual(['v1', 'v2'])
    expect(two.local.values.dismissed.channels).toEqual(['UC1', 'UC2'])

    one.local.values.dismissed = { videos: ['v2'], channels: ['UC1', 'UC2'] }
    await one.check()
    await two.check()
    expect(two.local.values.dismissed).toEqual({ videos: ['v2'], channels: ['UC1', 'UC2'] })

    two.local.values.dismissed = { videos: [], channels: [] }
    await two.check()
    await one.check()
    expect(one.local.values.dismissed).toEqual({ videos: [], channels: [] })

    server.state.availability = 'disconnected'
    await one.check()
    expect(one.local.values.dismissed).toEqual({ videos: [], channels: [] })
  })

  it('merges hashed inboxFilters concurrently without raw handles and prunes empty hashes', async () => {
    const server = cloud()
    const hashA = 'a'.repeat(64)
    const hashB = 'b'.repeat(64)
    const one = client(server)
    const two = client(server)
    await one.check()
    await two.check()

    one.local.values.inboxFilters = { [hashA]: { UC1: ['VIDEO'] } }
    two.local.values.inboxFilters = { [hashA]: { UC2: ['POST'] }, [hashB]: { UC3: ['LIVESTREAM'] } }
    await one.check()
    await two.check()
    await one.check()

    expect(one.local.values.inboxFilters).toEqual({
      [hashA]: { UC1: ['VIDEO'], UC2: ['POST'] },
      [hashB]: { UC3: ['LIVESTREAM'] },
    })

    // Removing the last channel under hashB prunes the empty hash across devices.
    two.local.values.inboxFilters = { [hashA]: { UC1: ['VIDEO'], UC2: ['POST'] } }
    await two.check()
    await one.check()
    expect(one.local.values.inboxFilters).toEqual({
      [hashA]: { UC1: ['VIDEO'], UC2: ['POST'] },
    })
  })

  it('upgrades legacy 7-key cloud files cleanly, keeps unknown future keys, and recovers from stale epoch and corrupt local link', async () => {
    const server = cloud()
    const { dismissed: _d, inboxFilters: _i, ...legacySeven } = structuredClone(preferences())
    server.state.text = JSON.stringify({
      file: 'legacy-file',
      values: { ...legacySeven, futureSection: { flag: true } },
    })
    server.state.revision = 1

    const localStorage = memory()
    localStorage.setItem('yt-client:settings-sync', '{not-json')
    const tab = client(server, localStorage)
    await tab.check()
    expect(tab.local.values.dismissed).toEqual({ videos: [], channels: [] })
    expect(tab.local.values.inboxFilters).toEqual({})

    tab.local.values.dismissed = { videos: ['abc'], channels: [] }
    await tab.check()
    const saved = JSON.parse(server.state.text) as { values: Record<string, unknown> }
    expect(saved.values.futureSection).toEqual({ flag: true })
    expect(saved.values.dismissed).toEqual({ videos: ['abc'], channels: [] })

    // Key reset (stale epoch) rewrites a fresh cloud file instead of failing permanently.
    server.fs.readFileSealed.mockRejectedValueOnce(new Error(E2E_STALE_EPOCH_MESSAGE))
    await tab.check()
    const refreshed = JSON.parse(server.state.text) as { file: string, values: Record<string, unknown> }
    expect(refreshed.file).toBe('legacy-file')
    expect(refreshed.values.dismissed).toEqual({ videos: ['abc'], channels: [] })
  })
})
