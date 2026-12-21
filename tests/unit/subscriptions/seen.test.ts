import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const load = async (stored?: unknown) => {
  vi.resetModules()
  const storage = new Map<string, string>()
  if (stored !== undefined) {
    storage.set('yt-client:seen-subscriptions', typeof stored === 'string' ? stored : JSON.stringify(stored))
  }
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value)
    },
    removeItem: (key: string) => {
      storage.delete(key)
    },
  })
  const seen = await import('../../../src/subscriptions/seen')
  return { storage, ...seen }
}

describe('seen subscriptions store', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('preserves the prior visit during a guide click and route mount, then clears it on account change', async () => {
    const { markSubscriptionSeen, getPreviousSubscriptionSeenAt, getSubscriptionSeenAt, clearSeenSubscriptions } = await load()
    const first = 1_700_000_000_000
    const next = first + 5_000
    markSubscriptionSeen('UC1', first)
    expect(getPreviousSubscriptionSeenAt('UC1', first + 1)).toBeUndefined()
    expect(getPreviousSubscriptionSeenAt('UC1', next)).toBe(first)
    markSubscriptionSeen('UC1', next)
    markSubscriptionSeen('UC1', next + 50)
    expect(getPreviousSubscriptionSeenAt('UC1', next + 100)).toBe(first)
    expect(getSubscriptionSeenAt('UC1', next + 100)).toBe(next)
    expect(getPreviousSubscriptionSeenAt('UC2', next + 100)).toBeUndefined()
    clearSeenSubscriptions()
    expect(getPreviousSubscriptionSeenAt('UC1', next + 101)).toBeUndefined()
  })

  it('marks, persists, expires after TTL, and clears seen channel markers', async () => {
    const t0 = 1_700_000_000_000
    const {
      storage,
      SEEN_TTL_MS,
      markSubscriptionSeen,
      isSubscriptionSeen,
      clearSeenSubscriptions,
    } = await load()

    expect(isSubscriptionSeen('UC02', t0)).toBe(false)
    markSubscriptionSeen('UC02', t0)
    expect(isSubscriptionSeen('UC02', t0 + 1_000)).toBe(true)
    expect(storage.has('yt-client:seen-subscriptions')).toBe(true)

    expect(isSubscriptionSeen('UC02', t0 + SEEN_TTL_MS - 1)).toBe(true)
    expect(isSubscriptionSeen('UC02', t0 + SEEN_TTL_MS)).toBe(false)

    clearSeenSubscriptions()
    expect(storage.has('yt-client:seen-subscriptions')).toBe(false)
    expect(isSubscriptionSeen('UC02', t0 + 1_000)).toBe(false)
  })

  it('reads the channel of a path, and starts over from a broken store', async () => {
    const { isSubscriptionSeen, channelIdFromPath } = await load('{bad json')
    expect(isSubscriptionSeen('UC02', 1_700_000_000_000)).toBe(false)
    expect(channelIdFromPath('/channel/UC02')).toBe('UC02')
    expect(channelIdFromPath('/channel/UC02/videos')).toBe('UC02')
    expect(channelIdFromPath('/channel/@viewer')).toBeUndefined()
    expect(channelIdFromPath('/@handle')).toBeUndefined()
  })
})

describe('the dot of a visited channel', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const t0 = 1_700_000_000_000
  const guide = (hasNewContent: boolean) => [{ id: 'UC1', hasNewContent }]
  /** Pages of one browser, each with its own guide answer. */
  const browser = () => {
    const storage = new Map<string, string>()
    return async () => {
      vi.resetModules()
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
        removeItem: (key: string) => void storage.delete(key),
      })
      return import('../../../src/subscriptions/seen')
    }
  }

  it('shows again for an upload after YouTube took the visit in, only in a page that read its guide since', async () => {
    const open = browser()
    const older = await open()
    older.reconcileSeenSubscriptions(guide(true), t0)
    older.markSubscriptionSeen('UC1', t0 + 1_000)
    expect(older.isSubscriptionSeen('UC1', t0 + 1_000)).toBe(true)

    // the next page's guide knows of the visit
    const second = await open()
    second.reconcileSeenSubscriptions(guide(false), t0 + 60_000)
    // the older page still shows its first answer, also when it draws its guide again
    older.reconcileSeenSubscriptions(guide(true), t0 + 70_000)
    expect(older.isSubscriptionSeen('UC1', t0 + 70_000)).toBe(true)

    // a new upload
    const third = await open()
    third.reconcileSeenSubscriptions(guide(true), t0 + 120_000)
    expect(third.isSubscriptionSeen('UC1', t0 + 120_000)).toBe(false)
    expect(older.isSubscriptionSeen('UC1', t0 + 120_000)).toBe(true)
    third.markSubscriptionSeen('UC1', t0 + 130_000)
    expect(third.isSubscriptionSeen('UC1', t0 + 130_000)).toBe(true)
  })

  it('stays away in a page left open for days, which still shows its first guide', async () => {
    const open = browser()
    const page = await open()
    page.reconcileSeenSubscriptions(guide(true), t0)
    page.markSubscriptionSeen('UC1', t0 + 1_000)
    const later = t0 + 3 * page.SEEN_TTL_MS
    page.reconcileSeenSubscriptions(guide(true), later)
    expect(page.isSubscriptionSeen('UC1', later)).toBe(true)
    page.clearSeenSubscriptions()
    expect(page.isSubscriptionSeen('UC1', later)).toBe(false)
  })

  it('keeps the time of the visit, and is not brought back by a guide read before it', async () => {
    const open = browser()
    const page = await open()
    page.reconcileSeenSubscriptions(guide(false), t0)
    page.markSubscriptionSeen('UC1', t0 + 1_000)
    // drawn again from the cache
    page.reconcileSeenSubscriptions(guide(false), t0 + 2_000)
    const next = await open()
    next.reconcileSeenSubscriptions(guide(true), t0 + 3_000)
    expect(next.isSubscriptionSeen('UC1', t0 + 3_000)).toBe(true)

    const later = await open()
    later.reconcileSeenSubscriptions(guide(false), t0 + 60_000)
    expect(later.getSubscriptionSeenAt('UC1', t0 + 60_000)).toBe(t0 + 1_000)
    expect(later.subscriptionVisits(t0 + 60_000)).toEqual({ UC1: t0 + 1_000 })
  })
})
