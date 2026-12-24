import { expect, test } from './test'

/* What YouTube's own answers bring the expanded description, which description-summary.spec.ts draws from made-up ones.
   It sends GitHub's machines no songs for dQw4w9WgXcQ, and those of rYYuswC2PHE (measured 2026-12-25). */

for (const [name, id, found] of [
  ['songs', 'rYYuswC2PHE', 'section[aria-label="Music"] .song-title'],
  ['channel card', 'dQw4w9WgXcQ', 'section[aria-label="Channel"] a[href$="/videos"]'],
] as const) {
  test(`finds the ${name} of a real video`, { tag: '@youtube' }, async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto(`/watch?v=${id}`)
    const box = page.locator('main div:has(> .snippet)')
    await box.getByRole('button', { name: 'Show more', exact: true }).click({ timeout: 90_000 })
    await expect(box.locator(found).first()).toBeVisible()
  })
}
