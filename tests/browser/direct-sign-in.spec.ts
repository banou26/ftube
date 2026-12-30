import { PLAYER_ENDPOINT } from '../../src/engine/last-player'
import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { installGeneratedStream } from './generated-stream'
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
  test(`a repeated sign-in requirement offers recovery on the same ${short ? 'Short' : 'video'} after automatic retries`, async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    let externalPlayers = 0
    context.on('request', request => {
      if (request.isNavigationRequest() && /^https?:\/\/(?:[\w-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be)\//.test(request.url())) externalPlayers++
    })
    if (short) {
      await setupShortsRoutes(page)
      await page.unroute('**/src/player/shaka.ts*')
    } else await hideFknNotice(page)
    await installGeneratedStream(page, { duration: 180 })
    const id = short ? 'shortvid001' : 'dockvid0001'
    const title = 'Sign in to confirm you’re not a bot'
    const attempts = short ? 3 : 4
    const message = PLAYBACK_REFUSED + JSON.stringify({
      status: 'LOGIN_REQUIRED', title, description: 'This helps protect our community. Learn more',
      signIn: true, largeSignIn: true, final: false,
    })
    await installEngineHook(page, ({ id, attempts, message }) => ({
      call: async ({ method, args, next }) => {
        if (method === 'openPlayback' && args[0] === id) {
          const data = document.documentElement.dataset
          data.opens = String(Number(data.opens ?? 0) + 1)
          if (Number(data.opens) <= attempts) throw new Error(message)
          await new Promise<void>(resolve => window.addEventListener('finish-retry', () => resolve(), { once: true }))
        }
        return next(...args)
      },
    }), { id, attempts, message })
    await page.goto(short ? '/shorts?play=1' : '/watch?v=' + id)
    const player = page.locator(short ? '[data-short-id="shortvid001"]' : '[data-player-root]')
    const notice = player.locator(short ? '.status' : '[data-refusal]')
    const signIn = notice.getByRole('button', { name: 'Sign in', exact: true })
    const retry = notice.getByRole('button', { name: 'Retry', exact: true })
    await expect(page.locator('html')).toHaveAttribute('data-opens', String(attempts), { timeout: 30_000 })
    await expect(notice).toHaveAttribute('data-playability-status', 'LOGIN_REQUIRED')
    await expect(notice).toContainText(title)
    await expect(signIn).toBeVisible()
    await expect(retry).toBeVisible()
    await expect(notice.getByRole('button')).toHaveText(['Sign in', 'Retry'])
    await expect(notice.locator('a, iframe')).toHaveCount(0)
    if (short) {
      await page.setViewportSize({ width: 640, height: 360 })
      await expect(player.locator('.byline')).toBeVisible()
      await expect.poll(() => player.evaluate(el => {
        const byline = el.querySelector('.byline')!.getBoundingClientRect()
        return [...el.querySelectorAll('.status button')].every(button => button.getBoundingClientRect().bottom <= byline.top)
      })).toBe(true)
    }
    for (const action of [signIn, retry]) {
      expect(await action.evaluate(el => {
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })).toBe(true)
    }
    expect(context.pages()).toHaveLength(1)
    await expect(page.locator('html')).toHaveAttribute('data-opens', String(attempts))
    await retry.click()
    await expect(page.locator('html')).toHaveAttribute('data-opens', String(attempts + 1))
    await expect(notice).toHaveCount(0)
    await expect(player.locator('.spinner')).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('finish-retry')))
    const video = player.locator('video')
    const time = () => video.evaluate((element: HTMLVideoElement) => element.currentTime)
    await expect.poll(time, { timeout: 20_000 }).toBeGreaterThan(0.5)
    if (!short) {
      await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 150 })
      await expect.poll(time, { timeout: 15_000 }).toBeGreaterThan(152)
    }
    await expect(page.locator('html')).toHaveAttribute('data-opens', String(attempts + 1))
    await expect(player.locator('iframe, [data-playability-status]')).toHaveCount(0)
    expect(context.pages()).toHaveLength(1)
    expect(externalPlayers).toBe(0)
  })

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
    await signIn.press('Space')
    await expect(modal).toBeVisible()
    await modal.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(modal).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
    expect(page.context().pages()).toHaveLength(1)
    await retry.press('Space')
    await expect(page.locator('html')).toHaveAttribute('data-opens', '2')
    await expect(signIn).toHaveCount(0)
    await expect.poll(() => player.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0)
  })
}
