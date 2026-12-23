import type { FknLib } from '../../../src/groups/sync-live'

import { E2E_STALE_EPOCH_MESSAGE } from '@fkn/lib/messages'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const mockState = vi.hoisted(() => ({
  availability: 'disconnected' as 'connected' | 'disconnected' | 'unknown',
  unlocked: true,
  enrolled: true,
  readFileError: undefined as Error | undefined,
  refused: undefined as string | undefined,
  info: null as { id: string | null } | null | Promise<{ id: string }>,
  sealedError: undefined as Error | undefined,
  onChange: vi.fn(async () => () => {}),
}))

vi.mock('../../../src/engine/platform', () => ({ startPlatform: async () => ({}) }))
vi.mock('@fkn/lib/account', () => ({ onChange: mockState.onChange, info: async () => mockState.info }))
vi.mock('@fkn/lib/cloud/fs', () => ({
  availability: async () => mockState.availability,
  encryption: async () => ({ unlocked: mockState.unlocked, enrolled: mockState.enrolled, keyEpoch: null }),
  isNotFound: (error: unknown) => (error as { code?: string } | null)?.code === 'STORAGE_NOT_FOUND',
  isConflict: () => false,
  readFileSealed: async () => { throw mockState.sealedError ?? Object.assign(new Error('not found'), { code: 'STORAGE_NOT_FOUND' }) },
  promises: {
    readFile: async () => {
      if (mockState.readFileError) throw mockState.readFileError
      const err = Object.assign(new Error('not found'), { code: 'STORAGE_NOT_FOUND' })
      throw err
    },
    writeFile: async (path: string) => {
      if (path === mockState.refused) throw new Error('storage: full')
    },
  },
  unlock: async () => true,
}))

afterEach(() => {
  mockState.availability = 'disconnected'
  mockState.unlocked = true
  mockState.enrolled = true
  mockState.readFileError = undefined
  mockState.refused = undefined
  mockState.info = null
  mockState.sealedError = undefined
  mockState.onChange.mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const installStorageGlobals = () => {
  const docTarget = new EventTarget()
  const winTarget = new EventTarget()
  const store = new Map<string, string>()
  const localStorage: Storage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: key => void store.delete(key),
    clear: () => store.clear(),
    key: index => [...store.keys()][index] ?? null,
    get length() { return store.size },
  }
  vi.stubGlobal('document', Object.assign(docTarget, { visibilityState: 'visible' }))
  vi.stubGlobal('window', Object.assign(winTarget, { localStorage }))
  return { docTarget, winTarget }
}

describe('readFkn', () => {
  // account.info() answers null for a sign out and for an FKN that failed alike
  const lib = (availability: 'connected' | 'disconnected' | 'unknown', { unlocked = true, enrolled = true } = {}) => ({
    account: { info: async () => null },
    fs: { availability: async () => availability, encryption: async () => ({ unlocked, enrolled, keyEpoch: null }) },
  }) as unknown as FknLib

  it('reads signed in or out only from an answer, so a failing FKN shows no FKN row', async () => {
    const { readFkn } = await import('../../../src/groups/sync-live')
    expect(await readFkn(lib('unknown'))).toBeUndefined()
    expect(await readFkn(lib('disconnected'))).toMatchObject({ signedIn: false, locked: false })
    expect(await readFkn(lib('connected'))).toMatchObject({ signedIn: true, locked: false })
    expect(await readFkn(lib('connected', { unlocked: false, enrolled: true }))).toMatchObject({ signedIn: true, locked: true })
    expect(await readFkn(lib('connected', { unlocked: false, enrolled: false }))).toMatchObject({ signedIn: true, locked: false })
  })
})

describe('startGroupSync', () => {
  it('starts only where navigator.locks exists and sets unavailable status on failure', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {} })
    vi.stubGlobal('window', { addEventListener: () => {} })

    vi.stubGlobal('navigator', {})
    const unlocked = await import('../../../src/groups/sync-live')
    await expect(unlocked.startGroupSync()).rejects.toThrow('navigator.locks')
    expect(unlocked.getGroupSyncStatus().state).toBe('unavailable')
    expect(mockState.onChange).not.toHaveBeenCalled()

    // the control: the same start in a page that has the lock
    vi.resetModules()
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, work: () => Promise<void>) => work() } })
    const locked = await import('../../../src/groups/sync-live')
    await locked.startGroupSync()
    expect(mockState.onChange).toHaveBeenCalledTimes(1)
  })

  it('tracks live sync state across locked, synced, unknown retry backoff, error, and focus checks', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { winTarget } = installStorageGlobals()
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, work: () => Promise<void>) => work() } })
    mockState.availability = 'unknown'

    const { getGroupSyncStatus, startGroupSync, subscribeGroupSyncStatus } = await import('../../../src/groups/sync-live')
    const seen: string[] = []
    const unsubscribe = subscribeGroupSyncStatus(next => seen.push(`${next.state}:${next.syncing}`))

    await startGroupSync()
    await vi.advanceTimersByTimeAsync(0)
    expect(getGroupSyncStatus().state).toBe('unavailable')

    // Startup retry fires after 5s when availability returned unknown, picking up locked state once connected.
    mockState.availability = 'connected'
    mockState.unlocked = false
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.advanceTimersByTimeAsync(0)
    expect(getGroupSyncStatus().state).toBe('locked')
    expect(getGroupSyncStatus().lib).toBeDefined()

    // Focusing the window pulls again once unlocked.
    mockState.unlocked = true
    winTarget.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(getGroupSyncStatus().state).toBe('synced')

    // Read errors surface as error state without dropping lib.
    mockState.readFileError = new Error('transient error')
    winTarget.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(getGroupSyncStatus().state).toBe('error')
    expect(warn).toHaveBeenCalled()

    unsubscribe()
    expect(seen).toContain('locked:true')
    expect(seen).toContain('synced:true')
    expect(seen).toContain('error:true')
  })

  it('says so when the watch history alone cannot be saved', async () => {
    vi.resetModules()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    installStorageGlobals()
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, work: () => Promise<void>) => work() } })
    mockState.availability = 'connected'
    const { getGroupSyncStatus, startGroupSync } = await import('../../../src/groups/sync-live')
    const { HISTORY_FILE, watchedStore } = await import('../../../src/history/watched')
    const { check } = await startGroupSync()
    await check()
    expect(getGroupSyncStatus().state).toBe('synced')

    mockState.refused = HISTORY_FILE.path
    watchedStore.add({ id: 'one', title: 'One' })
    await check()
    expect(getGroupSyncStatus().state).toBe('error')
    mockState.refused = undefined
    await check()
    expect(getGroupSyncStatus().state).toBe('synced')
  })

  it('takes the lists and settings of another account away as soon as FKN names the one signed in', async () => {
    vi.resetModules()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    installStorageGlobals()
    vi.stubGlobal('localStorage', window.localStorage)
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, work: () => Promise<void>) => work() } })
    Object.assign(mockState, { availability: 'connected', info: { id: 'ann' } })
    const { startGroupSync } = await import('../../../src/groups/sync-live')
    const { groupStore } = await import('../../../src/groups/store')
    const { watchedStore } = await import('../../../src/history/watched')
    const { hasSettingsLink } = await import('../../../src/settings-sync')
    const { check } = await startGroupSync()
    await check()
    groupStore.createGroup({ name: 'Music' })
    watchedStore.add({ id: 'one', title: 'One' })
    await check()
    const kept = () => [groupStore.getGroups().length, watchedStore.videos().length, hasSettingsLink(localStorage)]
    expect(kept()).toEqual([1, 1, true])

    // locked, so no file says whose they are
    mockState.unlocked = false
    for (const info of [null, { id: null }, { id: 'ann' }]) {
      mockState.info = info
      await check()
      expect(kept()).toEqual([1, 1, true])
    }
    mockState.info = { id: 'bob' }
    await check()
    expect(kept()).toEqual([0, 0, false])
  })

  it('holds on to the ID that FKN told until it tells of another account, and never waits long for one', async () => {
    vi.useFakeTimers()
    vi.resetModules()
    installStorageGlobals()
    vi.stubGlobal('localStorage', window.localStorage)
    vi.stubGlobal('navigator', { locks: { request: async (_name: string, work: () => Promise<void>) => work() } })
    Object.assign(mockState, { availability: 'connected', info: { id: 'ann' } })
    const { getGroupSyncStatus, startGroupSync } = await import('../../../src/groups/sync-live')
    const { SETTINGS_LINK } = await import('../../../src/settings-sync')
    const { check } = await startGroupSync()
    const took = async () => {
      let [ms, done] = [0, false]
      void check().then(() => { done = true })
      await vi.advanceTimersByTimeAsync(0)
      for (; !done && ms < 20_000; ms += 100) await vi.advanceTimersByTimeAsync(100)
      return ms
    }
    const named = () => JSON.parse(localStorage.getItem(SETTINGS_LINK)!).account
    expect([await took(), named()]).toEqual([0, 'ann'])

    // no key opens the file any more, so only the ID says that the settings are still this account's
    mockState.info = new Promise(() => {})
    mockState.sealedError = new Error(E2E_STALE_EPOCH_MESSAGE)
    expect([await took(), getGroupSyncStatus().settingsState, named()]).toEqual([500, 'synced', 'ann'])

    const [tell] = mockState.onChange.mock.calls[0] as unknown as [(change: { switched: boolean }) => void]
    tell({ switched: true })
    expect([await took(), named()]).toEqual([3_000, undefined])

    // asked before somebody else signed in, and answered after
    let answer = (_info: { id: string }) => {}
    mockState.info = new Promise((resolve) => { answer = resolve })
    void check()
    await vi.advanceTimersByTimeAsync(0)
    mockState.info = null
    tell({ switched: true })
    answer({ id: 'ann' })
    expect([await took(), named()]).toEqual([0, undefined])
  })
})
