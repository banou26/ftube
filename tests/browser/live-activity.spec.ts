import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const MOCK_SOCIAL_BRIDGE_JS = `
const record = (method, payload) => {
  window.__mockSocialCalls = window.__mockSocialCalls || []
  window.__mockSocialCalls.push(payload === undefined ? { method } : { method, payload })
}
const stateOf = () => {
  try {
    return JSON.parse(sessionStorage.getItem('__mockSocialState') || '{"state":"allowed"}')
  } catch {
    return { state: 'allowed' }
  }
}

export const loadLiveActivitySocial = async () => {
  window.__mockSocialLoaded = (window.__mockSocialLoaded || 0) + 1
  return {
    liveActivity: async () => {
      record('liveActivity')
      return stateOf()
    },
    allowLiveActivity: async () => {
      record('allowLiveActivity')
      return stateOf()
    },
    setActivity: async (activity) => {
      record('setActivity', activity)
      if (stateOf().state !== 'allowed') return { ok: false, reason: 'not-allowed' }
      return { ok: true }
    },
    clearActivity: async () => {
      record('clearActivity')
      return { ok: true }
    },
    stopLiveActivity: async () => {
      record('stopLiveActivity')
      sessionStorage.setItem('__mockSocialState', JSON.stringify({ state: 'off' }))
      return { state: 'off' }
    },
  }
}
`

type MockSocialCall = {
  method: string
  payload?: {
    kind: string
    name?: string
    statusDisplay?: string
    title: string
    detail?: string
    detailsUrl?: string
    stateUrl?: string
    image?: string
    imageText?: string
    imageUrl?: string
    smallImage?: string
    smallImageText?: string
    smallImageUrl?: string
    link?: string
    ttlMs?: number
    buttons?: { label: string, url: string }[]
    timestamps?: { start?: number, end?: number }
    discord?: { applicationId?: string }
  }
}

const installMockSocialBridge = async (page: Page, initialState: { state: string } = { state: 'allowed' }) => {
  await page.route('**/src/social/live-activity-bridge.ts*', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: MOCK_SOCIAL_BRIDGE_JS }))
  await page.addInitScript((state) => {
    if (!sessionStorage.getItem('__mockSocialState')) {
      sessionStorage.setItem('__mockSocialState', JSON.stringify(state))
    }
  }, initialState)
}

const readSocialCalls = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __mockSocialCalls?: MockSocialCall[] }).__mockSocialCalls ?? []))

const readSocialLoadCount = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __mockSocialLoaded?: number }).__mockSocialLoaded ?? 0))

test('Privacy setting searches cleanly, handles Social approval states, persists, and disconnects', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await installMockSocialBridge(page, { state: 'asked' })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/settings')

  const main = page.getByRole('main')
  const searchInput = main.getByRole('combobox', { name: 'Search settings', exact: true })
  await searchInput.fill('discord rich presence')
  const match = main.getByRole('listbox', { name: 'Matching settings' }).getByRole('option', { name: /Share what I'm watching/i })
  await expect(match).toBeVisible()
  await match.click()

  await expect(page).toHaveURL(/\/settings\?section=privacy/)
  const toggle = page.locator('[data-setting-target="share-live-activity"]')
  await expect(toggle).toBeFocused()
  await expect(toggle).not.toBeChecked()
  await expect.poll(() => readSocialLoadCount(page)).toBe(0)

  // Opt in: requests Social access and displays pending Inbox approval state.
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect.poll(async () => (await readSocialCalls(page)).map(c => c.method)).toContain('allowLiveActivity')

  const askedNote = page.locator('[data-live-activity-status="asked"]')
  await expect(askedNote).toHaveText('Approve FTube in Social.')
  await expect(page.getByRole('link', { name: 'Approve in Social' })).toHaveAttribute('href', 'https://social.fkn.app/inbox')

  // Simulate approving in Social and checking status.
  await page.evaluate(() => {
    sessionStorage.setItem('__mockSocialState', JSON.stringify({ state: 'allowed' }))
  })
  await page.getByRole('button', { name: 'Check status' }).click()
  await expect(page.locator('[data-live-activity-status="allowed"]')).toHaveText('Connected through Social.')
  await expect(page.getByRole('link', { name: 'Discord settings' })).toHaveAttribute('href', 'https://social.fkn.app/account/integrations')

  // Reloading keeps setting checked and allowed.
  await page.reload()
  await expect(page.locator('[data-setting-target="share-live-activity"]')).toBeChecked()
  await expect(page.locator('[data-live-activity-status="allowed"]')).toHaveText('Connected through Social.')

  // Disconnecting revokes grant in Social and turns the setting off.
  await page.getByRole('button', { name: 'Disconnect' }).click()
  await expect.poll(async () => (await readSocialCalls(page)).map(c => c.method)).toContain('stopLiveActivity')
  await expect(page.locator('[data-setting-target="share-live-activity"]')).not.toBeChecked()
})

test('granular Rich Presence sub-settings support search fallback and persist across reloads', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await installMockSocialBridge(page, { state: 'allowed' })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/settings')

  const main = page.getByRole('main')
  const searchInput = main.getByRole('combobox', { name: 'Search settings', exact: true })
  const results = main.getByRole('listbox', { name: 'Matching settings' })

  // Sub-settings fall back to focusing the master toggle while shareLiveActivity is OFF.
  await searchInput.fill('rich presence shorts')
  const shortsOption = results.getByRole('option', { name: /Share Shorts/i })
  await expect(shortsOption).toBeVisible()
  await shortsOption.click()

  const master = page.locator('[data-setting-target="share-live-activity"]')
  await expect(master).toBeFocused()
  await expect(master).not.toBeChecked()
  await master.click()
  await expect(master).toBeChecked()

  // Searching again now focuses the nested Shorts toggle directly.
  await searchInput.fill('rich presence shorts')
  await expect(shortsOption).toBeVisible()
  await shortsOption.click()

  const shortsToggle = page.locator('[data-setting-target="live-activity-shorts"]')
  await expect(shortsToggle).toBeFocused()
  await expect(shortsToggle).toBeChecked()

  // Toggle several sub-settings and confirm persistence across reload.
  await shortsToggle.click()
  await page.locator('[data-setting-target="live-activity-thumbnail"]').click()
  await page.locator('[data-setting-target="live-activity-buttons"]').click()
  await page.locator('[data-setting-target="live-activity-paused"]').click()
  await page.locator('[data-setting-target="live-activity-status-display"]').getByRole('button', { name: 'FTube', exact: true }).click()

  await page.reload()
  await expect(page.locator('[data-setting-target="live-activity-shorts"]')).not.toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-thumbnail"]')).not.toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-buttons"]')).not.toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-paused"]')).toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-videos"]')).toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-status-display"]').getByRole('button', { name: 'FTube', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('default opt-out setting makes zero Social loads while watching a video', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocialBridge(page, { state: 'allowed' })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/watch?v=dockvid0001')

  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)

  expect(await readSocialLoadCount(page)).toBe(0)
  expect(await readSocialCalls(page)).toEqual([])
})

test('opt-in publishes Discord Rich Presence on play, updates on seek, and clears on pause and end', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocialBridge(page, { state: 'allowed' })
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ shareLiveActivity: true }))
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/watch?v=dockvid0001')

  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)

  await expect.poll(async () => {
    const calls = await readSocialCalls(page)
    return calls.find(c => c.method === 'setActivity' && c.payload?.title === 'First Search Video')
  }, { timeout: 15_000 }).toBeDefined()

  const firstSet = (await readSocialCalls(page)).find(c => c.method === 'setActivity' && c.payload?.title === 'First Search Video')!
  expect(firstSet.payload).toMatchObject({
    kind: 'watching',
    name: 'FTube',
    statusDisplay: 'details',
    title: 'First Search Video',
    detail: 'Channel One',
    detailsUrl: 'https://youtube.fkn.app/watch?v=dockvid0001',
    stateUrl: 'https://youtube.fkn.app/channel/UCdockvid0001',
    image: 'https://i.ytimg.com/vi/dockvid0001/hqdefault.jpg',
    imageUrl: 'https://youtube.fkn.app/watch?v=dockvid0001',
    buttons: [{ label: 'Watch on FTube', url: 'https://youtube.fkn.app/watch?v=dockvid0001' }],
    discord: { applicationId: '1580328900880367688' },
  })
  const timestamps = firstSet.payload?.timestamps
  expect(timestamps).toBeDefined()
  expect((timestamps?.end ?? 0) - (timestamps?.start ?? 0)).toBe(180_000)

  // Seeking updates timestamps.
  const beforeSeekSets = (await readSocialCalls(page)).filter(c => c.method === 'setActivity').length
  await video.evaluate(el => {
    ;(el as HTMLVideoElement).currentTime = 95
  })
  await expect.poll(async () => (await readSocialCalls(page)).filter(c => c.method === 'setActivity').length).toBeGreaterThan(beforeSeekSets)

  // Pausing clears presence.
  const clearsBeforePause = (await readSocialCalls(page)).filter(c => c.method === 'clearActivity').length
  await video.evaluate(el => (el as HTMLVideoElement).pause())
  await expect.poll(async () => (await readSocialCalls(page)).filter(c => c.method === 'clearActivity').length).toBeGreaterThan(clearsBeforePause)

  // Playing again re-publishes, and ending clears again.
  const setsBeforeResume = (await readSocialCalls(page)).filter(c => c.method === 'setActivity').length
  await video.evaluate(el => {
    void (el as HTMLVideoElement).play()
  })
  await expect.poll(async () => (await readSocialCalls(page)).filter(c => c.method === 'setActivity').length).toBeGreaterThan(setsBeforeResume)

  const clearsBeforeEnd = (await readSocialCalls(page)).filter(c => c.method === 'clearActivity').length
  await page.evaluate(() => {
    const el = document.querySelector('video') as HTMLVideoElement
    Object.defineProperty(el, 'ended', { configurable: true, get: () => true })
    el.dispatchEvent(new Event('ended'))
  })
  await expect.poll(async () => (await readSocialCalls(page)).filter(c => c.method === 'clearActivity').length).toBeGreaterThan(clearsBeforeEnd)
})

test('embed routes never publish live activity even when enabled in Settings', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocialBridge(page, { state: 'allowed' })
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ shareLiveActivity: true }))
  })

  await page.setViewportSize({ width: 640, height: 360 })
  await page.goto('/embed/dockvid0001?autoplay=1&mute=1')

  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)

  expect(await readSocialLoadCount(page)).toBe(0)
  expect(await readSocialCalls(page)).toEqual([])
})

test('liveActivity.videos false suppresses watching presence for regular videos', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocialBridge(page, { state: 'allowed' })
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({
      shareLiveActivity: true,
      liveActivity: { videos: false },
    }))
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/watch?v=dockvid0001')

  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)

  expect(await readSocialLoadCount(page)).toBe(0)
  expect(await readSocialCalls(page)).toEqual([])
})

test('display visibility toggles and showWhilePaused control the published Discord Rich Presence payload', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocialBridge(page, { state: 'allowed' })
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({
      shareLiveActivity: true,
      liveActivity: {
        showChannel: false,
        showThumbnail: false,
        showTimestamps: false,
        showButtons: false,
        showWhilePaused: true,
        statusDisplay: 'name',
      },
    }))
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/watch?v=dockvid0001')

  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)

  await expect.poll(async () => {
    const calls = await readSocialCalls(page)
    return calls.find(c => c.method === 'setActivity' && c.payload?.title === 'First Search Video')
  }, { timeout: 15_000 }).toBeDefined()

  const activeCall = (await readSocialCalls(page)).find(c => c.method === 'setActivity' && c.payload?.title === 'First Search Video')!
  expect(activeCall.payload).toEqual({
    kind: 'watching',
    name: 'FTube',
    statusDisplay: 'name',
    title: 'First Search Video',
    ttlMs: 90_000,
    discord: { applicationId: '1580328900880367688' },
  })

  // Pausing publishes paused state with 2-minute TTL rather than clearing.
  const setsBeforePause = (await readSocialCalls(page)).filter(c => c.method === 'setActivity').length
  await video.evaluate(el => (el as HTMLVideoElement).pause())
  await expect.poll(async () => (await readSocialCalls(page)).filter(c => c.method === 'setActivity').length).toBeGreaterThan(setsBeforePause)
  const pausedCall = (await readSocialCalls(page)).filter(c => c.method === 'setActivity').at(-1)!
  expect(pausedCall.payload).toMatchObject({
    title: 'First Search Video',
    detail: 'Paused',
    statusDisplay: 'name',
    ttlMs: 120_000,
  })
  expect(pausedCall.payload?.timestamps).toBeUndefined()
  expect((await readSocialCalls(page)).some(c => c.method === 'clearActivity')).toBe(false)

  // Ending playback clears presence even with showWhilePaused enabled.
  await page.evaluate(() => {
    const el = document.querySelector('video') as HTMLVideoElement
    Object.defineProperty(el, 'ended', { configurable: true, get: () => true })
    el.dispatchEvent(new Event('ended'))
  })
  await expect.poll(async () => (await readSocialCalls(page)).some(c => c.method === 'clearActivity')).toBe(true)
})
