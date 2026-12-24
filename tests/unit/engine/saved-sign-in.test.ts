import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

const settings = vi.hoisted(() => ({ current: {} as { youtubeSignIn?: boolean } }))
const updateSettings = vi.hoisted(() => vi.fn((patch: object) => { settings.current = { ...settings.current, ...patch } }))
const keepSignIn = vi.hoisted(() => vi.fn(() => true))
vi.mock('../../../src/settings', () => ({ getSettings: () => settings.current, updateSettings }))
vi.mock('../../../src/engine/agent-host', () => ({ keepSignIn }))

const load = async () => ({
  ...await import('../../../src/engine/saved-sign-in'),
  ...await import('../../../src/engine/signed-in'),
})

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.useFakeTimers({ now: new Date('2026-12-29T12:00:00Z') })
  settings.current = {}
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('tells FKN of a sign-in that works at every start, and the other devices once', async () => {
  const { noteWorkingSignIn } = await load()
  noteWorkingSignIn()
  noteWorkingSignIn()
  expect(keepSignIn).toHaveBeenCalledTimes(2)
  expect(updateSettings.mock.calls).toEqual([[{ youtubeSignIn: true }]])
})

it("tells the other devices nothing of a session that is this browser's own", async () => {
  keepSignIn.mockReturnValueOnce(false)
  const { noteWorkingSignIn } = await load()
  noteWorkingSignIn()
  expect(updateSettings).not.toHaveBeenCalled()
})

it('looks for the sign-in of another device once a day or an hour, until somebody signs out here', async () => {
  const { clearSignedIn, lookedForSavedSignIn, looksForSavedSignIn, markSignedIn, storeFollow } = await load()
  expect(looksForSavedSignIn()).toBe(false)
  settings.current = { youtubeSignIn: true }
  expect(looksForSavedSignIn()).toBe(true)
  lookedForSavedSignIn('hour')
  expect(looksForSavedSignIn()).toBe(false)
  vi.setSystemTime(new Date('2026-12-29T13:00:00Z'))
  expect(looksForSavedSignIn()).toBe(true)
  lookedForSavedSignIn('day')
  vi.setSystemTime(new Date('2026-12-29T23:59:59Z'))
  expect(looksForSavedSignIn()).toBe(false)
  vi.setSystemTime(new Date('2026-12-30T00:00:00Z'))
  expect(looksForSavedSignIn()).toBe(true)

  // signed in here there is nothing to look for, and once YouTube ended that session another device may have a newer one
  lookedForSavedSignIn('day')
  markSignedIn()
  expect(looksForSavedSignIn()).toBe(false)
  clearSignedIn()
  expect(looksForSavedSignIn()).toBe(true)

  storeFollow('off')
  vi.setSystemTime(new Date('2027-01-15T12:00:00Z'))
  expect(looksForSavedSignIn()).toBe(false)
})

it('looks for none in a player that plays as nobody', async () => {
  const { looksForSavedSignIn, playAsNobody } = await load()
  settings.current = { youtubeSignIn: true }
  playAsNobody()
  expect(looksForSavedSignIn()).toBe(false)
})
