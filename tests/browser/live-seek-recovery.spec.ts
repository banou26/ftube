import { installEngineHook } from './mock-engine'
import { failPlayback, installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

for (const edge of [false, true]) {
  test(`restarting after a connection check keeps the latest live seek${edge ? ' back to the edge' : ''}`, async ({ page }) => {
    await hideFknNotice(page)
    await installMockPlayback(page, { isLive: true, startTime: 108, waitsForEngine: true })
    await installEngineHook(page, () => ({
      call: ({ method, args, next }) => {
        if (method === 'openPlayback') {
          const { startTimeMs = 0 } = (args[4] ?? {}) as { startTimeMs?: number }
          const root = document.documentElement
          root.dataset.openings = String(Number(root.dataset.openings ?? 0) + 1)
          root.dataset.resumeMs = String(startTimeMs)
        }
        return next(...args)
      },
    }))
    const release = Promise.withResolvers<void>()
    await page.route(url => url.pathname === '/', async route => {
      if (route.request().method() !== 'HEAD') return route.fallback()
      await release.promise
      await route.fulfill({ status: 204 })
    })
    await page.goto('/watch?v=dockvid0001')
    const video = page.locator('[data-player-root] video')
    const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime)
    await expect.poll(time, { timeout: 30_000 }).toBeGreaterThan(110)
    const bar = page.getByRole('slider', { name: 'Seek' })
    await page.mouse.move(420, 180)
    await expect(bar).toHaveAttribute('aria-valuemax', '180')
    const probe = page.waitForRequest(r => r.method() === 'HEAD' && new URL(r.url()).pathname === '/', { timeout: 5_000 })
    try {
      await failPlayback(video, 'youtube: live stream stopped delivering')
      await probe
      const box = (await bar.boundingBox())!
      await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2)
      await expect.poll(time).toBeLessThan(74)
      expect(await time()).toBeGreaterThan(71)
      if (edge) {
        await page.keyboard.press('End')
        await expect.poll(time).toBe(180)
      }
    } finally {
      release.resolve()
    }
    await expect(page.locator('html')).toHaveAttribute('data-openings', '2')
    const resumed = Number(await page.locator('html').getAttribute('data-resume-ms'))
    if (edge) {
      expect(resumed).toBe(0)
      return
    }
    expect(resumed).toBeGreaterThan(71_000)
    expect(resumed).toBeLessThan(75_000)
    await expect.poll(time).toBeGreaterThan(73)
    expect(await time()).toBeLessThan(80)
  })
}
