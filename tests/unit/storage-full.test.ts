import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const changes: [string, () => Promise<unknown>][] = [
  ['a setting', async () => (await import('../../src/settings')).updateSettings({ autoplay: false })],
  ['a hidden video', async () => (await import('../../src/components/dismissed-videos')).dismissVideo('dockvid0001')],
  ['a blocked word', async () => (await import('../../src/feeds/settings')).addBlockedKeyword('spoiler')],
]

/** Whether a person hears of a full storage once `change` is made. */
const told = async (change: () => Promise<unknown>) => {
  const { storageFull } = await import('../../src/account/kept')
  await change()
  return Promise.race([storageFull.then(() => true), new Promise(resolve => { setTimeout(resolve, 0, false) })])
}

describe('what cannot be kept', () => {
  beforeEach(() => { vi.resetModules() })
  afterEach(() => { vi.unstubAllGlobals() })

  it.each(changes)('says so for %s where the storage is full', async (_, change) => {
    const localStorage = {
      getItem: () => null,
      setItem: () => { throw new DOMException('', 'QuotaExceededError') },
      removeItem: () => {},
    }
    vi.stubGlobal('localStorage', localStorage)
    vi.stubGlobal('window', { localStorage, addEventListener: () => {} })
    expect(await told(change)).toBe(true)
  })

  it.each(changes)('says nothing of it for %s where the browser blocks the storage', async (_, change) => {
    const blocked = { get localStorage(): Storage { throw new DOMException('', 'SecurityError') }, addEventListener: () => {} }
    vi.stubGlobal('window', blocked)
    vi.stubGlobal('localStorage', {
      getItem: () => blocked.localStorage,
      setItem: () => blocked.localStorage,
      removeItem: () => blocked.localStorage,
    })
    expect(await told(change)).toBe(false)
  })
})
