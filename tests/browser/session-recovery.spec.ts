import type { Page } from '@playwright/test'

import { OTHER_PAGE_ID } from '../unit/fixtures/accounts-list'
import { expect, hideFknNotice, test } from './test'

const choice = { 'yt-client:signed-in': '1', 'yt-client:authuser': '1', 'yt-client:channel': OTHER_PAGE_ID }

const savedChoice = (page: Page) => page.evaluate(keys =>
  Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(choice))

const openWithJar = async (page: Page, state: 'partial' | 'empty' | '401' | 'logged-out') => {
  await hideFknNotice(page)
  await page.context().route('https://**', route => route.abort())
  await page.context().route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route(/\/src\/engine\/platform\.ts(?:\?t=\d+)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `export * from '/src/engine/platform.ts?original'
           export { waitForBroker } from '/tests/browser/fixtures/youtube-session.ts'`,
  }))
  // Seed the previous visit once. A reload must use exactly what FTube left behind.
  await page.route('**/previous-visit', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto('/previous-visit')
  await page.evaluate(({ choice, state }) => {
    for (const [key, value] of Object.entries(choice)) localStorage.setItem(key, value)
    sessionStorage.setItem('test-jar', state)
  }, { choice, state })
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
    await openWithJar(page, answer)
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
