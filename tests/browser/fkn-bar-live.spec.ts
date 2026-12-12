import type { Locator, Page } from '@playwright/test'

import { expect, test } from './test'

// The dev server mounts FKN's real bar (src/engine/platform.ts), on fkn.app's timing: out for 3 to 4.5 s after a load,
// out again when it has news, then folded to an 8 px band and a handle at the middle of the top edge. What takes a
// press is what elementFromPoint names, the bar's frame or the page.
const barState = (page: Page) => page.evaluate(() => {
  // the broker frame exactly: fkn.app serves its other embedded pages as /api?page=<name>
  const frame = document.querySelector('iframe[src="https://fkn.app/api"], iframe[src="https://fkn.app/api?coi=1"]')
  if (!frame) return 'absent'
  if (document.elementFromPoint(1, 20) === frame) return 'out'
  return document.elementFromPoint(document.documentElement.clientWidth / 2, 4) === frame ? 'folded' : 'hidden'
})

// Every control's clickable rect across its centre (and ends on phone) takes a press on the page rather than FKN's frame.
const pointsTaken = (control: Locator, checkEnds: boolean) => control.evaluate((element, ends) => {
  const box = element.getBoundingClientRect()
  if (box.bottom <= 0 || box.width < 1 || box.height < 1) return true
  const y = box.y + box.height / 2
  const xs = ends ? [box.left + 3, box.x + box.width / 2, box.right - 3] : [box.x + box.width / 2]
  return xs.every((x) => {
    const hit = document.elementFromPoint(x, y)
    return !!hit && (hit === element || element.contains(hit))
  })
}, checkEnds)

test.beforeEach(async ({ request }) => {
  const reachable = await request.get('https://fkn.app/api', { timeout: 15_000 }).then(response => response.ok(), () => false)
  test.skip(!reachable, 'fkn.app is unreachable, so FKN\'s live bar cannot be checked')
})

for (const width of [1440, 900, 390]) {
  test(`keeps header 56px and leaves non-search controls to FTube once FKN's live bar folds, at ${width} px`, async ({ page }) => {
    test.setTimeout(180_000)
    const phone = width <= 620
    const expectedCover = phone ? '24px' : '16px'
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    const header = page.locator('#app header[data-site-header]')
    const logo = header.getByRole('link', { name: 'FTube home' })
    const guide = header.getByRole('button', { name: 'Guide' })
    await expect(guide).toBeVisible({ timeout: 60_000 })

    // Verify FKN sets `--fkn-cover-height` without FTube growing its header past 56px, and non-search controls clear the handle.
    const controls = phone ? header.locator('a[href]:visible, button:visible') : logo.or(guide)
    await expect(async () => {
      expect(await barState(page), 'FKN\'s bar is folded').toBe('folded')
      const cover = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fkn-cover-height').trim())
      expect(cover, `--fkn-cover-height at ${width}`).toBe(expectedCover)
      expect(await header.evaluate(el => Math.round(el.getBoundingClientRect().height)), `header height at ${width}`).toBe(56)
      const all = await controls.all()
      expect(all.length).toBeGreaterThanOrEqual(phone ? 4 : 2)
      for (const control of all) {
        const name = await control.getAttribute('aria-label') ?? await control.textContent() ?? 'control'
        expect(await pointsTaken(control, phone), `${name} takes a press`).toBe(true)
      }
    }).toPass({ timeout: 120_000, intervals: [500] })

    await logo.click({ trial: true, timeout: 10_000 })
    await guide.click({ trial: true, timeout: 10_000 })
  })
}
