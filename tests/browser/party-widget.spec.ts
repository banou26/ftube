import type { PartyWidgetHarnessApi } from './fixtures/party-widget-harness'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/party-widget-harness.tsx'
const VALID_INVITE = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.example/room-1'

declare global {
  interface Window {
    __partyWidgetHarness?: PartyWidgetHarnessApi
  }
}

test('makes Watch Together room creation, connecting state, playback control copy, and invite sharing explicit (APP-1050)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const host = page.locator('[data-party-widget-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path!) as typeof import('./fixtures/party-widget-harness')
        window.__partyWidgetHarness = mod.mountPartyWidgetHarness()
      }, [HARNESS])
    }
    await expect(host).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  // 1. Opening Watch Together while idle explains playback rules and does NOT silently create a room.
  const trigger = host.getByRole('button', { name: /Watch together/ })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'Watch together', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('The host controls playback and video switching; guests stay in sync.')
  await expect(dialog.getByRole('button', { name: 'Start a room', exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.__partyWidgetHarness?.createCalls() ?? -1)).toBe(0)

  // 2. Clicking Start a room creates the room explicitly and shows the in-panel connecting state.
  await dialog.getByRole('button', { name: 'Start a room', exact: true }).click()
  expect(await page.evaluate(() => window.__partyWidgetHarness?.createCalls() ?? 0)).toBe(1)
  await expect(dialog).toContainText('Starting room…')
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()

  // 3. Active host room elevates Copy invite as primary action, clarifies host control, and offers End room.
  await page.evaluate((invite) => {
    window.__partyWidgetHarness?.setState({
      status: 'active',
      role: 'host',
      invite,
      roomId: 'room-1',
      self: 'peer-host',
      owner: 'peer-host',
      members: 2,
    })
  }, VALID_INVITE)

  await expect(dialog).toContainText('Hosting room')
  await expect(dialog).toContainText('You control playback and video switching for the room.')
  await expect(dialog.getByRole('textbox', { name: 'Invite link', exact: true })).toHaveValue(new RegExp(`/party#${VALID_INVITE}$`))
  const copyBtn = dialog.getByRole('button', { name: 'Copy invite', exact: true })
  await expect(copyBtn).toBeVisible()
  await copyBtn.click()
  await expect(dialog.getByRole('button', { name: 'Copied invite', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'End room', exact: true })).toBeVisible()

  // 4. Transitioning active -> idle closes the popover automatically; guest active room offers Leave room.
  await page.evaluate(() => {
    window.__partyWidgetHarness?.setState({ status: 'idle' })
  })
  await expect(dialog).toHaveCount(0)

  await page.evaluate((invite) => {
    window.__partyWidgetHarness?.setState({
      status: 'active',
      role: 'guest',
      invite,
      roomId: 'room-1',
      self: 'peer-guest',
      owner: 'peer-host',
      members: 2,
    })
  }, VALID_INVITE)

  await host.getByRole('button', { name: /Following/ }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Host controls playback and video switching. Your player stays in sync.')
  await dialog.getByRole('button', { name: 'Leave room', exact: true }).click()
  expect(await page.evaluate(() => window.__partyWidgetHarness?.leaveCalls() ?? 0)).toBe(1)
  await expect(dialog).toHaveCount(0)
})
