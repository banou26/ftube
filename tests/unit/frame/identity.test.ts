import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const botguard = vi.hoisted(() => ({
  clearStoredTokens: vi.fn(),
  resetPoTokenSession: vi.fn(async () => {}),
}))

vi.mock('../../../src/frame/botguard', () => botguard)

import { LAST_PLAYER_KEY } from '../../../src/engine/last-player'
import { catalogContextKey, GVS_ORIGIN_KEY, resetIdentity, VISITOR_DATA_KEY } from '../../../src/frame/identity'

const createFakeStorage = () => {
  const store = new Map<string, string>()
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  }
}

const createFakeIndexedDb = () => {
  const deleted: unknown[] = []
  const transaction = {
    oncomplete: undefined as (() => void) | undefined,
    onerror: undefined as (() => void) | undefined,
    onabort: undefined as (() => void) | undefined,
    objectStore: () => ({
      delete: (key: unknown) => {
        deleted.push(key)
        queueMicrotask(() => transaction.oncomplete?.())
      },
    }),
  }
  const database = {
    closed: false,
    close() {
      this.closed = true
    },
    transaction: (store: string, mode: string) => {
      void store
      void mode
      return transaction
    },
  }
  return {
    deleted,
    database,
    open: () => {
      const request = {
        result: database,
        onsuccess: undefined as (() => void) | undefined,
        onerror: undefined as (() => void) | undefined,
      }
      queueMicrotask(() => request.onsuccess?.())
      return request
    },
  }
}

describe('resetIdentity', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    botguard.clearStoredTokens.mockClear()
    botguard.resetPoTokenSession.mockClear()
  })

  it('clears identity-bound storage, resets the minter and drops the cached innertube session', async () => {
    const storage = createFakeStorage()
    storage.setItem(VISITOR_DATA_KEY, 'visitor')
    storage.setItem(GVS_ORIGIN_KEY, 'https://gvs.example')
    for (const signedIn of [true, false]) storage.setItem(catalogContextKey(signedIn), JSON.stringify({ v: 1 }))
    storage.setItem(LAST_PLAYER_KEY, JSON.stringify({ playerId: 'abc12345', signatureTimestamp: 20788, savedAt: Date.now() }))
    storage.setItem('yt-client:unrelated', 'keep')
    vi.stubGlobal('localStorage', storage)
    const idb = createFakeIndexedDb()
    vi.stubGlobal('indexedDB', idb)
    await resetIdentity()
    expect(storage.store.has(VISITOR_DATA_KEY)).toBe(false)
    expect(storage.store.has(GVS_ORIGIN_KEY)).toBe(false)
    for (const signedIn of [true, false]) expect(storage.store.has(catalogContextKey(signedIn))).toBe(false)
    expect(storage.store.has(LAST_PLAYER_KEY)).toBe(false)
    expect(storage.store.get('yt-client:unrelated')).toBe('keep')
    expect(botguard.clearStoredTokens).toHaveBeenCalledOnce()
    expect(botguard.resetPoTokenSession).toHaveBeenCalledOnce()
    expect(idb.deleted).toEqual(['innertube_session_data'])
    expect(idb.database.closed).toBe(true)
  })

  it('still resets tokens when storage and indexedDB are unavailable', async () => {
    await expect(resetIdentity()).resolves.toBeUndefined()
    expect(botguard.clearStoredTokens).toHaveBeenCalledOnce()
    expect(botguard.resetPoTokenSession).toHaveBeenCalledOnce()
  })
})
