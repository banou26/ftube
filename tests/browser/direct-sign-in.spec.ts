import type { Page } from '@playwright/test'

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

const openPrompt = async (page: Page, short: boolean) => {
  await page.setViewportSize({ width: 390, height: 740 })
  const requests: URL[] = []
  await page.context().route('https://www.youtube-nocookie.com/**', route => {
    requests.push(new URL(route.request().url()))
    return route.fulfill({ contentType: 'text/html', body: '<button>Play</button>' })
  })
  if (short) await setupShortsRoutes(page)
  else {
    await hideFknNotice(page)
    await installMockPlayback(page, { waitsForEngine: true })
  }
  const id = short ? 'shortvid001' : 'dockvid0001'
  const prompt = PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', title: 'Sign in to watch', signIn: true, manualRetry: true, final: false })
  await installEngineHook(page, message => ({
    call: ({ method, args, next }) => {
      if (method === 'openPlayback') throw new Error(message)
      return next(...args)
    },
  }), prompt)
  await page.goto(short ? '/shorts?play=1' : '/watch?v=' + id + '&t=37')
  const player = page.locator(short ? '[data-short-id="shortvid001"]' : '[data-player-root]')
  const choice = player.getByRole('button', { name: 'Play with YouTube' })
  await expect(player.getByRole('button', { name: 'Retry', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(choice).toBeVisible()
  const dialog = page.getByRole('dialog', { name: 'YouTube player' })
  return { player, choice, id, requests, dialog, frame: dialog.locator('iframe') }
}

test('a sign-in saved by another tab ends direct playback before a reload or broadcast', async ({ page, context }) => {
  const { choice, frame } = await openPrompt(page, false)
  await choice.click()
  await expect(frame).toBeVisible()
  const other = await context.newPage()
  await other.route('**/other-tab', route => route.fulfill({ contentType: 'text/html', body: '<title>Other tab</title>' }))
  await other.goto('/other-tab')
  await other.evaluate(() => localStorage.setItem('yt-client:signed-in', '1'))
  await expect(choice).toHaveCount(0)
  await expect(frame).toHaveCount(0)
  await other.evaluate(() => localStorage.removeItem('yt-client:signed-in'))
  await expect(choice).toBeVisible()
  await expect(frame).toHaveCount(0)
  await other.close()
})

for (const short of [false, true]) {
  test(`a signed-out viewer can play just the selected ${short ? 'Short' : 'video'} with YouTube and return to Retry`, async ({ page, context }) => {
    const { player, choice, id, requests, dialog, frame } = await openPrompt(page, short)
    expect(requests).toHaveLength(0)
    await choice.press('Space')
    await expect(frame.contentFrame().getByRole('button', { name: 'Play' })).toBeVisible()
    expect(context.pages()).toHaveLength(1)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.pathname).toBe('/embed/' + id)
    expect(Object.fromEntries(requests[0]!.searchParams)).toEqual({ autoplay: '1', playsinline: '1', ...(!short && { start: '37' }) })
    await expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
    await expect(frame).toHaveJSProperty('allowFullscreen', true)
    const close = dialog.getByRole('button', { name: 'Close' })
    await expect(close).toBeFocused()
    const controls = frame.contentFrame().getByRole('button', { name: 'Play' })
    await controls.press('Tab')
    await expect(close).toBeFocused()
    if (short) await close.press('ArrowDown')
    for (const size of [{ width: 320, height: 568 }, { width: 640, height: 360 }, { width: 568, height: 320 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size)
      await page.evaluate(inset => document.documentElement.style.setProperty('--fkn-inset-top', inset, 'important'), size.height === 320 ? '48px' : '0px')
      await expect(frame).toBeInViewport({ ratio: 0.99 })
      const box = (await frame.boundingBox())!
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(200)
      expect((await close.boundingBox())!.y).toBeLessThan(box.y)
    }
    await close.press('Escape')
    await expect(frame).toHaveCount(0)
    await expect(choice).toBeFocused()
    await expect(player.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await choice.click()
    await expect(frame).toBeVisible()
    await close.click()
    await expect(page.locator('iframe[src*="youtube-nocookie.com"]')).toHaveCount(0)
    await expect(choice).toBeFocused()
  })

  test(`a restored account ends a signed-out ${short ? 'Short' : 'video'} without reopening it later`, async ({ page }) => {
    const { player, choice, frame } = await openPrompt(page, short)
    // A saved account can be restored after the first signed-out response.
    await choice.click()
    await expect(frame).toBeVisible()
    const account = (signedIn: boolean) => page.evaluate(async ({ path, signedIn }) => {
      const { noteAccount } = await import(path) as typeof import('../../src/engine/signed-in')
      noteAccount(signedIn)
    }, { path: '/src/engine/signed-in.ts', signedIn })
    await account(true)
    await expect(choice).toHaveCount(0)
    await expect(frame).toHaveCount(0)
    await expect(player.getByRole('button', { name: 'Retry', exact: true })).toBeFocused()
    await account(false)
    await expect(choice).toBeVisible()
    await expect(frame).toHaveCount(0)
    const retry = player.getByRole('button', { name: 'Retry', exact: true })
    await choice.focus()
    await account(true)
    await expect(retry).toBeFocused()
    await account(false)
    await expect(choice).toBeVisible()
    const elsewhere = player.getByRole('link', { name: 'Watch on YouTube' })
    await elsewhere.focus()
    await account(true)
    await expect(choice).toHaveCount(0)
    await expect(elsewhere).toBeFocused()
    await account(false)

    await choice.click()
    await expect(frame).toBeVisible()
    if (short) {
      const next = page.locator('[data-short-id="shortvid002"]')
      await next.evaluate(slide => slide.scrollIntoView({ behavior: 'instant' }))
      await expect(frame).toHaveCount(0)
      const nextChoice = next.getByRole('button', { name: 'Play with YouTube' })
      await expect(nextChoice).toBeInViewport({ ratio: 1 })
      await nextChoice.click()
      await expect(frame).toHaveAttribute('src', /\/embed\/shortvid002\?/)
    }
    await page.evaluate(async path => {
      const { openFollowedSignIn } = await import(path) as typeof import('../../src/sign-in')
      openFollowedSignIn()
    }, '/src/sign-in.ts')
    await expect(page.getByText('YouTube session available.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Play with YouTube' })).toHaveCount(0)
    await expect(frame).toHaveCount(0)
  })

  test(`an ordinary ${short ? 'Short' : 'Watch'} page inside another website never offers a direct player`, async ({ page }) => {
    await page.context().route('https://**', route => route.abort())
    if (short) await setupShortsRoutes(page)
    else await installMockPlayback(page, { waitsForEngine: true })
    const refusal = PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', title: 'Sign in to watch', manualRetry: true, signIn: true, final: false })
    await installEngineHook(page, message => ({
      call: ({ method, args, next }) => {
        if (method === 'openPlayback') throw new Error(message)
        if (method === 'session') return { signedIn: false, accounts: [] }
        return next(...args)
      },
    }), refusal, { allowSubframes: true })
    const path = short ? '/shorts/shortvid001' : '/watch?v=dockvid0001'
    await page.route('**/player-host', route => route.fulfill({
      contentType: 'text/html',
      body: `<iframe width="800" height="600" src="${path}"></iframe>`,
    }))
    await page.goto('/player-host')
    const host = page.frameLocator('iframe')
    const prompt = host.locator('[data-playability-status="LOGIN_REQUIRED"]')
    await expect(prompt.getByRole('button', { name: 'Retry', exact: true })).toBeVisible({ timeout: 20_000 })
    await expect(host.getByRole('button', { name: 'Play with YouTube' })).toHaveCount(0)
  })

  test(`a repeated sign-in requirement offers recovery on the same ${short ? 'Short' : 'video'} after automatic retries`, async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    if (short) await setupShortsRoutes(page)
    else {
      await hideFknNotice(page)
      await installMockPlayback(page, { waitsForEngine: true })
    }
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
    const playHere = notice.getByRole('button', { name: 'Play with YouTube' })
    const original = notice.getByRole('link', { name: 'Watch on YouTube' })
    await expect(page.locator('html')).toHaveAttribute('data-opens', String(attempts), { timeout: 30_000 })
    await expect(notice).toHaveAttribute('data-playability-status', 'LOGIN_REQUIRED')
    await expect(notice).toContainText(title)
    await expect(signIn).toBeVisible()
    await expect(retry).toBeVisible()
    const target = `https://www.youtube.com/${short ? 'shorts/' : 'watch?v='}${id}`
    await expect(original).toHaveAttribute('href', target)
    if (short) {
      await page.setViewportSize({ width: 640, height: 360 })
      await expect(player.locator('.byline')).toBeVisible()
      await expect.poll(() => player.evaluate(el => {
        const link = el.querySelector('.status a')!.getBoundingClientRect()
        return link.bottom <= el.querySelector('.byline')!.getBoundingClientRect().top
      })).toBe(true)
    }
    for (const action of [signIn, retry, original, playHere]) {
      expect(await action.evaluate(el => {
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })).toBe(true)
    }
    expect(context.pages()).toHaveLength(1)
    await context.route(target, route => route.fulfill({ contentType: 'text/html', body: '<title>Original</title>' }))
    const [tab] = await Promise.all([context.waitForEvent('page'), original.click()])
    await expect(tab).toHaveURL(target)
    await tab.close()
    await expect(page.locator('html')).toHaveAttribute('data-opens', String(attempts))
    await retry.click()
    await expect(page.locator('html')).toHaveAttribute('data-opens', String(attempts + 1))
    await expect(notice).toHaveCount(0)
    await expect(player.locator('.spinner')).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('finish-retry')))
    await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0)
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
