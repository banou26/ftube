import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

/* The switch on the real watch page, over a made-up video with one card and one end screen element from its first second
   on. Real ones are held by info-cards.spec.ts and end-screen-elements.spec.ts. */

const video = (page: Page) => page.locator('[data-player-root] video')
const currentTime = (page: Page) => video(page).evaluate(element => (element as HTMLVideoElement).currentTime)

const wake = async (page: Page) => {
  const surface = (await page.locator('[data-player-surface]').boundingBox())!
  await page.mouse.move(surface.x + 200, surface.y + 200)
  await page.mouse.move(surface.x + 240, surface.y + 220)
}

const showCards = (page: Page) => page.getByRole('button', { name: 'Show cards', exact: true })

test('toggles Annotations off and on in Player settings, persisting across reload and hiding both cards and end screen elements', async ({ page }) => {
  await installMockPlayback(page, {
    endScreen: [{
      kind: 'video', videoId: 'prevvid0002', title: 'Second Preview Video', left: 0.55, top: 0.25, width: 0.35, aspectRatio: 16 / 9, startMs: 1_000, endMs: 180_000,
    }],
  })
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      const answer = await next(...args)
      if (method !== 'watch') return answer
      return { ...answer as object, cardTeasers: [{ text: 'Featured video', startMs: 1_000, durationMs: 500 }] }
    },
  }))
  await page.addInitScript(() => {
    if (window !== top || localStorage.getItem('yt-client:settings')) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ annotations: true, playerMenuHidden: [] }))
  })
  await page.goto('/watch?v=dockvid0001')

  const hide = page.getByRole('button', { name: 'Hide endscreen cards', exact: true })
  await expect(hide).toBeVisible({ timeout: 30_000 })
  await expect(async () => {
    await wake(page)
    await expect(showCards(page)).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
  await video(page).evaluate(element => (element as HTMLVideoElement).pause())

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  const annotations = page.getByRole('menu', { name: 'More options' }).getByRole('menuitemcheckbox', { name: /^Annotations/ })
  await expect(annotations).toHaveAttribute('aria-checked', 'true')
  await expect(annotations).toHaveText('AnnotationsOn')

  await annotations.click()
  await expect(annotations).toHaveAttribute('aria-checked', 'false')
  await expect(annotations).toHaveText('AnnotationsOff')
  await expect(showCards(page)).toHaveCount(0)
  await expect(hide).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') || '{}').annotations)).toBe(false)

  await page.reload()
  await expect.poll(() => currentTime(page), { timeout: 30_000, message: 'playback did not start after reload' }).toBeGreaterThan(2)
  await video(page).evaluate(element => (element as HTMLVideoElement).pause())
  await wake(page)
  await expect(showCards(page)).toHaveCount(0)
  await expect(hide).toHaveCount(0)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: 'More options', exact: true }).click()
  const reloadedToggle = page.getByRole('menu', { name: 'More options' }).getByRole('menuitemcheckbox', { name: /^Annotations/ })
  await expect(reloadedToggle).toHaveAttribute('aria-checked', 'false')
  await expect(reloadedToggle).toHaveText('AnnotationsOff')

  await reloadedToggle.click()
  await expect(reloadedToggle).toHaveAttribute('aria-checked', 'true')
  await expect(reloadedToggle).toHaveText('AnnotationsOn')
  await expect(hide).toBeVisible({ timeout: 5_000 })
  await wake(page)
  await expect(showCards(page)).toBeVisible({ timeout: 5_000 })
})
