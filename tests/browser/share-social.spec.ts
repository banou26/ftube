import type { Page } from '@playwright/test'

import { installMockSocial, readSocialCalls, setMockShare } from './mock-social'
import { expect, hideFknNotice, test } from './test'

const LINK = 'https://ftube.fkn.app/watch?v=dockvid0001'
// Social, then youtube.com's targets in its order, measured signed out at 1280 and 412 px on 2026-11-10
const TARGETS = ['Social', 'Embed', 'Messages', 'WhatsApp', 'Facebook', 'X', 'Email', 'Reddit', 'Pinterest', 'LinkedIn']

const openShare = async (page: Page) => {
  await installMockSocial(page)
  await hideFknNotice(page)
  for (const url of ['https://*.sdbx.app/**', 'https://www.youtube.com/**', '**/__yt_engine__/**']) {
    await page.route(url, route => route.abort())
  }
  await page.goto('/privacy')
  await page.evaluate(async (path) => {
    const { mountShareClipHarness } = await import(path) as typeof import('./fixtures/share-clips-harness')
    await mountShareClipHarness({
      videoId: 'dockvid0001', title: 'Big Buck Bunny', videoUrl: '/tests/browser/fixtures/crop-landscape.mp4', width: 640, height: 360,
      initialTime: 2.4,
    })
  }, '/tests/browser/fixtures/share-clips-harness.tsx')
  const dialog = page.getByRole('dialog', { name: 'Share' })
  await expect(dialog).toBeVisible({ timeout: 30_000 })
  return dialog
}

const shares = async (page: Page) => (await readSocialCalls(page)).filter(call => call.method === 'share')

test('Social comes first in the Share window, and gets the link and title during the press', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const dialog = await openShare(page)
  await expect(dialog.locator('.target')).toHaveText(TARGETS)
  const social = dialog.getByRole('button', { name: 'Social', exact: true })

  // closed without sending, which says nothing
  await setMockShare(page, { ok: true, sent: false })
  await social.click()
  await expect.poll(() => shares(page)).toEqual([{ method: 'share', active: true, payload: { url: LINK, title: 'Big Buck Bunny' } }])
  await expect(page.getByText('Sent on Social')).toHaveCount(0)

  await setMockShare(page, { ok: false, reason: 'blocked' })
  await social.click()
  await expect(page.getByText('Allow pop-ups to share on Social')).toBeVisible()

  // the link as the window shows it, here with its start
  await setMockShare(page, { ok: true, sent: true })
  await dialog.getByRole('checkbox', { name: /^Start at / }).check()
  await social.click()
  await expect(page.getByText('Sent on Social')).toBeVisible()
  expect((await shares(page)).at(-1)!.payload).toEqual({ url: `${LINK}&t=2`, title: 'Big Buck Bunny' })
  await expect(dialog).toBeVisible()
})

test('each target of the Share window opens its share address with the link, its start and the title', async ({ page }) => {
  // a stub answers each share page, so no test visits it
  await page.context().route(/^https:\/\/(wa\.me|twitter\.com)\//, route => route.fulfill({ contentType: 'text/html', body: '' }))
  const dialog = await openShare(page)
  const marks = await dialog.locator('.target svg').evaluateAll(svgs => svgs.map((svg) => {
    const { x, width, height } = svg.getBoundingClientRect()
    return { x, width, height }
  }))
  expect(marks.map(({ width, height }) => [width, height])).toEqual(TARGETS.map(() => [60, 60]))
  expect(marks[1]!.x - marks[0]!.x).toBe(78)

  // the row scrolls by its arrows to the last target and back
  const linkedIn = dialog.getByRole('link', { name: 'LinkedIn', exact: true })
  await expect(linkedIn).not.toBeInViewport({ ratio: 1 })
  await dialog.getByRole('button', { name: 'More share targets', exact: true }).click()
  await expect(linkedIn).toBeInViewport({ ratio: 1 })
  await expect(dialog.getByRole('button', { name: 'More share targets', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Previous share targets', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Social', exact: true })).toBeInViewport({ ratio: 1 })

  const link = dialog.getByRole('textbox', { name: 'Share link' })
  await expect(link).toHaveValue(LINK)
  const opened = page.waitForEvent('popup')
  await dialog.getByRole('link', { name: 'WhatsApp', exact: true }).click()
  const whatsApp = await opened
  await expect(whatsApp).toHaveURL(`https://wa.me/?text=${encodeURIComponent(LINK)}`)
  await whatsApp.close()

  // X carries the title too, and a target carries the start once Start at is checked
  await dialog.getByRole('checkbox', { name: /^Start at / }).check()
  await expect(link).toHaveValue(`${LINK}&t=2`)
  const openedX = page.waitForEvent('popup')
  await dialog.getByRole('link', { name: 'X', exact: true }).click()
  const x = await openedX
  await expect(x).toHaveURL(`https://twitter.com/intent/tweet?url=${encodeURIComponent(`${LINK}&t=2`)}&text=Big%20Buck%20Bunny`)
  await x.close()

  await dialog.getByRole('button', { name: 'Embed', exact: true }).click()
  const embed = page.getByRole('dialog', { name: 'Embed Video' })
  // Public shares use ftube.fkn.app. The iframe belongs to the app serving this page.
  const markup = await embed.getByRole('textbox', { name: 'Embed code' }).inputValue()
  expect(markup.match(/src="([^"]+)"/)?.[1]).toBe(`${new URL(page.url()).origin}/embed/dockvid0001?start=2`)
  await expect(dialog).toHaveCount(0)
})

test.describe('on a touch phone', () => {
  test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true })

  test('the Share window offers Social, and the phone\'s own share sheet under More', async ({ page }) => {
    await page.addInitScript(() => {
      const shared: ShareData[] = []
      Object.assign(window, { shared })
      Object.defineProperty(Navigator.prototype, 'share', {
        configurable: true,
        value: (data: ShareData) => {
          shared.push(data)
          const error = (window as unknown as { shareError?: string }).shareError
          return error === undefined ? Promise.resolve() : Promise.reject(new DOMException(error, error))
        },
      })
    })
    const shared = () => page.evaluate(() => (window as unknown as { shared: ShareData[] }).shared)
    const shareError = (name: string | undefined) => page.evaluate(error => Object.assign(window, { shareError: error }), name)
    const dialog = await openShare(page)
    await expect(dialog).toBeInViewport({ ratio: 1 })
    await expect(dialog.locator('.target').first()).toHaveText('Social')
    expect(await shared()).toEqual([])

    await dialog.getByRole('button', { name: 'Social', exact: true }).tap()
    await expect.poll(async () => (await shares(page)).map(call => call.active)).toEqual([true])

    // a sheet the person cancels, or the browser refuses, leaves the window
    const more = dialog.getByRole('button', { name: 'More', exact: true })
    await shareError('AbortError')
    await more.tap()
    await expect.poll(shared).toEqual([{ url: LINK }])
    await expect(page.getByText('Could not open the share sheet')).toHaveCount(0)
    await shareError('NotAllowedError')
    await more.tap()
    await expect(page.getByText('Could not open the share sheet')).toBeVisible()
    await expect(dialog).toBeVisible()

    // Back closes the window and stays on the page, as it closed the phone's sheet
    await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(/\/privacy$/)
    await page.evaluate(() => window.__shareClipHarness!.reopenDialog())
    await expect(dialog).toBeVisible()
    await shareError(undefined)
    await more.tap()
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => page.evaluate(() => (history.state as { layers?: number } | null)?.layers)).toBeUndefined()
  })
})
