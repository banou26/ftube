import type { Page } from '@playwright/test'

import { expect, test } from './test'

// a request through the FKN page's own fetch, from the in-process engine's module (the dev server serves it at this path)
const readThroughPage = (page: Page) => page.evaluate(async (path) => {
  const agent = await import(path) as typeof import('../../src/frame/agent')
  return (await agent.pageFetch('https://www.youtube.com/generate_204', { method: 'GET' })).status
}, '/src/frame/agent.ts')

/* Chrome stops an idle service worker after 30 s, and one Playwright is attached to never idles out, so the stop is
   forced. The FKN page reads through mirage's service worker on sdbx.app, which signed in is every account
   request; after the stop a read must still answer, from a worker that started again. */
test("a read through the FKN page answers after the page's service worker was stopped", async ({ page }) => {
  test.setTimeout(180_000)
  const workers: string[] = []
  const cdp = await page.context().newCDPSession(page)
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
    for (const version of versions) workers.push(`${new URL(version.scriptURL).hostname} ${version.runningStatus}`)
  })
  await cdp.send('ServiceWorker.enable')
  await page.goto('/watch?v=dQw4w9WgXcQ')
  await expect(page.locator('html')).toHaveAttribute('data-yt-mint', 'session', { timeout: 120_000 })
  expect(await readThroughPage(page)).toBe(204)

  const before = workers.length
  await cdp.send('ServiceWorker.stopAllWorkers')
  await expect.poll(() => workers.slice(before).some((entry) => entry.endsWith('sdbx.app stopped')), { timeout: 15_000 }).toBe(true)
  expect(await readThroughPage(page)).toBe(204)
  expect(workers.slice(before).filter((entry) => /sdbx\.app (starting|running)$/.test(entry)), 'the worker never started again, so the stop proved nothing').not.toEqual([])

  // and its VM builds a new BotGuard session from scratch
  await page.evaluate(() => { document.documentElement.dataset.ytMint = 'none' })
  await page.evaluate(async (path) => {
    const botguard = await import(path) as typeof import('../../src/frame/botguard')
    await botguard.recoverPoTokenSession()
    await botguard.mintPoToken('dQw4w9WgXcQ')
  }, '/src/frame/botguard.ts')
  await expect(page.locator('html')).toHaveAttribute('data-yt-mint', 'session')
})
