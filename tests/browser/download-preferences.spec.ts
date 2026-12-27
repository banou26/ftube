import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/download-preferences-harness.tsx'

const openHarness = async (
  page: import('@playwright/test').Page,
  opts: { playingHeight?: number, seedPersistedExpired?: boolean, resetStorage?: boolean, title?: string } = {},
) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  if (opts.seedPersistedExpired) {
    await page.addInitScript(() => {
      localStorage.removeItem('yt-client:download-prefs')
      localStorage.setItem('yt-client:downloads', JSON.stringify([{
        id: 'dl-expired-1',
        videoId: 'vid-expired',
        title: 'Reloaded History Video',
        mode: 'video',
        container: 'mp4',
        qualityLabel: '1080p (H.264)',
        filename: 'Reloaded History Video.mp4',
        status: 'completed',
        loadedBytes: 1_048_576,
        sizeBytes: 1_048_576,
        createdAt: Date.now() - 10_000,
        completedAt: Date.now() - 5_000,
      }]))
    })
  }
  await page.goto('/privacy')
  // The harness replaces the app. A late first render would put its header over the dialog button.
  await expect(page.locator('#app header[data-site-header]')).toBeAttached({ timeout: 20_000 })
  const host = page.locator('[data-download-preferences-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, options]) => {
        const mod = await import(path!) as typeof import('./fixtures/download-preferences-harness')
        await mod.mountDownloadPreferencesHarness({
          ...options,
          resetStorage: options.seedPersistedExpired ? false : (options.resetStorage ?? true),
        })
      }, [HARNESS, opts] as const)
    }
    await expect(host).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })
  return host
}

test('the window fits a phone, however long the title of the video is', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const host = await openHarness(page, { title: 'We tried every street food in Osaka in one night and this is what happened (with subtitles)' })
  await host.getByRole('button', { name: 'Open download dialog', exact: true }).click()
  const buttons = page.getByRole('dialog', { name: /Download/ }).getByRole('button')
  await expect(buttons.filter({ hasText: /^Download/ })).toBeVisible()
  const outside = await buttons.evaluateAll(all => all.map(button => ({ name: button.getAttribute('aria-label') ?? button.textContent, box: button.getBoundingClientRect() }))
    .filter(({ box }) => box.left < 0 || box.right > innerWidth).map(({ name }) => name))
  expect(outside).toEqual([])
})

test('DownloadDialog defaults to compatible H.264 matching playback height, remembers choices, and clarifies save state across menu and page (APP-1053)', async ({ page }) => {
  const host = await openHarness(page, { playingHeight: 720, seedPersistedExpired: true })

  // Persisted history without in-memory blob makes expired re-save state explicit.
  const expiredRow = host.locator('article', { hasText: 'Reloaded History Video' })
  await expect(expiredRow).toContainText('Saved earlier (re-download to save)')

  // 1. Opening DownloadDialog with playingHeight=720 selects 720p H.264 and badges it Most compatible.
  await host.getByRole('button', { name: 'Open download dialog', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /Download/ })
  await expect(dialog).toBeVisible()
  const videoSelect = dialog.getByLabel('Video quality')
  await expect(videoSelect).toBeVisible()
  await expect(videoSelect).toHaveValue('h264-720')
  await expect(videoSelect.locator('option:checked')).toContainText('720p')
  await expect(videoSelect.locator('option:checked')).toContainText('Most compatible')

  // Selecting 1440p VP9 and starting remembers it across reopen, while Video remains the default tab.
  await videoSelect.selectOption('vp9-1440')
  await expect(videoSelect).toHaveValue('vp9-1440')
  await dialog.getByRole('button', { name: /^Download/ }).click()
  await expect(dialog).toHaveCount(0)

  // Floating tray and /downloads list both report clear completion status before and after Save file.
  const trayToggle = host.getByRole('button', { name: /^Downloads:/ })
  await expect(trayToggle).toBeVisible()
  await trayToggle.click()
  const trayMenu = page.getByRole('dialog', { name: 'Downloads', exact: true })
  await expect(trayMenu).toBeVisible()
  await expect(trayMenu).toContainText('Sent to browser downloads')
  await expect(trayMenu.getByRole('button', { name: 'Save file', exact: true })).toBeVisible()

  const freshRow = host.locator('article', { hasText: 'Sample Format Video' }).first()
  await expect(freshRow).toContainText('Sent to browser downloads')
  await trayMenu.getByRole('button', { name: 'Save file', exact: true }).click()

  await expect(trayMenu).toContainText('Saved again')
  await expect(trayMenu.getByRole('button', { name: 'Save again', exact: true })).toBeVisible()
  await expect(freshRow).toContainText('Saved again')
  await expect(freshRow.getByRole('button', { name: 'Save again', exact: true })).toBeVisible()

  // 2. Close tray and reopen dialog with remembered video preference -> 1440p VP9 stays selected.
  await trayToggle.click()
  await expect(trayMenu).toHaveCount(0)
  await host.getByRole('button', { name: 'Open download dialog', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('tab', { name: /Video/ })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.getByLabel('Video quality')).toHaveValue('vp9-1440')

  // 3. Audio tab defaults to M4A, and choosing WebM persists across reopen without replacing default Video tab.
  await dialog.getByRole('tab', { name: 'Audio', exact: true }).click()
  const audioSelect = dialog.getByLabel('Audio format')
  await expect(dialog.getByLabel('Audio language')).toHaveCount(0)
  await expect(audioSelect.locator('option:checked')).toContainText('M4A')
  await audioSelect.selectOption('opus-251')
  await expect(audioSelect).toHaveValue('opus-251')
  await dialog.getByRole('button', { name: /^Download/ }).click()
  await expect(dialog).toHaveCount(0)

  await host.getByRole('button', { name: 'Open download dialog', exact: true }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('tab', { name: /Video/ })).toHaveAttribute('aria-selected', 'true')
  await dialog.getByRole('tab', { name: 'Audio', exact: true }).click()
  await expect(dialog.getByLabel('Audio format').locator('option:checked')).toContainText('WEBM')
})
