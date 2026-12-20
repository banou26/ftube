import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { createPlayerProfile, switchPlayerProfile } from '../../src/player/control-profiles'
import { preferences } from '../../src/preferences'
import { createSettingsSync, SETTINGS_PATH } from '../../src/settings-sync'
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
    text: '',
    revision: 0,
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
      writeFile: vi.fn(async (path: string, text: unknown, options?: { ifUpdatedAt?: string | null } | string | null) => {
        expect(path).toBe(SETTINGS_PATH)
        if (!options || typeof options === 'string' || options.ifUpdatedAt !== (state.text ? String(state.revision) : null)) throw conflict
        state.text = String(text)
        state.revision++
      }),
    },
  }
  return { fs, state }
}

const client = (server: ReturnType<typeof cloud>, storage = memory(), initial = structuredClone(preferences())) => {
  const local = { values: initial }
  const sync = createSettingsSync({
    fs: server.fs, storage, read: () => local.values, apply: next => { local.values = next },
    lock: work => work(),
  })
  return { ...sync, local, storage }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
  resetFeedViewSettings()
})

describe('FKN settings', () => {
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
      fs: server.fs,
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
      fs: server.fs, storage: sharedStorage, read: () => sharedLocal.values,
      apply: next => { sharedLocal.values = next }, lock: work => work(),
    })
    const tabB = createSettingsSync({
      fs: server.fs, storage: sharedStorage, read: () => sharedLocal.values,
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
      fs: server.fs,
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
})
