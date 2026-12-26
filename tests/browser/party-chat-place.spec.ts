import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPartyRooms } from './mock-party-rooms'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

/* The chat of a party, open or not, lies on nothing one presses in the player (APP-2466). T goes from the default view to theater mode, then to
   the one that fills the window. */
for (const [name, width, height, presses, live] of [
  ['beside the suggestions on a small laptop', 1366, 650, 0],
  ['beside the suggestions on a large screen', 1920, 950, 0],
  ['in a window of one column', 900, 800, 0],
  ['on a tablet held upright', 800, 1280, 0],
  ['in theater mode', 1366, 650, 1],
  ['in theater mode of a high window', 1200, 1000, 1],
  ['in theater mode of a low window', 1092, 546, 1],
  ['in theater mode with a live stream\'s chat beside it', 1512, 860, 1, true],
  ['in theater mode that fills the window', 1366, 650, 2],
] as const) {
  test(`the chat of a party leaves the player's bar free ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await hideFknNotice(page)
    await installMockPartyRooms(page)
    await installMockPlayback(page, { isLive: live })
    if (live) await installLiveChat(page)
    await page.goto('/watch?v=dockvid0001')
    await expect(page.locator('[data-player-root] .bar')).toBeAttached({ timeout: 60_000 })
    for (let press = 0; press < presses; press += 1) await page.keyboard.press('t')
    await expect(page.locator('[data-watch-player-stage]')).toHaveAttribute('data-watch-player-stage', presses === 2 ? 'full' : presses || width < 1000 ? 'wide' : 'beside')

    await page.getByRole('button', { name: /^Watch together/ }).click()
    await page.getByRole('button', { name: 'Start a room', exact: true }).click()
    const chat = page.locator('[data-party-chat-root]')
    await expect(chat).toBeAttached({ timeout: 30_000 })
    await page.keyboard.press('Escape')
    // what a press there would meet
    const covered = () => page.evaluate(() => [...document.querySelectorAll('[data-player-root] :is(.bar button, .scrubber)')].flatMap((one) => {
      const { left, right, top, bottom, width } = one.getBoundingClientRect()
      return width && [left + 2, (left + right) / 2, right - 2].some(x => document.elementFromPoint(x, (top + bottom) / 2)?.closest('[data-party-chat-root]'))
        ? [one.getAttribute('aria-label')] : []
    }))
    expect(await covered(), 'by the button of the closed chat').toEqual([])
    await chat.locator('.toggle').click()
    const panel = page.getByRole('region', { name: 'Party chat' })
    await expect(panel).toBeInViewport({ ratio: 1 })
    expect(await covered(), 'by the open chat').toEqual([])
    expect((await panel.boundingBox())!.height).toBeGreaterThan(Math.min(height * 0.36, 360))
    if (height > width) expect(await below(page), 'under the picture').toBe(true)
  })
}

const installLiveChat = (page: Page) => installEngineHook(page, () => ({
  call: async ({ method, args, next }) => {
    if (method === 'watch') return { ...await next(...args) as object, isLive: true }
    if (method !== 'liveChat') return next(...args)
    return args[1] ? new Promise(() => {}) : { items: [], cursor: 'next', view: 'TOP' }
  },
}))

/** Whether all of the open chat stands under the picture. */
const below = async (page: Page) => {
  const [panel, picture] = await Promise.all([page.getByRole('region', { name: 'Party chat' }), page.locator('[data-watch-player-stage]')].map(async part => (await part.boundingBox())!))
  return panel!.y > picture!.y + picture!.height
}
