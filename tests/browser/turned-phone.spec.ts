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

/** What can be read or pressed at both ends of a turned phone, on one of which is its camera. */
const underTheCamera = (page: Page) => page.evaluate((camera) => {
  const found = new Set<string>()
  for (let y = 2; y < innerHeight; y += 6) {
    for (let x = 2; x < camera; x += 10) {
      for (const at of [x, innerWidth - x]) {
        const part = document.elementFromPoint(at, y)?.closest('a, button, input, img, video, svg, h1, h2, h3, p, span')
        if (part) found.add(part.outerHTML.slice(0, 160))
      }
    }
  }
  return [...found]
}, CAMERA)

/** The color of the screen at a point. */
const colorAt = async (page: Page, x: number, y: number) => {
  const dot = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: 'css' })
  return page.evaluate(async (url) => {
    const image = new Image()
    image.src = url
    await image.decode()
    const context = document.createElement('canvas').getContext('2d')!
    context.drawImage(image, 0, 0)
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }, `data:image/png;base64,${dot.toString('base64')}`)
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

/** Safari cuts what is fixed to every layer around it that hides what reaches over its sides (iOS 26.5, 2026-12-26), Chrome does not. */
const cutAsSafari = (page: Page) => page.evaluate(() => {
  for (const part of document.querySelectorAll<HTMLElement>('body *')) {
    const { isolation, overflowX, position, zIndex } = getComputedStyle(part)
    const layer = isolation === 'isolate' || (position !== 'static' && zIndex !== 'auto')
    if (layer && overflowX !== 'visible') part.style.clipPath = 'inset(0)'
  }
})

test('a Short\'s comments show two of them at once on a phone on its side', async ({ page }) => {
  await setInsets(page, { right: CAMERA, bottom: 20, left: CAMERA })
  await setupShortsRoutes(page)
  await answerComments(page)
  await page.goto('/shorts/shortvid001')
  await page.locator('[data-active="true"]').getByRole('button', { name: 'Comments', exact: true }).tap()
  await expect(page.locator('.compact-scroll .comment').first()).toBeVisible()
  await cutAsSafari(page)
  await expect.poll(() => wholeComments(page)).toBeGreaterThanOrEqual(2)
  await page.getByRole('button', { name: 'Sign in to comment' }).tap({ trial: true, timeout: 10_000 })
  await page.getByRole('button', { name: 'Close comments' }).tap({ timeout: 10_000 })
  await expect(page.locator('.compact-scroll')).toHaveCount(0)
})

test('a Short has the whole height of a phone on its side', async ({ page }) => {
  await setInsets(page, { right: CAMERA, bottom: 20, left: CAMERA })
  await setupShortsRoutes(page)
  await page.goto('/shorts/shortvid001')
  const short = page.locator('[data-active="true"] [data-shorts-player-root]')
  await expect(short).toBeVisible()
  await expect(page.locator('[data-phone-bar]')).toHaveCount(0)
  await expect(page.locator('header[data-site-header]')).toBeHidden()
  await expect.poll(async () => (await short.boundingBox())!.height).toBeGreaterThan(338 * 0.9)
  await expect(short).toBeInViewport({ ratio: 1 })
})

test('a party\'s chat stands over the player\'s buttons on a phone on its side, whole', async ({ page }) => {
  await createRelayRoom().seat(page, 'me')
  await openVideo(page)
  await page.evaluate(async (path) => {
    const { party } = await import(path) as typeof import('../../src/party')
    await party.create()
    for (let line = 1; line <= 9; line++) party.chat.send(`Line ${line}`)
  }, '/src/party/index.ts')
  const opener = page.getByRole('button', { name: 'Party chat', exact: true })
  const [round, bar] = await Promise.all([opener, page.locator('[data-player-root] .bar')].map(async part => (await part.boundingBox())!))
  expect(round!.y + round!.height).toBeLessThanOrEqual(bar!.y)
  await opener.tap()
  const chat = page.getByRole('region', { name: 'Party chat' })
  for (const height of [338, 292]) {
    await page.setViewportSize({ width: 874, height })
    await expect(chat.getByText('Line 9')).toBeInViewport({ ratio: 1 })
    const [panel, buttons] = await Promise.all([chat, page.locator('[data-player-root] .bar')].map(async part => (await part.boundingBox())!))
    expect(panel!.y).toBeGreaterThanOrEqual(0)
    expect(panel!.y + panel!.height).toBeLessThanOrEqual(buttons!.y)
  }
})

test.describe('nothing stands under the camera of a phone on its side', () => {
  test.beforeEach(({ page }) => setInsets(page, { right: CAMERA, bottom: 20, left: CAMERA }))

  test('on a page, with a message, the comments and a party\'s chat', async ({ page }) => {
    await createRelayRoom().seat(page, 'me')
    await openVideo(page)
    expect(await underTheCamera(page)).toEqual([])
    await page.evaluate(() => scrollTo(0, 400))
    expect(await underTheCamera(page)).toEqual([])
    await page.getByRole('button', { name: 'Comments', exact: true }).tap()
    await expect(page.getByText('Comment 0', { exact: true })).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
    await page.getByRole('button', { name: 'Close comments' }).tap()

    await page.evaluate(async (path) => {
      const { party } = await import(path) as typeof import('../../src/party')
      await party.create()
    }, '/src/party/index.ts')
    await page.getByRole('button', { name: 'Party chat', exact: true }).tap()
    await expect(page.getByRole('region', { name: 'Party chat' })).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
    await page.getByRole('textbox', { name: 'Party message' }).tap()
    await page.evaluate(() => {
      Object.defineProperty(visualViewport!, 'height', { configurable: true, value: innerHeight - 200 })
      visualViewport!.dispatchEvent(new Event('resize'))
    })
    await expect(page.getByRole('button', { name: 'Close chat' })).toBeHidden()
    expect(await underTheCamera(page)).toEqual([])
    await page.evaluate(async (path) => {
      const { showToast } = await import(path) as typeof import('../../src/components/ui/toast')
      showToast('Saved to Watch later')
    }, '/src/components/ui/toast.tsx')
    await expect(page.getByText('Saved to Watch later')).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
  })

  test('and beside the video it is black there, on a light page too', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await openVideo(page)
    for (const x of [20, 854]) await expect.poll(() => colorAt(page, x, 150)).toEqual([0, 0, 0])
    // it is high enough for that once its words are there
    await expect.poll(() => page.evaluate(() => { scrollTo(0, 300); return scrollY })).toBe(300)
    for (const x of [20, 854]) await expect.poll(() => colorAt(page, x, 150)).toEqual([249, 249, 249])
  })

  test('in the guide and the miniplayer', async ({ page }) => {
    await hideFknNotice(page)
    await page.goto('/settings')
    await page.getByRole('button', { name: 'Guide', exact: true }).tap()
    const guide = page.getByRole('dialog', { name: 'Guide' })
    await expect.poll(async () => (await guide.boundingBox())?.x).toBe(0)
    expect(await underTheCamera(page)).toEqual([])

    await openVideo(page)
    await expect.poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0)
    await page.keyboard.press('i')
    await expect(page.getByRole('complementary', { name: 'Miniplayer' })).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
  })

  test('in a wide window and a feed\'s settings', async ({ page }) => {
    await setupShortsRoutes(page)
    await page.goto('/')
    await page.getByRole('button', { name: 'Personalized feed' }).tap()
    const editor = page.getByRole('dialog', { name: 'Personalized feed' })
    await expect(editor).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
    await editor.getByRole('button', { name: 'Cancel' }).tap()
    await page.getByRole('button', { name: 'Feed display settings' }).tap()
    await expect(page.getByRole('heading', { name: 'Feed settings' })).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
  })

  test('in the settings and the window for the player\'s layout', async ({ page }) => {
    await page.goto('/settings?section=customization&tab=player')
    const open = page.getByRole('button', { name: 'Edit player layout', exact: true })
    await expect(open).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
    await open.tap()
    await expect(page.getByRole('dialog', { name: 'Customize player', exact: true })).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
  })

  test('in a menu near the side', async ({ page }) => {
    await openVideo(page)
    await page.mouse.click(800, 150, { button: 'right' })
    await expect(page.getByRole('menu', { name: 'Player menu' })).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
  })

  test('in a post\'s picture', async ({ page }) => {
    await hideFknNotice(page)
    await page.goto('/privacy')
    await page.evaluate(async (path) => {
      const { mountPostCardHarness } = await import(path) as typeof import('./fixtures/post-card-harness')
      mountPostCardHarness('multi')
    }, '/tests/browser/fixtures/post-card-harness.tsx')
    await page.getByRole('button', { name: 'View image 2 of 3 full size' }).tap()
    await expect(page.getByRole('button', { name: 'Close image' })).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
  })

  test('in Shorts on a wide phone, with the button for the next one', async ({ page }) => {
    await page.setViewportSize({ width: 956, height: 360 })
    await setupShortsRoutes(page)
    await page.goto('/shorts/shortvid001')
    await expect(page.getByRole('button', { name: 'Next short' })).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
  })

  test('in a video by itself', async ({ page }) => {
    await hideFknNotice(page)
    await installMockPlayback(page)
    await page.goto('/embed/dockvid0001?autoplay=1&mute=1')
    await expect(page.locator('video')).toBeVisible()
    expect(await underTheCamera(page)).toEqual([])
  })

  for (const [name, address] of [['a video', '/watch?v=dockvid0001'], ['a Short', '/shorts/shortvid001']] as const) {
    test(`with ${name} on the whole screen`, async ({ page }) => {
      if (name === 'a Short') await setupShortsRoutes(page)
      else await openVideo(page)
      await page.goto(address)
      await expect(page.locator('video').first()).toBeVisible()
      const filled = () => page.evaluate(() => Boolean(document.fullscreenElement))
      await expect(async () => {
        if (!await filled()) await page.keyboard.press('f')
        await expect.poll(filled, { timeout: 2_000 }).toBe(true)
      }).toPass()
      await expect.poll(() => underTheCamera(page)).toEqual([])
    })
  }
})

test('from the Home Screen the words of the bar stand above the line of an iPhone', async ({ page }) => {
  await hideFknNotice(page)
  await page.setViewportSize({ width: 402, height: 874 })
  await setInsets(page, { top: 62, bottom: 34 })
  await page.goto('/privacy')
  // Chrome answers with the insets also when a page doesn't ask for the whole screen, Safari with none
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/)
  const home = (await page.getByRole('navigation', { name: 'Phone navigation' }).getByRole('link', { name: 'Home' }).boundingBox())!
  expect(home.y + home.height).toBeLessThanOrEqual(874 - 34)
})
