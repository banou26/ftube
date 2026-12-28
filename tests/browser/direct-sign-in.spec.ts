import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

for (const short of [false, true]) {
  test(`a sign-in request keeps the current ${short ? 'Short' : 'video'} in place until Retry`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }))
    if (short) await setupShortsRoutes(page)
    else {
      await hideFknNotice(page)
      await installMockPlayback(page, { waitsForEngine: true })
    }
    const id = short ? 'shortvid001' : 'dockvid0001'
    const title = 'Sign in to confirm you’re not a bot'
    const refusal = PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', title, signIn: true, manualRetry: true, final: false })
    await installEngineHook(page, ({ id, refusal }) => ({
      call: ({ method, args, next }) => {
        if (method === 'openPlayback' && args[0] === id) {
          const data = document.documentElement.dataset
          data.opens = String(Number(data.opens ?? 0) + 1)
          if (data.opens === '1') throw new Error(refusal)
        }
        return next(...args)
      },
    }), { id, refusal })
    await page.clock.install()
    await page.goto(short ? '/shorts?play=1' : '/watch?v=' + id)
    const player = page.locator(short ? '[data-short-id="shortvid001"]' : '[data-player-root]')
    const signIn = player.getByRole('button', { name: 'Sign in', exact: true })
    const retry = player.getByRole('button', { name: 'Retry', exact: true })
    await expect(signIn).toBeVisible({ timeout: 30_000 })
    await page.clock.fastForward(70_000)
    await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
    await expect(player).toContainText(title)
    await expect(retry).toBeVisible()
    const modal = page.getByRole('dialog', { name: 'Sign in to YouTube' })
    await expect(modal).toHaveCount(0)
    await signIn.click()
    await expect(modal).toBeVisible()
    await modal.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(modal).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
    expect(page.context().pages()).toHaveLength(1)
    await retry.click()
    await expect(page.locator('html')).toHaveAttribute('data-opens', '2')
    await expect(signIn).toHaveCount(0)
    await expect.poll(() => player.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0)
  })
}
