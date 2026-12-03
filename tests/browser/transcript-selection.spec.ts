import type { Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

const dragText = async (page: Page, from: { x: number, y: number }, to: { x: number, y: number }) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 10 })
  await page.mouse.up()
}

test('transcript lines and chapters allow mouse text selection without seeking, while click and keyboard still seek', async ({ page }) => {
  test.setTimeout(120_000)
  await installMockPlayback(page)
  await page.addInitScript(() => {
    if (window.top !== window) return
    const thumb = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#1e293b"/></svg>',
    )}`
    const prevPost = Object.getOwnPropertyDescriptor(MessagePort.prototype, 'postMessage')!.value as (
      this: MessagePort,
      message: unknown,
      ...rest: unknown[]
    ) => void
    MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, ...rest: unknown[]) {
      const req = message as { id?: number, method?: string, args?: unknown[] } | null
      if (req?.method === 'watch') {
        const id = typeof req.args?.[0] === 'string' ? req.args[0] : 'dockvid0001'
        setTimeout(() => this.dispatchEvent(new MessageEvent('message', {
          data: {
            id: req.id,
            result: {
              id,
              title: 'First Search Video',
              viewCountText: '120,000 views',
              publishedDateText: 'Nov 26, 2026',
              shortViewCountText: '120K views',
              relativeDateText: '2d ago',
              hashtags: [],
              likeCountText: '5K',
              commentCountText: '0',
              description: 'Mock watch video',
              descriptionRuns: [{ text: 'Mock watch video' }],
              likeStatus: 'INDIFFERENT',
              channel: {
                id: `UC${id}`,
                name: 'Channel One',
                avatar: thumb,
                subscriberCountText: '500K subscribers',
                isSubscribed: false,
                isVerified: true,
              },
              related: [],
              relatedChips: [],
              chapters: [],
              cardTeasers: [],
              commentsHidden: true,
              transcriptPanel: { panelId: 'p1', params: 'params1' },
            },
          },
        })), 0)
        return
      }
      if (req?.method === 'transcript') {
        setTimeout(() => this.dispatchEvent(new MessageEvent('message', {
          data: {
            id: req.id,
            result: {
              searchToken: null,
              sections: [{
                title: 'Chapter 1: Opening overview',
                startSeconds: 0,
                lines: [
                  { startSeconds: 5, timestamp: '0:05', text: 'First transcript sentence to select cleanly.' },
                  { startSeconds: 12, timestamp: '0:12', text: 'Second transcript sentence across the next row.' },
                ],
              }],
            },
          },
        })), 0)
        return
      }
      return (prevPost as (this: MessagePort, message: unknown, ...args: unknown[]) => void).call(this, message, ...rest)
    } as typeof MessagePort.prototype.postMessage
  })

  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('[data-player-root] video')
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).readyState).catch(() => 0), { timeout: 60_000 }).toBeGreaterThanOrEqual(2)
  await video.evaluate((el) => {
    const media = el as HTMLVideoElement
    media.pause()
    media.currentTime = 0
  })

  const box = page.locator('main div:has(> .snippet)')
  await box.click({ position: { x: 20, y: 10 } })
  const descriptionTranscript = box.locator('section[aria-label="Transcript"]')
  await expect(descriptionTranscript.getByRole('button', { name: 'Show transcript' })).toBeVisible()
  await descriptionTranscript.getByRole('button', { name: 'Show transcript' }).click()

  const panel = page.locator('section[aria-label="Transcript"]:has(.transcript-lines)')
  const chapter = panel.getByRole('button', { name: 'Chapter 1: Opening overview' })
  const lines = panel.locator('.transcript-line')
  const firstLine = lines.nth(0)
  const secondLine = lines.nth(1)
  await expect(firstLine).toBeVisible()
  await expect(secondLine).toBeVisible()

  const firstBox = await firstLine.boundingBox()
  const secondBox = await secondLine.boundingBox()
  const chapterBox = await chapter.boundingBox()
  expect(firstBox).not.toBeNull()
  expect(secondBox).not.toBeNull()
  expect(chapterBox).not.toBeNull()

  const currentTime = () => video.evaluate(el => (el as HTMLVideoElement).currentTime)
  const paused = () => video.evaluate(el => (el as HTMLVideoElement).paused)

  // 1. Drag across text inside a single transcript line: must select text and must NOT seek
  const lineTextRect = await firstLine.evaluate((el) => {
    const range = document.createRange()
    if (el.lastChild) range.selectNodeContents(el.lastChild)
    return range.getBoundingClientRect().toJSON() as { left: number, right: number, top: number, height: number }
  })
  await dragText(
    page,
    { x: lineTextRect.left + 8, y: lineTextRect.top + Math.min(12, lineTextRect.height / 2) },
    { x: lineTextRect.right - 8, y: lineTextRect.top + Math.min(12, lineTextRect.height / 2) },
  )
  const singleLineSelection = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  expect(singleLineSelection.length).toBeGreaterThan(5)
  expect(singleLineSelection).toMatch(/First transcript|transcript sentence|sentence to select/)
  await page.waitForTimeout(350)
  expect(await currentTime()).toBe(0)

  // 2. Drag across chapter heading and both transcript lines: selects across rows without seeking
  await dragText(
    page,
    { x: chapterBox!.x + 4, y: chapterBox!.y + Math.min(16, chapterBox!.height / 2) },
    { x: secondBox!.x + secondBox!.width - 16, y: secondBox!.y + secondBox!.height - 12 },
  )
  const multiSelection = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  expect(multiSelection).toContain('Chapter 1')
  expect(multiSelection).toContain('Second transcript')
  await page.waitForTimeout(350)
  expect(await currentTime()).toBe(0)

  // 2b. Double-clicking a transcript word selects it cleanly without seeking
  await page.mouse.dblclick(lineTextRect.left + 32, lineTextRect.top + Math.min(12, lineTextRect.height / 2))
  const dblSelection = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  expect(dblSelection.trim().length).toBeGreaterThan(2)
  await page.waitForTimeout(350)
  expect(await currentTime()).toBe(0)

  // 3. Single-click on line 2 right after selection still seeks and marks aria-current="true"
  await secondLine.click()
  await expect(secondLine).toHaveAttribute('aria-current', 'true')
  await expect.poll(currentTime).toBe(12)

  // 4. Single-click on chapter heading seeks to chapter start (0, paused) and marks aria-current="true"
  await chapter.click()
  await expect(chapter).toHaveAttribute('aria-current', 'true')
  await expect.poll(currentTime).toBe(0)

  // 5. Keyboard activation via Enter and Space still seeks cleanly without toggling video playback
  await firstLine.focus()
  await page.keyboard.press('Enter')
  await expect(firstLine).toHaveAttribute('aria-current', 'true')
  await expect.poll(currentTime).toBe(5)

  await secondLine.focus()
  await page.keyboard.press('Space')
  await expect(secondLine).toHaveAttribute('aria-current', 'true')
  await expect.poll(currentTime).toBe(12)
  expect(await paused()).toBe(true)
})
