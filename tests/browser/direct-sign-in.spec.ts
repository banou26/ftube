import { PLAYER_ENDPOINT } from '../../src/engine/last-player'
import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { installKeptPlayback } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback, useFramePlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { expect, hideFknNotice, test } from './test'

test('This computer keeps a signed-out player on the sign-in request after a refused Retry', async ({ page }) => {
  await useFramePlayback(page)
  await installEngineHook(page, endpoint => ({
    extFetch: async url => {
      const data = document.documentElement.dataset
      if (url.startsWith(endpoint)) {
        data.requests = String(Number(data.requests ?? 0) + 1)
        const body = Response.json({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to watch' } }).body
        return { fromDevice: true, status: 200, statusText: 'OK', headers: [], body }
      }
      if (url.startsWith('https://www.youtube.com/watch?')) {
        data.pages = String(Number(data.pages ?? 0) + 1)
        const body = new Response('<script>var ytInitialPlayerResponse = {"playabilityStatus":{"status":"LOGIN_REQUIRED"}};</script>').body
        return { fromDevice: true, status: 200, statusText: 'OK', headers: [], body }
      }
      if (url.includes('/videoplayback')) data.media = 'true'
      return { status: 404, statusText: 'Not Found', headers: [], body: null }
    },
  }), PLAYER_ENDPOINT)
  await page.clock.install()
  await page.goto('/watch?v=dockvid0001')
  const html = page.locator('html')
  await expect(html).not.toHaveAttribute('data-fkn-extension', 'true')
  const player = page.locator('[data-player-root]')
  const retry = player.getByRole('button', { name: 'Retry', exact: true })
  const expectWaiting = async (count: number) => {
    await expect(html).toHaveAttribute('data-requests', String(count), { timeout: 30_000 })
    await expect(player.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await page.clock.fastForward(70_000)
    await expect(retry).toBeVisible()
    await expect(html).toHaveAttribute('data-requests', String(count))
    await expect(html).toHaveAttribute('data-pages', String(count))
    await expect(html).not.toHaveAttribute('data-media', 'true')
  }
  await expectWaiting(1)
  await retry.click()
  await expectWaiting(2)
})

test('a sign-in request on the first media response stops the player and waits for Retry', async ({ page }) => {
  await useFramePlayback(page)
  await installKeptPlayback(page)
  const prompt = PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', title: 'Sign in to watch', signIn: true, manualRetry: true, final: false })
  await installEngineHook(page, message => ({
    call: ({ method, args, next }) => {
      const data = document.documentElement.dataset
      if (method === 'openPlayback') data.opens = String(Number(data.opens ?? 0) + 1)
      if (method === 'requestSegment' && data.opens === '1') throw new Error(message)
      return next(...args)
    },
  }), prompt)
  await page.clock.install()
  await page.goto('/watch?v=dockvid0001')
  const player = page.locator('[data-player-root]')
  const signIn = player.getByRole('button', { name: 'Sign in', exact: true })
  await expect(signIn).toBeVisible({ timeout: 40_000 })
  await page.clock.fastForward(70_000)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
  await expect(player).not.toContainText('Trying again')
  await player.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-opens', '2')
  await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0)
  await expect(signIn).toHaveCount(0)
})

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
