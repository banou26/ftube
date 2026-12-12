import type { Page } from '@playwright/test'

import { holdEnginePlayback } from './mock-engine'
import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/shorts-menu-harness.tsx'

// Firefox (media.contextmenu.video-overlay-detection) gives the <video> menu for a right-click on anything over a
// video that is not an image or a canvas, unless opaque content hides the video at that point (nodesFromRect with
// onlyVisible). So a link over a Short's video must be hit as an image, or lie on an opaque card.

const openHarness = async (page: Page) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await holdEnginePlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')
  await page.mouse.move(2, 200)

  const root = page.locator('[data-shorts-menu-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async ([path]) => {
        const harness = await import(path!) as { mountShortsMenuHarness: (m: 'full' | 'tracks') => unknown }
        harness.mountShortsMenuHarness('full')
      }, [HARNESS])
    }
    await expect(root).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  const slide = root.locator('[data-short-id="short-1"]')
  await expect(slide.locator('.short-title')).toHaveText('The AI Model Iceberg', { timeout: 15_000 })
  return slide
}

test('a right-click on a Short\'s channel name lands on an image inside the channel link, and a click still opens the channel (APP-1355)', async ({ page }) => {
  const slide = await openHarness(page)
  const name = slide.locator('.meta .name')
  await expect(name).toHaveText('RTBF iXPé')
  const href = await name.getAttribute('href')
  expect(href).toMatch(/^\/channel\/./)

  const box = (await name.boundingBox())!
  const points = [
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    { x: box.x + 3, y: box.y + box.height / 2 },
    { x: box.x + box.width - 3, y: box.y + box.height / 2 },
  ]
  for (const point of points) {
    const hit = await page.evaluate(({ x, y }) => {
      const stack = document.elementsFromPoint(x, y)
      const top = stack[0] as HTMLElement | undefined
      return {
        tag: top?.tagName ?? null,
        hasSrc: top instanceof HTMLImageElement && Boolean(top.currentSrc || top.getAttribute('src')),
        linkHref: top?.closest('a')?.getAttribute('href') ?? null,
        linkClass: top?.closest('a')?.className ?? null,
        overVideo: stack.some(el => el.tagName === 'VIDEO'),
      }
    }, point)
    expect(hit).toEqual({ tag: 'IMG', hasSrc: true, linkHref: href, linkClass: expect.stringContaining('name'), overVideo: true })
  }

  await page.evaluate(() => {
    document.addEventListener('contextmenu', (event) => {
      const target = event.target as HTMLElement
      ;(window as unknown as { __menuTarget?: string }).__menuTarget = `${target.tagName}>${target.closest('a')?.getAttribute('href') ?? ''}`
      event.preventDefault()
    }, { once: true, capture: true })
  })
  await page.mouse.click(points[0]!.x, points[0]!.y, { button: 'right' })
  await expect.poll(() => page.evaluate(() => (window as unknown as { __menuTarget?: string }).__menuTarget)).toBe(`IMG>${href}`)

  await name.click()
  await expect.poll(() => page.evaluate(() => location.pathname)).toBe(href)
})

test('the Short\'s description card is opaque over the video, so its links keep their menu in Firefox (APP-1355)', async ({ page }) => {
  const slide = await openHarness(page)
  await slide.locator('.top-bar').getByRole('button', { name: 'More options', exact: true }).click()
  await page.getByRole('menu', { name: 'More options', exact: true }).getByRole('menuitem', { name: 'Description', exact: true }).click()
  const dialog = slide.getByRole('dialog', { name: 'Description', exact: true })
  await expect(dialog).toBeVisible()
  const channel = dialog.locator('.desc-channel')
  await expect(channel).toContainText('RTBF iXPé')

  const card = await dialog.evaluate((el) => {
    const node = el.querySelector('.desc-card') ?? el
    const style = getComputedStyle(node)
    const link = el.querySelector('.desc-channel span')!.getBoundingClientRect()
    const stack = document.elementsFromPoint(link.left + link.width / 2, link.top + link.height / 2)
    return {
      background: style.backgroundColor,
      backdrop: style.backdropFilter || 'none',
      opacity: style.opacity,
      overVideo: stack.some(item => item.tagName === 'VIDEO'),
    }
  })
  expect(card).toEqual({ background: 'rgb(33, 33, 33)', backdrop: 'none', opacity: '1', overVideo: true })
})
