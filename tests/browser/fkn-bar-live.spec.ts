import type { Locator, Page } from '@playwright/test'

import { expect, test } from './test'

// The dev server mounts FKN's real bar (src/engine/platform.ts), on fkn.app's timing: out for 3 to 4.5 s after a load,
// out again when it has news, then folded to an 8 px band and a handle at the middle of the top edge. What takes a
// press is what elementFromPoint names, the bar's frame or the page.
const barState = (page: Page) => page.evaluate(() => {
  const frame = document.querySelector('iframe[src^="https://fkn.app/api"]')
  if (!frame) return 'absent'
  if (document.elementFromPoint(1, 20) === frame) return 'out'
  return document.elementFromPoint(document.documentElement.clientWidth / 2, 4) === frame ? 'folded' : 'hidden'
})

// Every control's clickable rect across left, centre, and right takes a press on the page rather than FKN's frame.
// On `.search-box` / `input`, check points across the visible box too so even the top half clears the folded handle.
const pointsTaken = (control: Locator, checkFullSpan: boolean) => control.evaluate((element, fullSpan) => {
  const box = element.getBoundingClientRect()
  if (box.bottom <= 0 || box.width < 1 || box.height < 1) return true
  const y = box.y + box.height / 2
  const xs = fullSpan
    ? [box.left + 3, box.x + box.width * 0.25, box.x + box.width / 2, box.x + box.width * 0.75, box.right - 3]
    : [box.x + box.width / 2]
  return xs.every((x) => {
    const hit = document.elementFromPoint(x, y)
    return !!hit && (hit === element || element.contains(hit))
  })
}, checkFullSpan)

test.beforeEach(async ({ request }) => {
  const reachable = await request.get('https://fkn.app/api', { timeout: 15_000 }).then(response => response.ok(), () => false)
  test.skip(!reachable, 'fkn.app is unreachable, so FKN\'s live bar cannot be checked')
})

for (const width of [1440, 900, 390]) {
  test(`sets --fkn-cover-height and leaves every header control to FTube once FKN's live bar folds, at ${width} px`, async ({ page }) => {
    test.setTimeout(180_000)
    const phone = width <= 620
    const expectedCover = phone ? '24px' : '16px'
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    const header = page.locator('#app header[data-site-header]')
    const logo = header.getByRole('link', { name: 'FTube home' })
    const guide = header.getByRole('button', { name: 'Guide' })
    await expect(guide).toBeVisible({ timeout: 60_000 })

    // Verify `--fkn-cover-height` matches the folded Auto-hide handle height and every visible control (including desktop Search) is clear.
    const controls = header.locator('a[href]:visible, button:visible, input:visible, .search-box:visible')
    await expect(async () => {
      expect(await barState(page), 'FKN\'s bar is folded').toBe('folded')
      const cover = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fkn-cover-height').trim())
      expect(cover, `--fkn-cover-height at ${width}`).toBe(expectedCover)
      const all = await controls.all()
      expect(all.length).toBeGreaterThanOrEqual(phone ? 4 : 5)
      for (const control of all) {
        const name = await control.getAttribute('aria-label') ?? await control.textContent() ?? 'search-box'
        expect(await pointsTaken(control, true), `${name} takes a press`).toBe(true)
      }
    }).toPass({ timeout: 120_000, intervals: [500] })

    await logo.click({ trial: true, timeout: 10_000 })
    await guide.click({ trial: true, timeout: 10_000 })

    if (phone) {
      await header.getByRole('button', { name: 'Search' }).click()
      const searchInput = header.getByRole('combobox', { name: 'Search' })
      await expect(searchInput).toBeVisible()
      for (const control of await header.locator('button:visible, input:visible, .search-box:visible').all()) {
        const name = await control.getAttribute('aria-label') ?? 'search-box'
        expect(await pointsTaken(control, true), `open phone search ${name} clears live cover`).toBe(true)
      }
    }
  })
}
