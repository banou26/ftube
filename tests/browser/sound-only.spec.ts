import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

type Opening = { id: string, soundOnly?: boolean, startTimeMs?: number, audioTrackId?: string }

test('picked in the quality menu, a video plays its sound alone and goes on where it was (APP-2015)', async ({ page }) => {
  await hideFknNotice(page)
  // the small window of a browser that shows the picture alone in it
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'documentPictureInPicture')
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ quality: 720 }))
  })
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: ({ method, args, next }) => {
      if (method === 'openPlayback') {
        const all = (window as { openings?: unknown[] }).openings ??= []
        all.push({ id: args[0], ...args[4] as object })
      }
      if (method === 'prefetchPlayback') Object.assign(window, { prefetched: args })
      return next(...args)
    },
  }))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/watch?v=dockvid0001')
  const player = page.locator('main [data-player-root]')
  const video = player.locator('video')
  const thumbnail = player.locator('.poster')
  const quality = player.getByRole('button', { name: 'Quality', exact: true })
  const bars = quality.locator('path[d^="M6.5 11v2M9.3 9v6"]')
  const smallWindow = player.getByRole('button', { name: 'Picture in picture', exact: true })
  const at = () => video.evaluate(element => (element as HTMLVideoElement).currentTime)
  const stands = () => video.evaluate(element => (element as HTMLVideoElement).paused)
  const opened = () => page.evaluate(() => (window as { openings?: unknown[] }).openings as Opening[])
  const pick = async (name: string) => {
    await player.hover()
    await quality.click()
    await player.getByRole('menu', { name: 'Quality', exact: true }).getByRole('menuitem', { name, exact: true }).click()
  }

  await expect.poll(at, { timeout: 60_000 }).toBeGreaterThan(1)
  expect(await opened()).toEqual([{ id: 'dockvid0001', pinnedHeight: 720 }])
  await expect(thumbnail).toHaveCount(0)
  await expect(smallWindow).toBeVisible()
  await expect(bars).toHaveCount(0)
  // a video with many qualities would have it out of sight below them
  await player.hover()
  await quality.click()
  await expect(player.getByRole('menu', { name: 'Quality', exact: true }).getByRole('menuitem').nth(1)).toHaveText('Sound only')
  await page.keyboard.press('Escape')
  const before = await at()
  await pick('Sound only')
  await expect.poll(async () => (await opened()).length).toBe(2)
  const { startTimeMs, ...asked } = (await opened())[1]!
  expect(asked).toEqual({ id: 'dockvid0001', soundOnly: true, audioTrackId: 'en-audio' })
  expect(startTimeMs).toBeGreaterThanOrEqual(before * 1_000)
  await expect.poll(at).toBeGreaterThan(startTimeMs! / 1_000)
  await expect(thumbnail).toBeVisible()
  await expect(quality).toHaveAccessibleDescription('Sound only')
  await expect(bars).toHaveCount(1)
  await expect(smallWindow).toHaveCount(0)

  // back to the picture, paused
  await page.keyboard.press('k')
  await expect.poll(stands).toBe(true)
  const stood = await at()
  await pick('720p')
  await expect.poll(async () => (await opened()).length).toBe(3)
  expect((await opened())[2]).toEqual({ id: 'dockvid0001', pinnedHeight: 720, startTimeMs: Math.round(stood * 1_000), audioTrackId: 'en-audio' })
  await expect(thumbnail).toHaveCount(0)
  await expect(quality).toHaveAccessibleDescription('720p')
  expect(await stands()).toBe(true)
  expect(await at()).toBe(stood)

  // the tab's next video opens the same way, from its beginning
  await pick('Sound only')
  await expect.poll(async () => (await opened()).length).toBe(4)
  await page.locator('main aside').getByRole('link', { name: 'Second Preview Video' }).first().click()
  // a card under the pointer would play its preview, which opens a stream too
  await page.mouse.move(0, 0)
  await expect.poll(async () => (await opened()).slice(4)).toEqual([{ id: 'prevvid0002', soundOnly: true }])
  // the press on the card readied its details, and no stream with a picture
  expect(await page.evaluate(() => (window as { prefetched?: unknown[] }).prefetched)).toEqual(['prevvid0002', 'params-prevvid0002'])
  await expect.poll(stands).toBe(false)
  await expect(thumbnail).toBeVisible()
  await page.reload()
  await expect.poll(opened, { timeout: 60_000 }).toEqual([{ id: 'prevvid0002', soundOnly: true }])
  await expect(quality).toHaveAccessibleDescription('Sound only')
})
