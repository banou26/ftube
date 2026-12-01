import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/menu-data-harness.tsx'

test('formats notifications menu panel width, constrained avatars and thumbnails, and stacked timestamp rows cleanly on desktop and mobile', async ({ page }) => {
  await page.route('**/menu-data-harness/**', route => route.fulfill({ body: '' }))

  for (const viewport of [{ width: 1280, height: 900 }, { width: 412, height: 915 }]) {
    await page.setViewportSize(viewport)
    await page.goto('/privacy')
    const host = page.locator('[data-menu-data-harness="notifications"]')
    await expect(async () => {
      if (await host.count() === 0) {
        await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/menu-data-harness')).mountMenuData('notifications'), HARNESS)
      }
      await expect(host).toBeAttached({ timeout: 5_000 })
    }).toPass({ timeout: 120_000 })

    await host.getByRole('button', { name: 'Notifications' }).click()
    const menu = page.getByRole('menu', { name: 'Notifications' })
    const longItem = menu.getByRole('menuitem', { name: /Comment la France reorganise/ })
    await expect(longItem).toBeVisible()

    // Ensure SVG avatar/thumbnail images decoded at their large intrinsic size so constrained CSS sizing is exercised.
    await expect.poll(() => longItem.evaluate((el) => {
      const imgs = [...el.querySelectorAll('img')]
      return imgs.length === 2 && imgs.every(img => img.complete && img.naturalWidth >= 256)
    })).toBe(true)

    const metrics = await menu.evaluate((panel) => {
      const panelRect = panel.getBoundingClientRect()
      const row = [...panel.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el =>
        (el.getAttribute('aria-label') ?? '').includes('Comment la France reorganise'),
      )!
      const avatar = row.querySelector<HTMLElement>('.row-avatar')!
      const thumb = row.querySelector<HTMLElement>('.row-thumb')!
      const msg = row.querySelector<HTMLElement>('.row-message')!
      const time = row.querySelector<HTMLElement>('.row-time')!
      const avatarRect = avatar.getBoundingClientRect()
      const thumbRect = thumb.getBoundingClientRect()
      const msgRect = msg.getBoundingClientRect()
      const timeRect = time.getBoundingClientRect()
      const msgStyle = getComputedStyle(msg)
      return {
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        panelWidth: panelRect.width,
        panelRight: panelRect.right,
        panelLeft: panelRect.left,
        viewportWidth: document.documentElement.clientWidth,
        avatarWidth: avatarRect.width,
        avatarHeight: avatarRect.height,
        avatarRadius: getComputedStyle(avatar).borderRadius,
        thumbWidth: thumbRect.width,
        thumbHeight: thumbRect.height,
        msgY: msgRect.y,
        msgPaddingTop: Number.parseFloat(msgStyle.paddingTop),
        msgPaddingBottom: Number.parseFloat(msgStyle.paddingBottom),
        timeY: timeRect.y,
        timeDisplay: getComputedStyle(time).display,
      }
    })

    expect(metrics.overflow).toBe(false)
    expect(metrics.panelLeft).toBeGreaterThanOrEqual(0)
    expect(metrics.panelRight).toBeLessThanOrEqual(metrics.viewportWidth)
    expect(metrics.panelWidth).toBeLessThanOrEqual(484)
    expect(metrics.panelWidth).toBeGreaterThanOrEqual(Math.min(480, metrics.viewportWidth - 24) - 1)
    expect(metrics.avatarWidth).toBeGreaterThanOrEqual(36)
    expect(metrics.avatarWidth).toBeLessThanOrEqual(44)
    expect(metrics.avatarHeight).toBeLessThanOrEqual(44)
    expect(metrics.thumbWidth).toBeGreaterThanOrEqual(80)
    expect(metrics.thumbWidth).toBeLessThanOrEqual(92)
    expect(metrics.thumbWidth / metrics.thumbHeight).toBeCloseTo(16 / 9, 1)
    expect(metrics.msgPaddingTop).toBe(0)
    expect(metrics.msgPaddingBottom).toBe(0)
    expect(metrics.timeDisplay).toBe('block')
    expect(metrics.timeY).toBeGreaterThanOrEqual(metrics.msgY + 12)
  }
})

test('keyboard opening focuses the first notification (including after async load), keeps bulk dismiss reachable, handles empty menus, and handles errors', async ({ page }) => {
  // 1. Populated menu opened by keyboard focuses the first notification, not Dismiss shown/all; Enter opens it instead of dismissing all.
  await page.goto('/privacy')
  const host = page.locator('[data-notifications-dismiss-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/menu-data-harness')).mountNotificationsDismissHarness('ok'), HARNESS)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const bell = host.getByRole('button', { name: 'Notifications' })
  await expect(bell.locator('.badge')).toHaveText('2')
  await bell.focus()
  await page.keyboard.press('Enter')

  const menu = page.getByRole('menu', { name: 'Notifications' })
  const firstNotif = menu.getByRole('menuitem', { name: 'Alpha channel uploaded a video' })
  await expect(firstNotif).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Beta channel started streaming' })).toBeVisible()
  await expect(firstNotif).toBeFocused()

  // ArrowUp wraps/steps backward to the header bulk dismiss button ('Dismiss shown' when a cursor exists).
  const dismissMenuItem = menu.getByRole('menuitem', { name: 'Dismiss shown', exact: true })
  await expect(dismissMenuItem).toBeVisible()
  await page.keyboard.press('ArrowUp')
  await expect(dismissMenuItem).toBeFocused()

  // ArrowDown moves back to the first notification; Enter activates the notification instead of dismissing all.
  await page.keyboard.press('ArrowDown')
  await expect(firstNotif).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(page).toHaveURL(/\/watch\?v=dQw4w9WgXcQ/)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __readCalls?: string[] }).__readCalls ?? [])).toEqual(['notif-a'])
  const dismissCallsAfterEnter = await page.evaluate(() => (window as unknown as { __dismissCalls?: string[][] }).__dismissCalls ?? [])
  expect(dismissCallsAfterEnter).toEqual([])

  // 2. Async load: opening by keyboard shows Loading..., then moves focus onto the first notification when items resolve.
  await page.reload()
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/menu-data-harness')).mountNotificationsDismissHarness('async'), HARNESS)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await bell.focus()
  await page.keyboard.press('Enter')
  const asyncMenu = page.getByRole('menu', { name: 'Notifications' })
  await expect(asyncMenu.getByRole('menuitem', { name: 'Loading…' })).toBeVisible()
  await page.evaluate(() => (window as unknown as { __resolveNotifs?: () => void }).__resolveNotifs?.())

  const asyncFirst = asyncMenu.getByRole('menuitem', { name: 'Alpha channel uploaded a video' })
  await expect(asyncFirst).toBeVisible()
  await expect(asyncFirst).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(asyncMenu).toHaveCount(0)
  await expect(bell).toBeFocused()

  // 3. Empty menu stays usable and Escape returns focus to the bell.
  await page.reload()
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/menu-data-harness')).mountNotificationsDismissHarness('empty'), HARNESS)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await bell.focus()
  await page.keyboard.press('Enter')
  const emptyMenu = page.getByRole('menu', { name: 'Notifications' })
  await expect(emptyMenu.getByRole('menuitem', { name: 'No notifications' })).toBeVisible()
  await expect(emptyMenu.getByRole('menuitem', { name: 'No notifications' })).toBeFocused()
  await expect(emptyMenu.getByRole('menuitem', { name: 'Manage channel notifications', exact: true })).toHaveAttribute('href', '/feed/channels')
  await page.keyboard.press('Escape')
  await expect(emptyMenu).toHaveCount(0)
  await expect(bell).toBeFocused()

  // Following Manage channel notifications from the empty bell menu opens /feed/channels.
  await page.keyboard.press('Enter')
  const manageMenu = page.getByRole('menu', { name: 'Notifications' })
  await manageMenu.getByRole('menuitem', { name: 'Manage channel notifications', exact: true }).click()
  await expect(page).toHaveURL(/\/feed\/channels$/)

  // 4. Server failure shows the error toast and keeps notifications intact.
  await page.reload()
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/menu-data-harness')).mountNotificationsDismissHarness('error'), HARNESS)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await bell.click()
  const errMenu = page.getByRole('menu', { name: 'Notifications' })
  await expect(errMenu.getByRole('menuitem', { name: 'Alpha channel uploaded a video' })).toBeVisible()
  await errMenu.getByRole('menuitem', { name: 'Dismiss shown', exact: true }).click()
  await expect(page.getByText('Something went wrong.', { exact: true })).toBeVisible()
  await expect(errMenu.getByRole('menuitem', { name: 'Alpha channel uploaded a video' })).toBeVisible()
  await expect(errMenu.getByRole('menuitem', { name: 'Beta channel started streaming' })).toBeVisible()
})

test('Dismiss shown vs Dismiss all matches loaded scope across multi-page backfill, pagination, reload, and sticky cursor', async ({ page }) => {
  // 1. Partial-page dismiss ('Dismiss shown') dismisses page 1 only, backfills older pages on refresh, updates badge, then 'Dismiss all' clears the rest.
  await page.goto('/privacy')
  const host = page.locator('[data-notifications-dismiss-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/menu-data-harness')).mountNotificationsDismissHarness('multi-page'), HARNESS)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const bell = host.getByRole('button', { name: 'Notifications' })
  await expect(bell.locator('.badge')).toHaveText('3')
  await bell.click()

  const menu = page.getByRole('menu', { name: 'Notifications' })
  const dismissShown = menu.getByRole('menuitem', { name: 'Dismiss shown', exact: true })
  await expect(dismissShown).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Show more', exact: true })).toBeVisible()
  await dismissShown.click()

  // Older page (notif-c) moves onto page 1 with no remaining cursor, so the label updates to 'Dismiss all' and focus lands on notif-c.
  const olderItem = menu.getByRole('menuitem', { name: 'Gamma older upload' })
  await expect(olderItem).toBeVisible()
  await expect(olderItem).toBeFocused()
  await expect(bell.locator('.badge')).toHaveText('1')
  const dismissAll = menu.getByRole('menuitem', { name: 'Dismiss all', exact: true })
  await expect(dismissAll).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'Show more', exact: true })).toHaveCount(0)

  const callsFirst = await page.evaluate(() => (window as unknown as { __dismissCalls?: string[][] }).__dismissCalls ?? [])
  expect(callsFirst).toEqual([['notif-a', 'notif-b']])

  await dismissAll.click()
  await expect(menu.getByRole('menuitem', { name: 'No notifications' })).toBeVisible()
  await expect(bell.locator('.badge')).toHaveCount(0)

  // 2. Loading page 2 via Show more switches label to Dismiss all, submits all 3 ids, and does not refetch stale page-2 cursor.
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/menu-data-harness')).mountNotificationsDismissHarness('multi-page'), HARNESS)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await bell.click()
  const fullMenu = page.getByRole('menu', { name: 'Notifications' })
  await expect(fullMenu.getByRole('menuitem', { name: 'Dismiss shown', exact: true })).toBeVisible()
  await fullMenu.getByRole('menuitem', { name: 'Show more', exact: true }).click()
  await expect(fullMenu.getByRole('menuitem', { name: 'Gamma older upload' })).toBeVisible()
  await expect(fullMenu.getByRole('menuitem', { name: 'Dismiss all', exact: true })).toBeVisible()
  await page.evaluate(() => {
    const g = window as unknown as { __notifPageCalls?: (string | undefined)[] }
    if (g.__notifPageCalls) g.__notifPageCalls.length = 0
  })
  await fullMenu.getByRole('menuitem', { name: 'Dismiss all', exact: true }).click()
  await expect(fullMenu.getByRole('menuitem', { name: 'No notifications' })).toBeVisible()
  await expect(bell.locator('.badge')).toHaveCount(0)

  const pageCallsAfterFullDismiss = await page.evaluate(() => (window as unknown as { __notifPageCalls?: (string | undefined)[] }).__notifPageCalls ?? [])
  expect(pageCallsAfterFullDismiss).not.toContain('page-2')

  // 3. Reloading keeps page-1 dismissed ids hidden via localStorage even if the source returns them again, while sticky cursor keeps older pages accessible via Show more.
  await page.evaluate(() => localStorage.setItem('yt-client:dismissed-notifications', JSON.stringify(['notif-a', 'notif-b'])))
  await page.reload()
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async (path) => (await import(path) as typeof import('./fixtures/menu-data-harness')).mountNotificationsDismissHarness('sticky-cursor'), HARNESS)
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  await bell.click()
  const reloadedMenu = page.getByRole('menu', { name: 'Notifications' })
  await expect(reloadedMenu.getByRole('menuitem', { name: 'No notifications' })).toBeVisible()
  const showMore = reloadedMenu.getByRole('menuitem', { name: 'Show more', exact: true })
  await expect(showMore).toBeVisible()
  await showMore.click()
  await expect(reloadedMenu.getByRole('menuitem', { name: 'Gamma older upload' })).toBeVisible()
})
