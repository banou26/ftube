import type { Page } from '@playwright/test'

import { startBuildServer } from './built-server'
import { expect, test } from './test'

/* Startup budgets: every other suite's timeouts are sized so a run never flakes, so a change
   that made startup twice as slow would pass all of them. These ceilings are the only ones that fail. */

type Milestone = 'engine-ready' | 'player-attached' | 'first-frame'

/* Set from 18 starts on GitHub's machines on 2026-12-25, against the live source and with two other tests beside each:
   engine-ready 1.9 to 3.3 s, player-attached 7.9 to 8.7 s, first-frame 8.5 to 9.5 s. The ceilings are deliberately a few
   MULTIPLES above those, not a few percent, so a slow afternoon does not get the budget deleted. */
const BUDGET_MS: Record<Milestone, number> = {
  'engine-ready': 8_000,
  'player-attached': 22_000,
  'first-frame': 25_000,
}

const timingOf = (page: Page, milestone: Milestone) =>
  page.evaluate(
    (name) => performance.getEntriesByName(`yt:${name}`, 'mark')[0]?.startTime,
    milestone,
  )

const reportedBudget = async (page: Page, milestone: Milestone) => {
  const at = await timingOf(page, milestone)
  expect(at, `${milestone} was never marked`).toBeDefined()
  test.info().annotations.push({ type: milestone, description: `${Math.round(at ?? 0)}ms` })
  expect(at, `${milestone} took ${Math.round(at ?? 0)}ms, over its ${BUDGET_MS[milestone]}ms budget`)
    .toBeLessThan(BUDGET_MS[milestone])
}

// the built app (`npm run build` first): the dev server is still putting the files together while its first page waits for them
test('reaches an engine, a player and a first frame inside their budgets', async ({ page }) => {
  test.setTimeout(180_000)
  const { origin, close } = await startBuildServer()
  try {
    await page.goto(`${origin}/watch?v=dQw4w9WgXcQ`)
    await page.waitForFunction(
      () => performance.getEntriesByName('yt:first-frame', 'mark').length > 0,
      null,
      { timeout: 120_000 },
    )

    await reportedBudget(page, 'engine-ready')
    await reportedBudget(page, 'player-attached')
    await reportedBudget(page, 'first-frame')

    const [engine, attached, frame] = await Promise.all([
      timingOf(page, 'engine-ready'),
      timingOf(page, 'player-attached'),
      timingOf(page, 'first-frame'),
    ])
    expect(engine).toBeLessThanOrEqual(attached ?? 0)
    expect(attached).toBeLessThanOrEqual(frame ?? 0)
  } finally {
    await close()
  }
})
