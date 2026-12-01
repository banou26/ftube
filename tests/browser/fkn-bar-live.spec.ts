import type { Locator, Page } from '@playwright/test'

import { expect, test } from './test'

// The dev server mounts FKN's real bar (src/engine/platform.ts), on fkn.app's timing: out for 3 to 4.5 s after a load
// (FKN-1607), out again when it has news, then folded to an 8 px band and a handle at the middle of the top edge
// (measured 2026-12-01). What takes a press is what elementFromPoint names, the bar's frame or the page.
const barState = (page: Page) => page.evaluate(() => {
  const frame = document.querySelector('iframe[src^="https://fkn.app/api"]')
  if (!frame) return 'absent'
  if (document.elementFromPoint(1, 20) === frame) return 'out'
  return document.elementFromPoint(document.documentElement.clientWidth / 2, 4) === frame ? 'folded' : 'hidden'
})

// the points of a control that must take a press: its centre, and on a phone its two ends too, where the handle lies.
// A control off the page (the skip link until it has focus) has none.
const pointsTaken = (control: Locator, ends: boolean) => control.evaluate((element, ends) => {
  const box = element.getBoundingClientRect()
  if (box.bottom <= 0) return true
  const y = box.y + box.height / 2
  const xs = ends ? [box.left + 3, box.x + box.width / 2, box.right - 3] : [box.x + box.width / 2]
  return xs.every((x) => {
    const hit = document.elementFromPoint(x, y)
    return !!hit && (hit === element || element.contains(hit))
  })
}, ends)

test.beforeEach(async ({ request }) => {
  const reachable = await request.get('https://fkn.app/api', { timeout: 15_000 }).then(response => response.ok(), () => false)
  test.skip(!reachable, 'fkn.app is unreachable, so FKN\'s live bar cannot be checked')
})

for (const width of [1440, 390]) {
  test(`leaves the header to FTube once FKN's live bar folds, at ${width} px`, async ({ page }) => {
    test.setTimeout(180_000)
    const phone = width <= 620
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    const header = page.locator('#app header[data-site-header]')
    const logo = header.getByRole('link', { name: 'FTube home' })
    const guide = header.getByRole('button', { name: 'Guide' })
    await expect(guide).toBeVisible({ timeout: 60_000 })
    // above 620 px the folded handle covers the centred search box (FKN-1607), so there the two the bar took are held
    const controls = phone ? header.locator('a[href]:visible, button:visible') : logo.or(guide)
    await expect(async () => {
      expect(await barState(page), 'FKN\'s bar is folded').toBe('folded')
      const all = await controls.all()
      expect(all.length).toBeGreaterThanOrEqual(phone ? 4 : 2)
      for (const control of all) {
        const name = await control.getAttribute('aria-label') ?? await control.textContent()
        expect(await pointsTaken(control, phone), `${name} takes a press`).toBe(true)
      }
    }).toPass({ timeout: 120_000, intervals: [500] })
    await logo.click({ trial: true, timeout: 10_000 })
    await guide.click({ trial: true, timeout: 10_000 })
  })
}
