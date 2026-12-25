import { expect, test } from './test'

/* What YouTube's own answers bring the expanded description, which description-summary.spec.ts draws from made-up ones.
   Several songs come as cards, and one alone in the sheet of a row of the details (measured 2026-12-25). */

for (const [name, id, found] of [
  ['songs', 'rYYuswC2PHE', ['section[aria-label="Music"] .song-title']],
  ['one song and the channel card', 'dQw4w9WgXcQ', ['section[aria-label="Music"] .song-title', 'section[aria-label="Channel"] a[href$="/videos"]']],
] as const) {
  test(`finds the ${name} of a real video`, { tag: '@youtube' }, async ({ page }) => {
    test.setTimeout(120_000)
    await page.goto(`/watch?v=${id}`)
    const box = page.locator('main div:has(> .snippet)')
    await box.getByRole('button', { name: 'Show more', exact: true }).click({ timeout: 90_000 })
    for (const part of found) await expect(box.locator(part).first()).toBeVisible()
  })
}
