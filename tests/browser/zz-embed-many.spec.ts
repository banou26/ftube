import { plainTest as test } from './test'

const base = process.env.LIVE!.replace(/\/$/, '')
const ids = (process.env.VIDEOS ?? '').split(' ').filter(Boolean)
const PARTS = 4

for (let part = 0; part < PARTS; part += 1) {
  test(`ordinary videos ${part}`, async ({ page }) => {
    test.setTimeout(900_000)
    await page.setViewportSize({ width: 660, height: 380 })
    for (const id of ids.filter((_, index) => index % PARTS === part)) {
      await page.goto('about:blank')
      await page.goto(`${base}/embed/${id}`)
      await page.locator('[data-embed-play], [data-refusal]').first().waitFor({ timeout: 40_000 }).catch(() => {})
      await page.waitForTimeout(6_000)
      const state = await page.evaluate(() => ({
        play: Boolean(document.querySelector('[data-embed-play]')), brand: Boolean(document.querySelector('[data-control-id="embed-brand"]')),
        says: document.querySelector<HTMLElement>('[data-refusal]')?.innerText.replace(/\s*\n\s*/g, ' | '), title: document.querySelector<HTMLElement>('.embed-title-link')?.innerText.slice(0, 40),
      }))
      console.log('MANY', id, JSON.stringify(state))
    }
  })
}
