import type { Page } from '@playwright/test'

import { OTHER_PAGE_ID } from '../unit/fixtures/accounts-list'
import { installYouTubeSession } from './mock-youtube-session'
import { expect, test } from './test'

const choice = { 'yt-client:signed-in': '1', 'yt-client:authuser': '1', 'yt-client:channel': OTHER_PAGE_ID }

const savedChoice = (page: Page) => page.evaluate(keys =>
  Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(choice))

const openWithJar = async (page: Page, state: 'partial' | 'empty' | '401' | 'logged-out', returning = false) => {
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
  await expect(html).toHaveAttribute('data-jar', 'persistent', { timeout: 20_000 })
  await expect(html).toHaveAttribute('data-engine', 'ready', { timeout: 20_000 })
  await expect(page.locator('header button.sign-in')).toBeVisible({ timeout: 15_000 })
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

test('a cloud sign-in return waits for the saved session before reporting failure', async ({ page, context }) => {
  await openWithJar(page, 'partial', true)
  const failure = page.getByText('FTube could not confirm your sign-in.')
  await expect(failure).toHaveCount(0)
  await page.evaluate(() => sessionStorage.setItem('test-jar', 'ready'))
  await expectRestored(page)
  await expect(failure).toHaveCount(0)
  expect(context.pages()).toHaveLength(1)
})

test('a cloud sign-in return offers one recheck after the last empty read', async ({ page, context }) => {
  await openWithJar(page, 'empty', true)
  const failure = page.locator('.toast', { hasText: 'FTube could not confirm your sign-in.' })
  await expect(failure).toHaveCount(0)
  await expect(failure.getByRole('button', { name: 'Check again' })).toBeVisible({ timeout: 25_000 })
  await expect(failure).toHaveCount(1)
  expect(context.pages()).toHaveLength(1)
})

test('an installed page restores its session in place after preferences arrive first', async ({ page, context }) => {
  const html = await openWithJar(page, 'partial')
  await expect(html).toHaveAttribute('data-yt-signed-in', 'false')
  expect(await savedChoice(page)).toEqual(choice)
  await expect(html).toHaveAttribute('data-attachments', '1')
  await page.evaluate(() => sessionStorage.setItem('test-jar', 'ready'))
  await expectRestored(page)
  expect(await page.evaluate(() => sessionStorage.getItem('ftube:session-reload'))).toMatch(/^\d+$/)
  expect(context.pages()).toHaveLength(1)
})

for (const busy of ['editing', 'playing', 'download', 'dialog', 'recent reload'] as const) {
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
      } else if (busy === 'dialog') {
        const dialog = document.createElement('dialog')
        document.body.append(dialog)
        dialog.show()
      } else sessionStorage.setItem('ftube:session-reload', String(Date.now()))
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
    if (busy === 'editing') await expect(page.locator('textarea:focus')).toHaveValue('Unsent comment')
    await reload.click()
    await expectRestored(page)
  })
}

for (const answer of ['401', 'logged-out'] as const) {
  test(`an account response confirming sign-out (${answer}) prevents further restoration`, async ({ page }) => {
    await openWithJar(page, answer, true)
    const failure = page.locator('.toast', { hasText: 'FTube could not confirm your sign-in.' })
    await expect(failure.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await expect.poll(() => savedChoice(page)).toEqual({
      'yt-client:signed-in': null, 'yt-client:authuser': null, 'yt-client:channel': null,
    })
    await page.evaluate(() => sessionStorage.setItem('test-jar', 'ready'))
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-jar', 'ephemeral', { timeout: 20_000 })
    await expect(page.locator('html')).toHaveAttribute('data-yt-signed-in', 'false')
    await expect(page.locator('header button.sign-in')).toBeVisible()
  })
}

test('BotGuard calls wait past 5 s for an unanswered permission card, then settle once allowed', async ({ page }) => {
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
  await page.waitForTimeout(6_200)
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
    ['/embed/dockvid0001', html, 'persistent'],
    // without controls, as a trailer
    ['/embed/dockvid0001?ui=0&autoplay=1', html, 'ephemeral'],
    [mounted.href, inside, 'ephemeral'],
  ] as const) {
    await page.goto(path)
    await expect(of).toHaveAttribute('data-jar', jar, { timeout: 20_000 })
    await expect(of).toHaveAttribute('data-yt-signed-in', String(jar === 'persistent'), { timeout: 20_000 })
  }
  await expect(inside).toHaveAttribute('data-engine', 'ready')
  await page.goto('/privacy')
  await expectRestored(page)
})
