import type { MockAccess } from './mock-social'

import { installMockPartyRooms, MOCK_PARTY_INVITE, readPartyRoomCreates } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { ALLOWED, installMockSocial, NOTHING, readSets, readSocialCalls, readSocialLoadCount, setMockAccess } from './mock-social'
import { expect, hideFknNotice, test } from './test'

const callsOf = async (page: import('@playwright/test').Page, method: string) =>
  (await readSocialCalls(page)).filter(call => call.method === method)

const openPrivacy = async (page: import('@playwright/test').Page, access: MockAccess, settings?: object) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await installMockSocial(page, access)
  if (settings) await page.addInitScript(stored => localStorage.setItem('yt-client:settings', JSON.stringify(stored)), settings)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/settings?section=privacy')
}
const posting = (page: import('@playwright/test').Page) => page.locator('[data-setting-target="post-finished-videos"]')
const sharing = (page: import('@playwright/test').Page) => page.locator('[data-setting-target="share-live-activity"]')
const allow = (page: import('@playwright/test').Page) => page.getByRole('button', { name: 'Allow it on Social', exact: true })

test('the Discord switch is found by its old words, asks Social from the press, follows its answers, persists and stops', async ({ page }) => {
  await openPrivacy(page, NOTHING)
  await page.goto('/settings')

  const main = page.getByRole('main')
  await main.getByRole('combobox', { name: 'Search settings', exact: true }).fill('share what i watch on discord')
  await main.getByRole('listbox', { name: 'Matching settings' }).getByRole('option', { name: /Share live activity on Discord/i }).click()

  await expect(page).toHaveURL(/\/settings\?section=privacy/)
  const toggle = sharing(page)
  await expect(toggle).toBeFocused()
  await expect(toggle).not.toBeChecked()
  // the library is loaded with the page, ahead of the press that asks
  await expect.poll(() => readSocialLoadCount(page)).toBeGreaterThan(0)
  expect(await callsOf(page, 'ask')).toEqual([])

  // The press asks Social first thing, while the click still lets a popup open.
  await toggle.click()
  await expect(toggle).toBeChecked()
  const ask = { method: 'ask', payload: { activity: true }, active: true }
  await expect.poll(() => callsOf(page, 'ask')).toEqual([ask])

  // The person closed that popup, and allows FTube in the one the line below opens, which answers once it closed.
  await expect(allow(page)).toBeVisible()
  await setMockAccess(page, ALLOWED)
  await allow(page).click()
  await expect.poll(() => callsOf(page, 'ask')).toEqual([ask, ask])
  await expect(allow(page)).toHaveCount(0)

  // Reloading keeps the setting on, Social's answer allowed, and asks nothing.
  await page.reload()
  await expect(toggle).toBeChecked()
  await expect(page.locator('[data-discord-state="connected"]')).toBeVisible()
  await expect(allow(page)).toHaveCount(0)
  expect(await callsOf(page, 'ask')).toEqual([])

  // Turning it off stops it at Social too.
  await toggle.click()
  await expect.poll(() => callsOf(page, 'stop')).toEqual([{ method: 'stop', payload: ['activity'], active: true }])
  await expect(toggle).not.toBeChecked()
  await expect(page.locator('[data-discord-state]')).toHaveCount(0)
})

test('each place has its own switch, and turning one off leaves the other alone (APP-2140)', async ({ page }) => {
  await openPrivacy(page, NOTHING)
  await posting(page).click()
  await expect.poll(() => callsOf(page, 'ask')).toEqual([{ method: 'ask', payload: { posts: ['watched'] }, active: true }])
  await expect(sharing(page)).not.toBeChecked()
  await sharing(page).click()
  await expect(allow(page)).toHaveCount(2)

  await setMockAccess(page, ALLOWED)
  await page.reload()
  await expect(page.locator('[data-discord-state="connected"]')).toBeVisible()
  await expect(allow(page)).toHaveCount(0)

  await posting(page).click()
  await expect.poll(() => callsOf(page, 'stop')).toEqual([{ method: 'stop', payload: ['posts'], active: true }])
  await expect(posting(page)).not.toBeChecked()
  await expect(sharing(page)).toBeChecked()
  await expect(page.locator('[data-discord-state="connected"]')).toBeVisible()

  await posting(page).click()
  await setMockAccess(page, ALLOWED)
  await sharing(page).click()
  await expect(sharing(page)).not.toBeChecked()
  await expect(posting(page)).toBeChecked()
  await expect(allow(page)).toHaveCount(0)
  await page.reload()
  await expect(posting(page)).toBeChecked()
  await expect(sharing(page)).not.toBeChecked()
})

test('each answer of Social shows the one press that fixes it', async ({ page }) => {
  await openPrivacy(page, NOTHING, { postFinishedVideos: true })
  const ask = { method: 'ask', payload: { posts: ['watched'] }, active: true }
  const cases: [string, MockAccess, string, object][] = [
    ['never asked', NOTHING, 'Allow it on Social', ask],
    ['asked', { ready: true, posts: [], activity: true, asked: ['posts'] }, 'Allow it on Social', ask],
    ['no name yet', { ready: false, reason: 'setup' }, 'Allow it on Social', ask],
    ['locked', { ready: false, reason: 'locked' }, 'Allow it on Social', ask],
    ['signed out', { ready: false, reason: 'signed-out' }, 'Allow it on Social', ask],
    ['unavailable', { ready: false, reason: 'unavailable' }, 'Social is not available right nowTry again', { method: 'access', active: true }],
  ]
  const step = page.locator('[data-activity-step="posts"]')
  for (const [name, access, line, call] of cases) {
    await setMockAccess(page, access)
    await page.reload()
    await expect(step, name).toHaveText(line)
    await step.getByRole('button').click()
    // a press that opens Social's popup calls Social inside the click
    await expect.poll(async () => (await readSocialCalls(page)).at(-1), name).toEqual(call)
  }
  await setMockAccess(page, ALLOWED)
  await step.getByRole('button').click()
  await expect(step).toHaveCount(0)
})

test('Discord says how it stands, with the press that goes with it (APP-1927)', async ({ page }) => {
  await openPrivacy(page, ALLOWED, { shareLiveActivity: true })
  for (const [state, line, press, view] of [
    ['connected', 'Connected', 'Discord settings', 'integrations'],
    ['paused', 'Paused', 'Discord settings', 'integrations'],
    ['disconnected', 'Not connected', 'Connect', 'integrations/discord'],
    ['expired', 'Discord sign-in expired', 'Reconnect', 'integrations/discord'],
  ] as const) {
    await setMockAccess(page, { ready: true, posts: [], activity: true, asked: [], integrations: { discord: state } })
    await page.reload()
    const row = page.locator('[data-discord-state]')
    await expect(row.getByRole('status'), state).toHaveText(line)
    await row.getByRole('button', { name: press, exact: true }).click()
    await expect.poll(async () => (await callsOf(page, 'setup')).at(-1), state).toEqual({ method: 'setup', payload: view, active: true })
  }
  // what Social does not tell is not shown
  await setMockAccess(page, { ready: true, posts: [], activity: true, asked: [] })
  await page.reload()
  await expect(page.locator('[data-setting-target="live-activity-videos"]')).toBeVisible()
  await expect(page.locator('[data-discord-state]')).toHaveCount(0)
})

test('granular Rich Presence sub-settings support search fallback and persist across reloads', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await installMockSocial(page, ALLOWED)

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
  const watchTogetherToggle = page.locator('[data-setting-target="live-activity-watch-together"]')
  await expect(watchTogetherToggle).not.toBeChecked()
  await watchTogetherToggle.click()
  await page.locator('[data-setting-target="live-activity-status-display"]').selectOption({ label: 'FTube' })

  await page.reload()
  await expect(page.locator('[data-setting-target="live-activity-shorts"]')).not.toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-thumbnail"]')).not.toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-buttons"]')).not.toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-paused"]')).toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-watch-together"]')).toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-videos"]')).toBeChecked()
  await expect(page.locator('[data-setting-target="live-activity-status-display"]').locator('option:checked')).toHaveText('FTube')
})

const watch = async (page: import('@playwright/test').Page, path = '/watch?v=dockvid0001') => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(path)
  const video = page.locator('[data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime), { timeout: 30_000 }).toBeGreaterThan(0)
  return video
}

/** Brings the mock player to its end, `seen` seconds of its 180 played. */
const finish = (video: import('@playwright/test').Locator, seen: number) =>
  video.evaluate((element, seen) => {
    Object.defineProperty(element, 'played', { configurable: true, value: { length: 1, start: () => 0, end: () => seen } })
    ;(element as HTMLVideoElement).currentTime = 175
  }, seen)

test('a finished video is posted once, and a jump to its end is no finish (APP-879)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, ALLOWED)
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ postFinishedVideos: true })))
  const video = await watch(page)
  await finish(video, 20)
  expect(await readSocialLoadCount(page)).toBe(0)
  await finish(video, 120)
  await finish(video, 150)
  await expect.poll(() => callsOf(page, 'post')).toEqual([{
    method: 'post',
    payload: {
      kind: 'watched',
      title: 'First Search Video',
      detail: 'Channel One',
      link: 'https://youtube.fkn.app/watch?v=dockvid0001',
      image: 'https://i.ytimg.com/vi/dockvid0001/hqdefault.jpg',
      subject: 'dockvid0001',
    },
    active: expect.any(Boolean),
  }])
  expect(await readSets(page)).toEqual([])
})

test('default opt-out setting makes zero Social loads while watching a video to its end', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, ALLOWED)
  await finish(await watch(page), 150)
  expect(await readSocialLoadCount(page)).toBe(0)
  expect(await readSocialCalls(page)).toEqual([])
  await expect(page.locator('[data-live-activity-broadcasting="true"]')).toHaveCount(0)
})

test('opt-in sets Discord Rich Presence on play, again on seek, and nothing on pause and end, in one session', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, ALLOWED)
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ shareLiveActivity: true }))
  })
  const video = await watch(page)

  await expect.poll(async () => (await readSets(page)).find(set => set?.title === 'First Search Video'), { timeout: 15_000 }).toBeDefined()
  const indicator = page.locator('[data-player-root] [data-live-activity-broadcasting="true"]')
  await page.locator('[data-player-root]').hover()
  await expect(indicator).toBeVisible()
  await expect(indicator).toHaveAttribute('aria-label', 'Sharing activity on Discord')
  await expect(indicator).toHaveAttribute('data-live-activity-party', 'false')
  const first = (await readSets(page)).find(set => set?.title === 'First Search Video')!
  expect(first).toMatchObject({
    kind: 'watching',
    title: 'First Search Video',
    titleLink: 'https://youtube.fkn.app/watch?v=dockvid0001',
    detail: 'Channel One',
    detailLink: 'https://youtube.fkn.app/channel/UCdockvid0001',
    image: 'https://i.ytimg.com/vi/dockvid0001/hqdefault.jpg',
    imageLink: 'https://youtube.fkn.app/watch?v=dockvid0001',
    link: 'https://youtube.fkn.app/watch?v=dockvid0001',
    buttons: [{ label: 'Watch on FTube', url: 'https://youtube.fkn.app/watch?v=dockvid0001' }],
    discord: { applicationId: '1580328900880367688', name: 'FTube', show: 'title' },
    playback: { duration: 180, rate: 1 },
  })
  for (const gone of ['name', 'statusDisplay', 'detailsUrl', 'stateUrl', 'imageUrl', 'timestamps', 'ttlMs']) expect(first).not.toHaveProperty(gone)

  // Seeking sets the activity again from the new position.
  await video.evaluate(el => {
    ;(el as HTMLVideoElement).currentTime = 95
  })
  await expect.poll(async () => (await readSets(page)).some(set => {
    const position = (set?.playback as { position?: number } | undefined)?.position
    return position !== undefined && position >= 95 && position < 100
  })).toBe(true)

  // Pausing shows nothing.
  await video.evaluate(el => (el as HTMLVideoElement).pause())
  await expect.poll(async () => (await readSets(page)).at(-1)).toBeNull()
  await expect(indicator).toHaveCount(0)

  // Playing again sets it, and the end shows nothing again.
  await video.evaluate(el => {
    void (el as HTMLVideoElement).play()
  })
  await expect.poll(async () => (await readSets(page)).at(-1)?.title).toBe('First Search Video')
  await expect(indicator).toHaveCount(1)
  await page.evaluate(() => {
    const el = document.querySelector('video') as HTMLVideoElement
    Object.defineProperty(el, 'ended', { configurable: true, get: () => true })
    el.dispatchEvent(new Event('ended'))
  })
  await expect.poll(async () => (await readSets(page)).at(-1)).toBeNull()
  await expect(indicator).toHaveCount(0)
  expect((await callsOf(page, 'activity')).length).toBe(1)
})

// Mutation: set only once Social allows live activity, and with no access listener of its own, a watch allowed after
// it started shows nothing until its next player event.
test('a watch sets its activity while Social has not allowed live activity, never calls access(), and hides the player icon', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, { ready: true, posts: [], activity: false, asked: ['activity'] })
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ shareLiveActivity: true }))
  })
  await watch(page)
  await expect.poll(async () => (await readSets(page)).at(-1)?.title, { timeout: 15_000 }).toBe('First Search Video')
  expect((await readSocialCalls(page)).filter(call => call.method === 'access')).toEqual([])
  await expect(page.locator('[data-live-activity-broadcasting="true"]')).toHaveCount(0)
})

test('embed routes never set live activity even when enabled in Settings', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, ALLOWED)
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
  await expect(page.locator('[data-live-activity-broadcasting="true"]')).toHaveCount(0)
})

test('auto-start Watch together shares the join link in Rich Presence and marks the player broadcasting icon', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, ALLOWED)
  await installMockPartyRooms(page)
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({
      shareLiveActivity: true,
      liveActivity: { autoWatchTogether: true },
    }))
  })
  await watch(page)

  const expectedPartyUrl = `https://youtube.fkn.app/party#${MOCK_PARTY_INVITE}`
  await expect.poll(() => readPartyRoomCreates(page), { timeout: 15_000 }).toBe(1)
  await expect(page.getByRole('button', { name: /Hosting/ })).toBeVisible({ timeout: 15_000 })
  await expect.poll(async () => (await readSets(page)).at(-1)?.link, { timeout: 15_000 }).toBe(expectedPartyUrl)
  expect((await readSets(page)).at(-1)).toMatchObject({
    titleLink: expectedPartyUrl,
    imageLink: expectedPartyUrl,
    link: expectedPartyUrl,
    buttons: [{ label: 'Join Watch together', url: expectedPartyUrl }],
  })
  const indicator = page.locator('[data-player-root] [data-live-activity-broadcasting="true"]')
  await expect(indicator).toHaveAttribute('aria-label', 'Sharing activity and Watch together on Discord')
  await expect(indicator).toHaveAttribute('data-live-activity-party', 'true')
})

test('auto-start Watch together does not start a room while Social disallows live activity or when the setting is off', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, NOTHING)
  await installMockPartyRooms(page)
  await page.addInitScript(() => {
    if (!localStorage.getItem('yt-client:settings')) {
      localStorage.setItem('yt-client:settings', JSON.stringify({
        shareLiveActivity: true,
        liveActivity: { autoWatchTogether: true },
      }))
    }
  })
  await watch(page)
  await expect.poll(async () => (await readSets(page)).at(-1)?.link, { timeout: 15_000 }).toBe('https://youtube.fkn.app/watch?v=dockvid0001')
  expect(await readPartyRoomCreates(page)).toBe(0)
  await expect(page.locator('[data-live-activity-broadcasting="true"]')).toHaveCount(0)

  await setMockAccess(page, ALLOWED)
  await page.evaluate(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({
      shareLiveActivity: true,
      liveActivity: { autoWatchTogether: false },
    }))
  })
  await watch(page)
  await expect.poll(async () => (await readSets(page)).at(-1)?.link, { timeout: 15_000 }).toBe('https://youtube.fkn.app/watch?v=dockvid0001')
  expect(await readPartyRoomCreates(page)).toBe(0)
  const indicator = page.locator('[data-player-root] [data-live-activity-broadcasting="true"]')
  await page.locator('[data-player-root]').hover()
  await expect(indicator).toBeVisible()
  await expect(indicator).toHaveAttribute('data-live-activity-party', 'false')
})

test('liveActivity.videos false suppresses watching presence for regular videos', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, ALLOWED)
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({
      shareLiveActivity: true,
      liveActivity: { videos: false },
    }))
  })
  await watch(page)
  expect(await readSocialLoadCount(page)).toBe(0)
  expect(await readSocialCalls(page)).toEqual([])
  await expect(page.locator('[data-live-activity-broadcasting="true"]')).toHaveCount(0)
})

test('display visibility toggles and showWhilePaused control the Discord Rich Presence payload', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, ALLOWED)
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
  const video = await watch(page)

  await expect.poll(async () => (await readSets(page)).find(set => set?.title === 'First Search Video'), { timeout: 15_000 }).toBeDefined()
  expect((await readSets(page)).find(set => set?.title === 'First Search Video')).toEqual({
    kind: 'watching',
    title: 'First Search Video',
    discord: { applicationId: '1580328900880367688', name: 'FTube', show: 'name' },
  })

  // A pause shows as one, with no time, rather than nothing.
  await video.evaluate(el => (el as HTMLVideoElement).pause())
  await expect.poll(async () => (await readSets(page)).at(-1)?.playback).toEqual({ position: 0, paused: 'Paused' })
  expect((await readSets(page)).includes(null)).toBe(false)

  // The end shows nothing even with showWhilePaused enabled.
  await page.evaluate(() => {
    const el = document.querySelector('video') as HTMLVideoElement
    Object.defineProperty(el, 'ended', { configurable: true, get: () => true })
    el.dispatchEvent(new Event('ended'))
  })
  await expect.poll(async () => (await readSets(page)).at(-1)).toBeNull()
})

test('keeps right-side controls aligned inside custom centered bar layouts when the broadcasting icon is visible (APP-1925)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installMockSocial(page, ALLOWED)
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({
      shareLiveActivity: true,
      playerBarLayout: {
        left: ['volume', 'quality', 'captions'],
        center: ['play', 'time', 'chapter'],
        right: ['settings', 'repeat', 'fullscreen'],
        hidden: ['next', 'autoplay', 'miniplayer', 'pip', 'theater'],
      },
    }))
  })
  await watch(page)

  const player = page.locator('[data-player-root]')
  const bar = player.locator('.bar')
  const left = bar.locator(':scope > .left')
  const center = bar.locator(':scope > .center')
  const right = bar.locator(':scope > .right')
  const indicator = right.locator('[data-live-activity-broadcasting="true"]')

  await player.hover()
  await expect(left).toBeVisible()
  await expect(center).toBeVisible()
  await expect(right).toBeVisible()
  await expect(indicator).toBeVisible({ timeout: 15_000 })

  const wide = await bar.evaluate(barEl => {
    const rectOf = (selector: string) => {
      const box = barEl.querySelector(selector)!.getBoundingClientRect()
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height }
    }
    const barRect = barEl.getBoundingClientRect()
    return {
      bar: { left: barRect.left, right: barRect.right, top: barRect.top, bottom: barRect.bottom },
      left: rectOf(':scope > .left'),
      center: rectOf(':scope > .center'),
      right: rectOf(':scope > .right'),
      indicator: rectOf(':scope > .right [data-live-activity-broadcasting="true"]'),
    }
  })

  expect(Math.abs(wide.right.top - wide.left.top)).toBeLessThanOrEqual(2)
  expect(Math.abs(wide.right.bottom - wide.left.bottom)).toBeLessThanOrEqual(2)
  expect(Math.abs(wide.right.top - wide.center.top)).toBeLessThanOrEqual(2)
  expect(wide.right.left).toBeGreaterThanOrEqual(wide.center.right - 0.5)
  expect(Math.abs(wide.right.right - (wide.bar.right - 12))).toBeLessThanOrEqual(6)
  expect(Math.abs((wide.center.left + wide.center.right) / 2 - (wide.bar.left + wide.bar.right) / 2)).toBeLessThanOrEqual(3)
  expect(wide.indicator.left).toBeGreaterThanOrEqual(wide.right.left - 0.5)
  expect(wide.indicator.right).toBeLessThanOrEqual(wide.right.right + 0.5)

  await page.setViewportSize({ width: 640, height: 360 })
  await player.hover()
  await expect(indicator).toBeVisible()
  const narrow = await bar.evaluate(barEl => {
    const rectOf = (selector: string) => {
      const box = barEl.querySelector(selector)!.getBoundingClientRect()
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }
    }
    const barRect = barEl.getBoundingClientRect()
    return {
      bar: { left: barRect.left, right: barRect.right, top: barRect.top, bottom: barRect.bottom },
      left: rectOf(':scope > .left'),
      center: rectOf(':scope > .center'),
      right: rectOf(':scope > .right'),
      indicator: rectOf(':scope > .right [data-live-activity-broadcasting="true"]'),
    }
  })

  expect(Math.abs(narrow.right.top - narrow.left.top)).toBeLessThanOrEqual(2)
  expect(narrow.left.right).toBeLessThanOrEqual(narrow.right.left + 0.5)
  for (const part of [narrow.left, narrow.center, narrow.right, narrow.indicator]) {
    expect(part.left).toBeGreaterThanOrEqual(narrow.bar.left - 0.5)
    expect(part.right).toBeLessThanOrEqual(narrow.bar.right + 0.5)
  }
})
