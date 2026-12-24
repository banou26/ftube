import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  AUTH_SOURCE_KEY,
  AUTH_USER_KEY,
  CHANNEL_KEY,
  clearSignedIn,
  endSharedSignIn,
  ensureSignedIn,
  forgetAuthUser,
  forgetChannel,
  markSignedIn,
  noteAccount,
  noteEngine,
  readAuthSource,
  readAuthUser,
  readAuthUserIndex,
  readChannel,
  SIGNED_IN_KEY,
  storeAuthUser,
  storeChannel,
  subscribeSignedIn,
  usesAccount,
  usesOwnPlaylists,
} from '../../../src/engine/signed-in'
import { BRAND_PAGE_ID, OTHER_PAGE_ID } from '../fixtures/accounts-list'

const stubStorage = () => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
  return store
}

describe('the stored channel', () => {
  let store: Map<string, string>

  beforeEach(() => {
    store = stubStorage()
  })

  afterEach(() => vi.unstubAllGlobals())

  it('reads back the page ID it stored, and nothing once the account\'s own channel is picked', () => {
    storeChannel(BRAND_PAGE_ID)
    expect(store.get(CHANNEL_KEY)).toBe(BRAND_PAGE_ID)
    expect(readChannel()).toBe(BRAND_PAGE_ID)
    storeChannel()
    expect(store.has(CHANNEL_KEY)).toBe(false)
    expect(readChannel()).toBeUndefined()
  })

  it('reads a value that is not all digits as no channel', () => {
    for (const value of ['', 'abc', `${BRAND_PAGE_ID}\r\nx-other: 1`, ' 1']) {
      store.set(CHANNEL_KEY, value)
      expect(readChannel()).toBeUndefined()
    }
  })

  it('goes with the signed-in flag: a sign-out removes both, and a sign-in starts on the account\'s own channel', () => {
    markSignedIn()
    storeChannel(BRAND_PAGE_ID)
    clearSignedIn()
    expect(store.has(SIGNED_IN_KEY)).toBe(false)
    expect(store.has(CHANNEL_KEY)).toBe(false)

    storeChannel(BRAND_PAGE_ID)
    markSignedIn()
    expect(store.get(SIGNED_IN_KEY)).toBe('1')
    expect(store.has(CHANNEL_KEY)).toBe(false)
  })

  it('is forgotten only while it is still the one named, so a pick made since in another tab stays', () => {
    storeChannel(OTHER_PAGE_ID)
    forgetChannel(BRAND_PAGE_ID)
    expect(readChannel()).toBe(OTHER_PAGE_ID)
    forgetChannel(OTHER_PAGE_ID)
    expect(readChannel()).toBeUndefined()
  })
})

describe('the stored channel without storage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads as no channel, and writing it throws nothing', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('SecurityError') },
      setItem: () => { throw new Error('SecurityError') },
      removeItem: () => { throw new Error('SecurityError') },
    })
    expect(readChannel()).toBeUndefined()
    expect(() => storeChannel(BRAND_PAGE_ID)).not.toThrow()
    expect(() => storeChannel()).not.toThrow()
    expect(() => forgetChannel(BRAND_PAGE_ID)).not.toThrow()
    expect(readAuthUser()).toBeUndefined()
    expect(readAuthUserIndex()).toBe(0)
    expect(() => storeAuthUser('1')).not.toThrow()
    expect(() => storeAuthUser()).not.toThrow()
    expect(() => forgetAuthUser('1')).not.toThrow()
  })
})

describe('the stored Google authuser index', () => {
  let store: Map<string, string>

  beforeEach(() => {
    store = stubStorage()
  })

  afterEach(() => vi.unstubAllGlobals())

  it('stores positive integer indices and clears index 0 as absence', () => {
    storeAuthUser('2')
    expect(store.get(AUTH_USER_KEY)).toBe('2')
    expect(readAuthUser()).toBe('2')
    expect(readAuthUserIndex()).toBe(2)

    storeAuthUser('0')
    expect(store.has(AUTH_USER_KEY)).toBe(false)
    expect(readAuthUser()).toBeUndefined()
    expect(readAuthUserIndex()).toBe(0)
  })

  it('ignores zero, negative, non-numeric, and unsafe values', () => {
    for (const value of ['', '0', '-1', 'abc', '1\r\nx: 2', ' 1', '9007199254740992']) {
      store.set(AUTH_USER_KEY, value)
      expect(readAuthUser()).toBeUndefined()
      expect(readAuthUserIndex()).toBe(0)
    }
  })

  it('clears with markSignedIn/clearSignedIn, preserves on ensureSignedIn, and forgets only matching index', () => {
    markSignedIn()
    storeAuthUser('1')
    storeChannel(BRAND_PAGE_ID)
    ensureSignedIn()
    expect(store.get(SIGNED_IN_KEY)).toBe('1')
    expect(readAuthUser()).toBe('1')
    expect(readChannel()).toBe(BRAND_PAGE_ID)

    forgetAuthUser('2')
    expect(readAuthUser()).toBe('1')
    forgetAuthUser('1')
    expect(readAuthUser()).toBeUndefined()

    storeAuthUser('3')
    markSignedIn()
    expect(store.has(AUTH_USER_KEY)).toBe(false)

    storeAuthUser('2')
    clearSignedIn()
    expect(store.has(SIGNED_IN_KEY)).toBe(false)
    expect(store.has(AUTH_USER_KEY)).toBe(false)
  })
})

describe('the stored auth source', () => {
  let store: Map<string, string>

  beforeEach(() => {
    store = stubStorage()
  })

  afterEach(() => vi.unstubAllGlobals())

  it('defaults to cloud, names the jar when marked or ensured, and clears with clearSignedIn', () => {
    expect(readAuthSource()).toBe('cloud')

    markSignedIn('browser')
    expect(store.get(SIGNED_IN_KEY)).toBe('1')
    expect(store.get(AUTH_SOURCE_KEY)).toBe('browser')
    expect(readAuthSource()).toBe('browser')

    ensureSignedIn()
    expect(readAuthSource()).toBe('browser')

    ensureSignedIn('cloud')
    expect(store.get(AUTH_SOURCE_KEY)).toBe('synced')
    expect(readAuthSource()).toBe('cloud')

    ensureSignedIn('browser')
    expect(readAuthSource()).toBe('browser')

    markSignedIn()
    expect(store.get(AUTH_SOURCE_KEY)).toBe('synced')
    expect(readAuthSource()).toBe('cloud')

    markSignedIn('browser')
    clearSignedIn()
    expect(store.has(SIGNED_IN_KEY)).toBe(false)
    expect(store.has(AUTH_SOURCE_KEY)).toBe(false)
    expect(readAuthSource()).toBe('cloud')
  })
})

it('ends only a sign-in that names no jar, which is in the one that every fkn.app app shares', () => {
  const store = stubStorage()
  expect(endSharedSignIn()).toBe(false)
  for (const source of ['cloud', 'browser'] as const) {
    markSignedIn(source)
    expect(endSharedSignIn(), source).toBe(false)
    expect(store.get(SIGNED_IN_KEY), source).toBe('1')
  }
  store.delete(AUTH_SOURCE_KEY)
  store.set(CHANNEL_KEY, BRAND_PAGE_ID)
  expect(endSharedSignIn()).toBe(true)
  expect([...store.keys()]).toEqual([])
  vi.unstubAllGlobals()
})

describe('whose the page is', () => {
  beforeEach(() => {
    stubStorage()
    noteAccount()
  })
  afterEach(() => vi.unstubAllGlobals())
  const whose = () => usesAccount() ? 'account' : usesOwnPlaylists() ? 'nobody' : 'waits'

  it('goes by the stored sign-in, then by the first engine, then by what the session answers', () => {
    expect(whose()).toBe('nobody')
    markSignedIn()
    expect(whose()).toBe('account')
    noteEngine(false)
    expect(whose()).toBe('waits')
    // the page shows what the session said, whatever a later engine finds
    noteEngine(true)
    expect(whose()).toBe('waits')
    noteAccount(true)
    noteEngine(false)
    expect(whose()).toBe('account')
  })

  it('is nobody’s once the sign-in ended, and the account’s again after a sign-out that failed', () => {
    let told = 0
    const stop = subscribeSignedIn(() => { told += 1 })
    markSignedIn()
    noteAccount(true)
    clearSignedIn()
    expect([whose(), told]).toEqual(['nobody', 3])
    markSignedIn()
    expect([whose(), told]).toEqual(['account', 4])
    stop()
    clearSignedIn()
    expect(told).toBe(4)
  })
})

it('a page that plays as nobody leaves the stored sign-in alone (APP-2239)', async () => {
  const store = stubStorage()
  markSignedIn('browser')
  vi.resetModules()
  const page = await import('../../../src/engine/signed-in')
  expect(page.usesAccount()).toBe(true)
  page.playAsNobody()
  expect(page.readSignedIn()).toBe(false)
  expect(page.usesAccount()).toBe(false)
  expect(store.get(SIGNED_IN_KEY)).toBe('1')
  vi.unstubAllGlobals()
})
