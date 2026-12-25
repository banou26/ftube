import type { Page } from '@playwright/test'

import { OTHER_PAGE_ID } from '../unit/fixtures/accounts-list'
import { installYouTubeSession } from './mock-youtube-session'
import { expect, test } from './test'

const choice = { 'yt-client:signed-in': '1', 'yt-client:auth-source': 'synced', 'yt-client:authuser': '1', 'yt-client:channel': OTHER_PAGE_ID }

const none = Object.fromEntries(Object.keys(choice).map(key => [key, null]))

const savedChoice = (page: Page) => page.evaluate(keys =>
  Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(choice))

const openWithJar = async (page: Page, state: 'partial' | 'empty' | 'unread' | 'logged-out', returning = false) => {
  await installYouTubeSession(page)
  // Seed the previous visit once. A reload must use exactly what FTube left behind.
  await page.route('**/previous-visit', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto('/previous-visit')
  await page.evaluate(({ choice, state, returning }) => {
    for (const [key, value] of Object.entries(choice)) localStorage.setItem(key, value)
    if (returning) sessionStorage.setItem('ftube:check-sign-in', '1')
    sessionStorage.setItem('test-jar', state)
  }, { choice, state, returning })
  await page.goto('/privacy')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-jar', 'synced', { timeout: 20_000 })
  await expect(html).toHaveAttribute('data-engine', 'ready', { timeout: 20_000 })
  // a sign-in that YouTube says has ended is none any more, and then it is in More
  if (state !== 'logged-out') await expect(page.locator('header button.sign-in')).toBeVisible({ timeout: 15_000 })
  return html
}

const expectRestored = async (page: Page) => {
  const html = page.locator('html')
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 20_000 })
  await expect(html).toHaveAttribute('data-yt-signed-in', 'true')
  await expect(html).toHaveAttribute('data-account-selection', `1/${OTHER_PAGE_ID}`)
  expect(await savedChoice(page)).toEqual(choice)
  expect(await page.evaluate(() => [localStorage, sessionStorage].some(storage =>
    JSON.stringify(storage).includes('fixture-session-only')))).toBe(false)
}

test('a sign-in whose cookies are gone ends with the last look for them', async ({ page }) => {
  await page.clock.install()
  const html = await openWithJar(page, 'unread')
  // as on a return to the tab, which looks at once, after 0.5 and 4.5 s, and for the last time after 13 s
  const before = await page.evaluate(() => {
    const { jarReads } = document.documentElement.dataset
    sessionStorage.setItem('test-jar', 'empty')
    window.dispatchEvent(new Event('pageshow'))
    return Number(jarReads)
  })
  for (const [look, later] of [0, 600, 4_000].entries()) {
    await page.clock.fastForward(later)
    await expect(html).toHaveAttribute('data-jar-reads', `${before + look + 1}`)
  }
  expect(await savedChoice(page)).toEqual(choice)
  await page.clock.fastForward(8_500)
  await expect.poll(() => savedChoice(page)).toEqual(none)
  await page.reload()
  await expect(html).toHaveAttribute('data-jar', 'ephemeral', { timeout: 20_000 })
})

test('an installed page restores its session in place after preferences arrive first, and a sign-in return reports no failure', async ({ page, context }) => {
  const html = await openWithJar(page, 'partial', true)
  const failure = page.getByText('FTube could not confirm your sign-in.')
  await expect(failure).toHaveCount(0)
  await expect(html).toHaveAttribute('data-yt-signed-in', 'false')
  expect(await savedChoice(page)).toEqual(choice)
  await expect(html).toHaveAttribute('data-attachments', '1')
  await page.evaluate(() => sessionStorage.setItem('test-jar', 'ready'))
  await expectRestored(page)
  await expect(failure).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('ftube:session-reload'))).toMatch(/^\d+$/)
  expect(context.pages()).toHaveLength(1)
})

for (const busy of ['editing', 'playing', 'download', 'dialog'] as const) {
  test(`a session restored on return waits for Reload while busy (${busy})`, async ({ page }) => {
    const html = await openWithJar(page, 'empty')
    expect(await savedChoice(page)).toEqual(choice)
    await page.evaluate(async busy => {
      if (busy === 'editing') {
        const draft = document.createElement('textarea')
        draft.value = 'Unsent comment'
        document.body.append(draft)
        draft.focus()
      } else if (busy === 'playing') {
        const video = document.createElement('video')
        Object.defineProperty(video, 'paused', { value: false })
        document.body.append(video)
      } else if (busy === 'download') {
        const path = '/src/downloads/store.ts'
        const { startVideoDownload } = await import(path) as typeof import('../../src/downloads/store')
        void startVideoDownload(
          { target: { videoId: 'fixture', title: 'Test' }, mode: 'audio', audioKey: 'a', qualityLabel: 'AAC', container: 'm4a' },
          { engine: () => new Promise(() => {}) },
        )
      } else {
        const dialog = document.createElement('dialog')
        document.body.append(dialog)
        dialog.show()
      }
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
      sessionStorage.setItem('test-jar', 'ready')
      window.dispatchEvent(new Event('online'))
    }, busy)
    await expect(page.locator('.toast', { hasText: 'YouTube session available.' })).toHaveCount(0)
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('pageshow'))
    })
    const reload = page.locator('.toast').getByRole('button', { name: 'Reload', exact: true })
    await expect(reload).toBeVisible()
    await expect(html).toHaveAttribute('data-yt-signed-in', 'false')
    // the button does the same whatever kept the page busy
    if (busy !== 'editing') return
    await expect(page.locator('textarea:focus')).toHaveValue('Unsent comment')
    await reload.click()
    await expectRestored(page)
  })
}

test('an account response confirming sign-out prevents further restoration', async ({ page }) => {
  await openWithJar(page, 'logged-out', true)
  const failure = page.locator('.toast', { hasText: 'FTube could not confirm your sign-in.' })
  await expect(failure.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await expect.poll(() => savedChoice(page)).toEqual(none)
  await page.evaluate(() => sessionStorage.setItem('test-jar', 'ready'))
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-jar', 'ephemeral', { timeout: 20_000 })
  await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'false')
  await page.locator('header').getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Sign in to YouTube' })).toBeVisible()
  await expect(page.locator('header button.sign-in')).toHaveCount(0)
})

for (const when of ['the page answers', 'the settings come after that', 'the tab comes to the front'] as const) {
  test(`a sign-in the person saved on another device opens here once ${when}, and FKN is told that it works`, async ({ page }) => {
    await installYouTubeSession(page)
    await page.addInitScript(when => {
      if (window !== top || sessionStorage.getItem('test-jar')) return
      sessionStorage.setItem('test-jar', 'ready')
      // without `extensionSeen` a first visit changes the settings by itself, and any change makes FTube look
      const youtubeSignIn = when !== 'the settings come after that' || undefined
      localStorage.setItem('yt-client:settings', JSON.stringify({ extensionSeen: false, youtubeSignIn }))
      if (when === 'the tab comes to the front') Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    }, when)
    await page.goto('/privacy')
    const html = page.locator('html')
    if (when !== 'the page answers') {
      await page.waitForFunction(() => performance.getEntriesByName('yt:answered').length, undefined, { timeout: 30_000 })
      await expect(html).toHaveAttribute('data-jar', 'ephemeral', { timeout: 20_000 })
      await page.evaluate(async when => {
        if (when === 'the tab comes to the front') {
          Reflect.deleteProperty(document, 'hidden')
          document.dispatchEvent(new Event('visibilitychange'))
          return
        }
        const path = '/src/settings.ts'
        const { updateSettings } = await import(path) as typeof import('../../src/settings')
        updateSettings({ youtubeSignIn: true })
      }, when)
    }
    await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible({ timeout: 30_000 })
    await expect(html).toHaveAttribute('data-jar', 'synced')
    await expect(html).toHaveAttribute('data-kept', '{"signedIn":true}')
  })
}

test("a sign-in from before FTube had a cookie jar of its own ends, and FTube offers to sign in again", async ({ page }) => {
  await installYouTubeSession(page)
  await page.addInitScript(() => {
    if (window !== top || sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('yt-client:signed-in', '1')
  })
  await page.goto('/privacy')
  const offer = page.locator('.toast', { hasText: 'Sign in to YouTube again.' })
  await expect(offer.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible({ timeout: 20_000 })
  expect(await page.evaluate(() => localStorage.getItem('yt-client:signed-in'))).toBeNull()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 20_000 })
  await expect(offer).toHaveCount(0)
})

test('BotGuard calls wait past 5 s for an unanswered permission card, then settle once allowed', async ({ page }) => {
  await page.clock.install()
  await installYouTubeSession(page)
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => { errors.push(error.message) })

  await page.addInitScript(() => {
    if (window === top) sessionStorage.setItem('test-consent-hold', '1')
  })
  await page.goto('/privacy')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-engine', 'ready', { timeout: 20_000 })

  // Start the agent host attachment while the evaluation prompt stays unanswered for longer than 5 s.
  await page.evaluate(async () => {
    const clientPath = '/src/engine/client.ts'
    const agentPath = '/src/frame/agent.ts'
    const { startEngine } = await import(clientPath) as typeof import('../../src/engine/client')
    const { engineAgent } = await import(agentPath) as typeof import('../../src/frame/agent')
    await startEngine({ warmAgent: true })
    const agent = engineAgent()
    if (!agent) throw new Error('expected connected engine agent')
    ;(window as unknown as { __consentCreateSettled: boolean, __consentCreatePromise: Promise<number> }).__consentCreateSettled = false
    ;(window as unknown as { __consentCreatePromise: Promise<number> }).__consentCreatePromise = agent
      .create({ interpreter: '', program: '', globalName: 'bg', config: {} })
      .finally(() => {
        ;(window as unknown as { __consentCreateSettled: boolean }).__consentCreateSettled = true
      })
  })

  await expect(html).toHaveAttribute('data-consent-pending', 'true', { timeout: 15_000 })
  await page.clock.fastForward(6_200)
  expect(await page.evaluate(() => (window as unknown as { __consentCreateSettled: boolean }).__consentCreateSettled)).toBe(false)
  expect(errors).toEqual([])

  const sessionId = await page.evaluate(async () => {
    ;(window as unknown as { __releaseConsent?: () => void }).__releaseConsent?.()
    return (window as unknown as { __consentCreatePromise: Promise<number> }).__consentCreatePromise
  })
  expect(sessionId).toBe(1)
  await expect(html).toHaveAttribute('data-consent-pending', 'false')
  expect(errors).toEqual([])
})

test('a player that another app shows plays as nobody, and FTube stays signed in (APP-2239)', async ({ page, baseURL }) => {
  await installYouTubeSession(page)
  await page.addInitScript((choice) => {
    for (const [key, value] of Object.entries(choice)) localStorage.setItem(key, value)
    sessionStorage.setItem('test-jar', 'ready')
  }, choice)
  // where FKN puts an app that another one shows
  const mounted = new URL('/another-app', baseURL)
  mounted.hostname = 'ftube.sdbx.localhost'
  await page.route(mounted.href, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><iframe src="/"></iframe>' }))
  const html = page.locator('html'), inside = page.frameLocator('iframe').locator('html')
  for (const [path, of, jar] of [
    ['/embed/dockvid0001', html, 'synced'],
    // without controls, as a trailer
    ['/embed/dockvid0001?ui=0&autoplay=1', html, 'ephemeral'],
    [mounted.href, inside, 'ephemeral'],
  ] as const) {
    await page.goto(path)
    await expect(of).toHaveAttribute('data-jar', jar, { timeout: 20_000 })
    await expect(of).toHaveAttribute('data-yt-signed-in', String(jar === 'synced'), { timeout: 20_000 })
  }
  await expect(inside).toHaveAttribute('data-engine', 'ready')
  await page.goto('/privacy')
  await expectRestored(page)
})
