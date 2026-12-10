import type { Page } from '@playwright/test'

import { expect, test } from './test'

const HARNESS_URL = '/tests/browser/fixtures/share-clips-harness.tsx'

const installClipboardSpy = async (page: Page) => {
  await page.addInitScript(() => {
    const copied: string[] = []
    Object.assign(window, { __copiedShareUrls: copied })
    Object.defineProperty(Navigator.prototype, 'clipboard', {
      configurable: true,
      get: () => ({
        writeText: async (text: string) => {
          copied.push(text)
        },
      }),
    })
  })
}

const openHarness = async (page: Page, initialTime: number) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ([path, time]) => {
    const mod = await import(path) as typeof import('./fixtures/share-clips-harness')
    await mod.mountShareClipHarness({
      videoId: 'dockvid0001',
      title: 'Direct Share Video',
      list: 'PLshare1',
      videoUrl: '/tests/browser/fixtures/crop-landscape.mp4',
      width: 640,
      height: 360,
      initialTime: time,
    })
  }, [HARNESS_URL, initialTime] as const)
  const dialog = page.getByRole('dialog', { name: 'Share' })
  await expect(dialog).toBeVisible({ timeout: 30_000 })
  return dialog
}

test('puts Copy link and Copy at current time above share targets, plus Open on YouTube (APP-1055)', async ({ page }) => {
  await installClipboardSpy(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  const dialog = await openHarness(page, 2.4)

  const copyLinkBtn = dialog.getByRole('button', { name: 'Copy link', exact: true })
  const copyTimedBtn = dialog.getByRole('button', { name: 'Copy at current time', exact: true })
  const youtubeLink = dialog.getByRole('link', { name: 'Open on YouTube', exact: true })
  const copyYoutubeBtn = dialog.getByRole('button', { name: 'Copy YouTube link', exact: true })
  const embedTarget = dialog.getByRole('button', { name: 'Embed', exact: true })
  const whatsAppTarget = dialog.getByRole('link', { name: 'WhatsApp', exact: true })

  await expect(copyLinkBtn).toBeVisible()
  await expect(copyTimedBtn).toBeVisible()
  await expect(youtubeLink).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dockvid0001&list=PLshare1')
  await expect(copyYoutubeBtn).toBeVisible()
  await expect(embedTarget).toBeVisible()
  await expect(whatsAppTarget).toBeVisible()

  // Direct and timestamped link actions appear vertically above the sharing destinations rail
  const [linkBox, timedBox, embedBox] = [
    (await copyLinkBtn.boundingBox())!,
    (await copyTimedBtn.boundingBox())!,
    (await embedTarget.boundingBox())!,
  ]
  expect(linkBox.y).toBeLessThan(embedBox.y)
  expect(timedBox.y).toBeLessThan(embedBox.y)

  await copyLinkBtn.click()
  await copyTimedBtn.click()
  await copyYoutubeBtn.click()

  const copied = await page.evaluate(() => (window as unknown as { __copiedShareUrls: string[] }).__copiedShareUrls)
  expect(copied).toEqual([
    'https://youtube.fkn.app/watch?v=dockvid0001&list=PLshare1',
    'https://youtube.fkn.app/watch?v=dockvid0001&list=PLshare1&t=2',
    'https://www.youtube.com/watch?v=dockvid0001&list=PLshare1',
  ])

  // Opening the copied link paths resolves cleanly to Watch with or without t=
  const timedTarget = new URL(copied[1]!)
  const baseTarget = new URL(copied[0]!)
  await page.goto(`${timedTarget.pathname}${timedTarget.search}`)
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001&list=PLshare1&t=2$/)
  await page.goto(`${baseTarget.pathname}${baseTarget.search}`)
  await expect(page).toHaveURL(/\/watch\?v=dockvid0001&list=PLshare1$/)
})

test('uses a consistent Copy link label even when playback starts at 0 seconds (APP-1055)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installClipboardSpy(page)
  const dialog = await openHarness(page, 0)

  await expect(dialog.getByRole('button', { name: 'Copy at current time', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Copy link', exact: true }).click()

  const copied = await page.evaluate(() => (window as unknown as { __copiedShareUrls: string[] }).__copiedShareUrls)
  expect(copied).toEqual(['https://youtube.fkn.app/watch?v=dockvid0001&list=PLshare1'])
})
