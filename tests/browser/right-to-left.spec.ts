import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

const TITLE = 'هل أستطيع تحويل MrBeast إلى شيف محترف؟'
const LINE = 'اشترك من أجل الحظ السعيد مع MrBeast في مقاطع الفيديو المستقبلية!'

const open = async (page: Page, path: string) => {
  await installMockPlayback(page)
  await installEngineHook(page, ({ title, line }) => {
    const arabic = <Video extends { id: string }>(video: Video) => video.id === 'prevvid0002' ? { ...video, title } : video
    return {
      call: async ({ method, args, next }) => {
        const answer = await next(...args) as { results: { id: string }[], related: { id: string }[] }
        if (method === 'search') return { ...answer, results: answer.results.map(arabic) }
        if (method === 'comments') return { items: [{ id: 'c1', text: line, runs: [{ text: line }], replyCount: 0, author: { id: 'UC1', name: '@viewer' } }] }
        if (method !== 'watch') return answer
        const description = Array.from({ length: 9 }, () => line).join('\n')
        return { ...answer, title, description, descriptionRuns: [{ text: description }], related: answer.related.map(arabic), commentsHidden: false }
      },
    }
  }, { title: TITLE, line: LINE })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(path)
}

/** How far from the left of the page each of those words of a text stands. */
const places = (text: Locator, words: string[]) => text.evaluate((node, words) => {
  const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  const letters = walk.nextNode() as Text
  return words.map((word) => {
    const range = document.createRange()
    range.setStart(letters, letters.data.indexOf(word))
    range.setEnd(letters, letters.data.indexOf(word) + word.length)
    return range.getBoundingClientRect().x
  })
}, words)

const expectFromTheRight = async (text: Locator, words: string[]) => {
  const at = await places(text, words)
  expect(at).toEqual([...at].sort((a, b) => b - a))
}

const expectToEndAt = async (text: Locator, x: number) => {
  const [end] = await places(text, ['؟'])
  expect(end).toBeCloseTo(x, 0)
}

test('a title in Arabic is read from the right, and stands where one in English does', async ({ page }) => {
  await open(page, '/results?search_query=test')
  const card = (id: string) => page.locator(`[data-kb-card-key="video:${id}"] .title`)
  await expect(card('prevvid0002')).toHaveText(TITLE)
  await expectFromTheRight(card('prevvid0002'), ['هل', 'MrBeast', 'محترف'])
  await expect(card('dockvid0001')).toHaveCSS('direction', 'ltr')
  await expectToEndAt(card('prevvid0002'), (await card('dockvid0001').boundingBox())!.x)

  await card('dockvid0001').getByRole('link').click()
  await expect(page.locator('h1.title')).toHaveText(TITLE)
  await expectFromTheRight(page.locator('h1.title'), ['هل', 'MrBeast', 'محترف'])
  await expectToEndAt(page.locator('h1.title'), (await page.locator('.title-row').boundingBox())!.x)
})

test('a description in Arabic is read from the right, and is cut at its left', async ({ page }) => {
  await open(page, '/watch?v=dockvid0001')
  const text = page.locator('.snippet .text')
  const more = page.locator('.snippet .more')
  await expect(more).toBeVisible({ timeout: 60_000 })
  await expectFromTheRight(text, ['اشترك', 'MrBeast', '!'])
  const [end] = await places(text, ['!'])
  const button = (await more.boundingBox())!
  // right behind the last word that is seen
  expect(end! - button.x - button.width).toBeGreaterThan(0)
  expect(end! - button.x - button.width).toBeLessThan(12)
  await more.click()
  await expect(more).toHaveCount(0)
  await expect(text).toContainText(LINE)
})

test('a comment in Arabic is read from the right, beside the picture of who wrote it (APP-2475)', async ({ page }) => {
  // it would come in English by itself
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ autoTranslateComments: false })))
  await open(page, '/watch?v=dockvid0001')
  const comment = page.locator('.comments-slot .comment .text')
  await expect(comment).toHaveText(LINE, { timeout: 60_000 })
  await expectFromTheRight(comment, ['اشترك', 'MrBeast', '!'])
  const [text, name] = [await comment.boundingBox(), await page.locator('.comments-slot .comment .byline').boundingBox()]
  expect(text!.x).toBeCloseTo(name!.x, 0)
})
