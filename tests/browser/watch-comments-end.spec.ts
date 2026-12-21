import type { Page } from '@playwright/test'
import type { SourceComment, SourceCommentPage, SourceWatchMeta } from '../../src/sources/types'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const THUMB = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#1e293b"/></svg>',
)}`

const makeRelated = (prefix: string, start: number, count: number) =>
  Array.from({ length: count }, (_, idx) => {
    const n = start + idx
    const id = `${prefix}${String(n).padStart(4, '0')}`
    return {
      kind: 'video' as const,
      id,
      title: `Suggested Video ${n}`,
      thumbnail: THUMB,
      durationSeconds: 180 + n,
      viewCount: `${n}K`,
      publishedText: '1d ago',
      isLive: false,
      isUpcoming: false,
      isShort: false,
      badges: [],
      channel: { id: `UC${id}`, name: `Creator ${n}`, avatar: THUMB, isVerified: true, isVerifiedArtist: false },
      byline: [],
      collaborators: [],
    }
  })

const makeComment = (id: string, text: string): SourceComment => ({
  id,
  text,
  runs: [{ text }],
  publishedText: '1 hour ago',
  likeCountText: '12',
  replyCount: 0,
  isPinned: false,
  isHearted: false,
  isCreator: false,
  isMember: false,
  isLiked: false,
  isDisliked: false,
  author: { id: `UC-${id}`, name: `@user_${id}`, avatar: THUMB, isVerified: false, isVerifiedArtist: false },
})

const openWatchWithComments = async (page: Page, settings?: Record<string, unknown>) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await hideFknNotice(page)
  await installMockPlayback(page)
  if (settings) {
    await page.addInitScript((value) => {
      if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify(value))
    }, settings)
  }
  const page1Related = makeRelated('rel', 1, 14)
  const page2Related = makeRelated('rel', 15, 6)
  const commentPage1: SourceCommentPage = {
    items: Array.from({ length: 6 }, (_, i) => makeComment(`c${i + 1}`, `First page comment ${i + 1}`)),
    cursor: 'c-p2',
    disabled: false,
    countText: '8 Comments',
  }
  const commentPage2: SourceCommentPage = {
    items: [
      makeComment('c7', 'Second page comment 7'),
      makeComment('c8', 'Second page comment 8'),
    ],
    cursor: undefined,
    disabled: false,
  }
  await installEngineHook(page, ({ page1, page2, c1, c2 }) => ({
    call: async ({ args, method, next }) => {
      if (method === 'watch' && args[0] === 'dockvid0001') {
        const base = await next(...args) as SourceWatchMeta
        return {
          ...base,
          commentsHidden: false,
          commentCountText: '8 Comments',
          related: page1,
          relatedCursor: 'rel-p2',
        }
      }
      if (method === 'comments' && args[0] === 'dockvid0001') {
        return args[2] === 'c-p2' ? c2 : c1
      }
      if (method === 'relatedVideos' && args[0] === 'rel-p2') {
        return { items: page2, cursor: undefined }
      }
      return next(...args)
    },
  }), { page1: page1Related, page2: page2Related, c1: commentPage1, c2: commentPage2 })

  await page.goto('/watch?v=dockvid0001')
  const primary = page.locator('[data-player-root] video').first()
  await expect.poll(() => primary.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
}

test('auto-loads comments on scroll and renders full-width deduplicated suggested grid after comments end', async ({ page }) => {
  test.setTimeout(180_000)
  await openWatchWithComments(page)

  const commentsSection = page.locator('.comments-slot section')
  await expect(commentsSection.locator('.comment')).toHaveCount(6, { timeout: 60_000 })
  await expect(commentsSection.getByRole('button', { name: 'Show more', exact: true })).toHaveCount(0)

  // Scroll to trigger automatic comment continuation without clicking a button.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await expect(commentsSection.locator('.comment')).toHaveCount(8, { timeout: 30_000 })
  await expect(commentsSection).toContainText('Second page comment 8')

  const endGrid = page.locator('[data-comments-end-grid="true"]')
  await expect(endGrid).toBeVisible({ timeout: 30_000 })
  await expect(endGrid.getByRole('heading', { name: 'Suggested videos', exact: true })).toBeVisible()

  // The bottom grid spans across both watch columns rather than staying narrow under comments.
  const layout = await page.evaluate(() => {
    const endRect = document.querySelector('[data-comments-end-grid="true"]')!.getBoundingClientRect()
    const commentsRect = document.querySelector('.comments-slot')!.getBoundingClientRect()
    const secondaryRect = document.querySelector('aside.secondary')!.getBoundingClientRect()
    const combinedWidth = secondaryRect.right - commentsRect.left
    return {
      endWidth: endRect.width,
      commentsWidth: commentsRect.width,
      combinedWidth,
      endTop: endRect.top,
      commentsBottom: commentsRect.bottom,
    }
  })
  expect(layout.endWidth).toBeGreaterThan(layout.commentsWidth)
  expect(layout.endWidth).toBeGreaterThanOrEqual(layout.combinedWidth * 0.9)
  expect(layout.endTop).toBeGreaterThanOrEqual(layout.commentsBottom - 1)

  // Sidebar and end-of-comments grid stay deduplicated (zero overlapping video IDs when remainder exists).
  const readIds = async (selector: string) =>
    page.locator(selector).evaluateAll(links =>
      [...new Set(links.map(link => new URL(link.getAttribute('href')!, 'http://localhost').searchParams.get('v')))],
    )
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await expect.poll(async () => (await readIds('[data-comments-end-grid="true"] a[href^="/watch?v="]')).length).toBeGreaterThan(0)
  const sidebarIds = await readIds('aside.secondary article a[href^="/watch?v="]')
  const endGridIds = await readIds('[data-comments-end-grid="true"] article a[href^="/watch?v="]')
  expect(sidebarIds.length).toBeGreaterThan(0)
  expect(sidebarIds.some(id => endGridIds.includes(id))).toBe(false)
})

test('captures dark, light, and ambient full-page screenshots for visual check', async ({ page }) => {
  test.setTimeout(180_000)
  if (!process.env.CAPTURE_APP_1941) test.skip()
  await openWatchWithComments(page, { theme: 'dark', themeChosen: true, ambientMode: true, ambientArea: 'full-page' })
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await expect(page.locator('[data-comments-end-grid="true"]')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: '/tmp/app-1941-ambient.png' })

  await page.evaluate(async (path) => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ theme: 'dark', themeChosen: true, ambientMode: false })
  }, '/src/settings.ts')
  await page.waitForTimeout(300)
  await page.screenshot({ path: '/tmp/app-1941-dark.png' })

  await page.evaluate(async (path) => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ theme: 'light', themeChosen: true, ambientMode: false })
  }, '/src/settings.ts')
  await page.waitForTimeout(300)
  await page.screenshot({ path: '/tmp/app-1941-light.png' })
})
