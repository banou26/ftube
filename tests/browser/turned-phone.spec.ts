import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { setupShortsRoutes } from './mock-shorts'
import { createRelayRoom } from './relay-room'
import { expect, hideFknNotice, test } from './test'

const CAMERA = 62

/** What an iPhone 17 draws over a page that asks for the whole screen: on its side, or upright from its Home Screen. */
const setInsets = async (page: Page, insets: { top?: number, right?: number, bottom?: number, left?: number }) => {
  const browser = await page.context().newCDPSession(page)
  await browser.send('Emulation.setSafeAreaInsetsOverride', { insets })
}

/** Twelve comments of one line for every video. */
const answerComments = (page: Page) => installEngineHook(page, () => ({
  call: async ({ method, args, next }) => {
    if (method === 'watch') return { ...await next(...args) as object, commentsHidden: false, commentCountText: '12' }
    if (method !== 'comments') return next(...args)
    return {
      disabled: false,
      items: Array.from({ length: 12 }, (_, index) => ({
        id: String(index), runs: [{ text: `Comment ${index}` }], text: '', publishedText: '1 hour ago', likeCountText: '12', replyCount: 0,
        isPinned: false, isHearted: false, isCreator: false, isLiked: false, isDisliked: false,
        author: { id: `UC${index}`, name: `@viewer${index}`, isVerified: false, isVerifiedArtist: false },
      })),
    }
  },
}))

const openVideo = async (page: Page) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await answerComments(page)
  await page.goto('/watch?v=dockvid0001')
  await expect(page.locator('[data-player-root] video')).toBeVisible()
}

/** The comments that can be read from head to foot. */
const wholeComments = (page: Page) => page.locator('.compact-scroll').evaluate(list => [...list.querySelectorAll('.comment')].filter((comment) => {
  const { left, top, bottom } = comment.getBoundingClientRect()
  return [top + 1, bottom - 1].every(y => comment.contains(document.elementFromPoint(left + 60, y)))
}).length)

test.use({ viewport: { width: 874, height: 338 }, isMobile: true, hasTouch: true })

// the second as Safari with its row of tabs
for (const height of [338, 292]) {
  test(`a video's comments show two of them at once on a phone on its side, ${height} px high`, async ({ page }) => {
    await page.setViewportSize({ width: 874, height })
    await setInsets(page, { right: CAMERA, bottom: 20, left: CAMERA })
    await openVideo(page)
    await page.getByRole('button', { name: 'Comments', exact: true }).tap()
    await expect(page.getByRole('tab', { name: 'Most Liked' })).toBeInViewport({ ratio: 1 })
    await expect.poll(() => wholeComments(page)).toBeGreaterThanOrEqual(2)

    // the choices go with the comments, the way out stays
    await page.locator('.compact-scroll').evaluate((list) => { list.scrollTop = 150 })
    await expect(page.getByRole('tab', { name: 'Most Liked' })).not.toBeInViewport()
    await page.getByRole('button', { name: 'Close comments' }).tap()
    await expect(page.locator('.compact-scroll')).toHaveCount(0)
  })
}

test('a Short\'s comments show two of them at once on a phone on its side', async ({ page }) => {
  await setInsets(page, { right: CAMERA, bottom: 20, left: CAMERA })
  await setupShortsRoutes(page)
  await answerComments(page)
  await page.goto('/shorts/shortvid001')
  await page.locator('[data-active="true"]').getByRole('button', { name: 'Comments', exact: true }).tap()
  await expect.poll(() => wholeComments(page)).toBeGreaterThanOrEqual(2)
  await page.getByRole('button', { name: 'Sign in to comment' }).tap({ trial: true })
  await page.getByRole('button', { name: 'Close comments' }).tap()
  await expect(page.locator('.compact-scroll')).toHaveCount(0)
})

test('a party\'s chat stands over the player\'s buttons on a phone on its side, whole', async ({ page }) => {
  await createRelayRoom().seat(page, 'me')
  await openVideo(page)
  await page.evaluate(async (path) => {
    const { party } = await import(path) as typeof import('../../src/party')
    await party.create()
    for (let line = 1; line <= 9; line++) party.chat.send(`Line ${line}`)
  }, '/src/party/index.ts')
  await page.getByRole('button', { name: 'Party chat', exact: true }).tap()
  const chat = page.getByRole('region', { name: 'Party chat' })
  for (const height of [338, 292]) {
    await page.setViewportSize({ width: 874, height })
    await expect(chat.getByText('Line 9')).toBeInViewport({ ratio: 1 })
    const [panel, buttons] = await Promise.all([chat, page.locator('[data-player-root] .bar')].map(async part => (await part.boundingBox())!))
    expect(panel!.y).toBeGreaterThanOrEqual(0)
    expect(panel!.y + panel!.height).toBeLessThanOrEqual(buttons!.y)
  }
})
