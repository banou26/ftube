import type { Page } from '@playwright/test'

import { combineCues, toWebVtt } from '../../src/frame/captions'
import { installKeptPlayback, SESSION } from './kept-playback'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, startCaptionsOff, test } from './test'

const original = [{ startMs: 0, endMs: 16000, text: 'Next stop' }]
const translated = [{ startMs: 0, endMs: 16000, text: 'Prochain arrêt' }]
const lines = (page: Page) => page.locator('[data-caption-cue]')
const player = (page: Page) => page.locator('[data-player-root]')
const pick = (page: Page, title: string) => page.getByRole('menuitem', { name: title, exact: true }).click()
const open = async (page: Page) => {
  await player(page).hover()
  await player(page).getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('menuitem', { name: /^Subtitles/ }).click()
}
const pause = async (page: Page) => {
  const video = player(page).locator('video')
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0.2)
  await video.evaluate((v: HTMLVideoElement) => v.pause())
}

test.beforeEach(async ({ page }) => {
  await hideFknNotice(page)
  await startCaptionsOff(page)
  await installMockPlayback(page)
  await page.unroute('**/src/player/shaka.ts*')
  await installKeptPlayback(page)
  await installEngineHook(page, ({ session, plain, french, pair }) => ({
    call: ({ method, args, next }) => {
      if (method === 'openPlayback') return session
      if (method !== 'captionCues') return next(...args)
      if (args[2] === 'de') throw new Error('Translation unavailable')
      return args[2] === 'fr' ? (args[3] ? pair : french) : plain
    },
  }), {
    session: { ...SESSION, translationLanguages: [
      { languageCode: 'en', label: 'English' },
      { languageCode: 'fr', label: 'French' },
      { languageCode: 'de', label: 'German' },
    ] },
    plain: toWebVtt(original), french: toWebVtt(translated), pair: toWebVtt(combineCues(original, translated)),
  })
  await page.goto('/watch?v=dockvid0001')
  await pause(page)
  await open(page)
})

test('a pair can be selected from Off without closing and reopening Subtitles', async ({ page }) => {
  await page.getByRole('menuitem', { name: /^Second language/ }).click()
  await pick(page, 'Off')
  await expect(lines(page)).toHaveCount(0)
  await open(page)
  await page.getByRole('menuitem', { name: /^Second language/ }).click()
  await pick(page, 'French')
  await expect(lines(page)).toHaveText(['Next stop', 'Prochain arrêt'])
})

const fromEnglish = async (page: Page) => {
  await pick(page, 'English')
  await expect(lines(page)).toHaveText(['Next stop'])
  await open(page)
  await pick(page, 'Second language')
  await expect(page.getByRole('menuitem', { name: 'English', exact: true })).toHaveCount(0)
}

test('a bilingual track survives CC and reload, and can be removed without losing the source', async ({ page }) => {
  await fromEnglish(page)
  await pick(page, 'French')
  const pair = ['Next stop', 'Prochain arrêt']
  await expect(lines(page)).toHaveText(pair)
  await page.keyboard.press('c')
  await expect(lines(page)).toHaveCount(0)
  await page.keyboard.press('c')
  await expect(lines(page)).toHaveText(pair)
  await page.reload()
  await pause(page)
  await expect(lines(page)).toHaveText(pair)
  await open(page)
  await expect(page.getByRole('menuitem', { name: 'English + French', exact: true })).toBeVisible()
  await pick(page, 'Second language')
  await pick(page, 'Off')
  await expect(lines(page)).toHaveText(['Next stop'])
  await open(page)
  await pick(page, 'Auto-translate')
  await pick(page, 'French')
  await expect(lines(page)).toHaveText(['Prochain arrêt'])
  await page.reload()
  await pause(page)
  await expect(lines(page)).toHaveText(['Prochain arrêt'])
})

test('the original stays readable after a failed translation and a pair fits a narrow player', async ({ page }) => {
  await fromEnglish(page)
  await pick(page, 'German')
  await expect(page.getByText('Second language unavailable. Try again later.')).toBeVisible()
  await expect(lines(page)).toHaveText(['Next stop'])
  await open(page)
  await pick(page, 'Second language')
  await pick(page, 'French')
  await expect(lines(page)).toHaveText(['Next stop', 'Prochain arrêt'])
  await page.setViewportSize({ width: 320, height: 680 })
  // The wrapper extends to the edge of its clipping layer. Check the actual text
  // on both lines, including any wrapped fragments, after the layout settles.
  await expect.poll(() => player(page).evaluate(root => {
    const video = root.getBoundingClientRect()
    const layer = root.querySelector('[data-caption-overlay]')!.getBoundingClientRect()
    return Array.from(root.querySelectorAll('[data-caption-cue]'), cue => {
      const parts = Array.from(cue.getClientRects())
      return parts.length > 0 && parts.every(rect =>
        rect.width > 0 && rect.height > 0
        && rect.left >= Math.max(0, video.left, layer.left) && rect.right <= Math.min(innerWidth, video.right, layer.right)
        && rect.top >= Math.max(0, video.top, layer.top) && rect.bottom <= Math.min(innerHeight, video.bottom, layer.bottom))
    })
  })).toEqual([true, true])
})
