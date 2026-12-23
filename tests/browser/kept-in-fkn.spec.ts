import type { Page } from '@playwright/test'

import { createFknAccount } from './fixtures/fkn-storage'
import { AUDIO, CAPTIONS, FILES, VIDEO } from './fixtures/kept-files'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const TITLE = 'First Search Video'
const ABOUT = {
  entry: { id: 'dockvid0001', title: TITLE, channelName: 'Channel One', quality: '144p', bytes: 140_509, keptAt: 1 },
  durationMs: 16_000,
  video: VIDEO,
  audio: AUDIO,
  captions: [{ id: '.en', languageCode: 'en', label: 'English', auto: false, translatable: false }],
}

/** Opens Downloads as somebody who has kept a video on this device, when `kept`. */
const open = async (page: Page, kept = false) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.route('https://i.ytimg.com/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    headers: { 'access-control-allow-origin': '*' },
    body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="teal"/></svg>',
  }))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/downloads')
  await expect(page.getByRole('heading', { name: 'Downloads', level: 1 })).toBeVisible({ timeout: 60_000 })
  if (kept) await page.evaluate(async ({ about, files, captions }) => {
    const dynamicImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<unknown>
    const { keepFiles } = await dynamicImport('/src/offline/files.ts') as typeof import('../../src/offline/files')
    await keepFiles(about.entry.id, async (create) => {
      const parts = { 'video': Uint8Array.fromBase64(files.video), 'audio': Uint8Array.fromBase64(files.audio), 'captions-0': captions }
      for (const [name, part] of Object.entries(parts)) {
        const file = await create(name)
        await file.write(part)
        await file.close()
      }
      return about
    })
  }, { about: ABOUT, files: FILES, captions: CAPTIONS })
}

const here = (page: Page) => page.getByRole('region', { name: 'Kept in FTube' })
const inFkn = (page: Page) => page.getByRole('region', { name: 'Kept in FKN' })
const question = (page: Page) => page.getByRole('dialog', { name: 'Keep in FKN?' })
const upload = (page: Page) => here(page).getByRole('button', { name: 'Keep in FKN' })
/** The files of the video on this device, but for the one that says when they were kept. */
const media = (page: Page) => page.evaluate(async (id) => {
  const kept = await (await navigator.storage.getDirectory()).getDirectoryHandle('kept')
  const files: Record<string, string> = {}
  for (const name of ['video', 'audio', 'captions-0']) {
    const file = await (await (await kept.getDirectoryHandle(id)).getFileHandle(name)).getFile()
    files[name] = new Uint8Array(await file.arrayBuffer()).toBase64()
  }
  return files
}, ABOUT.entry.id)

test('a kept video goes to FKN after a sign-in, and from there to another device (APP-2019)', async ({ page, browser }) => {
  const account = createFknAccount()
  await account.use(page, 'signed out')
  await open(page, true)
  await expect(here(page)).toContainText('1 video · 137.2 KB')
  await upload(page).click()
  await question(page).getByRole('button', { name: 'Sign in to FKN' }).click()
  await question(page).getByRole('button', { name: 'Unlock' }).click()
  await expect(question(page)).toContainText(`${TITLE} takes 137.2 KB on your FKN account, which has 976.6 KB left.`)
  expect(account.objects.size).toBe(0)
  let release = () => {}
  account.hold = new Promise<void>((resolve) => { release = resolve })
  await question(page).getByRole('button', { name: 'Keep in FKN' }).click()

  const running = page.getByRole('region', { name: 'Active downloads' })
  await expect(running).toContainText('Uploading…')
  await expect(running.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  await expect(here(page).getByRole('button')).toHaveCount(0)
  release()
  await expect(page.getByText('Kept in FKN', { exact: true }).first()).toBeVisible()
  await expect(inFkn(page)).toContainText('1 video · 137.9 KB · 838.7 KB left')
  await expect(inFkn(page)).toContainText('144p')
  // it is here and there now, and nothing was put into the history of downloads
  await expect(page.getByRole('button', { name: /^Keep in/ })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Completed and past downloads' })).toHaveCount(0)
  await expect.poll(() => account.list()?.videos.length).toBe(1)

  const other = await (await browser.newContext()).newPage()
  await account.use(other)
  await open(other)
  await expect(inFkn(other)).toContainText(TITLE)
  await expect(here(other)).toHaveCount(0)
  await inFkn(other).getByRole('button', { name: 'Keep in FTube' }).click()
  await expect(here(other)).toContainText('1 video · 137.2 KB')
  expect(await media(other)).toEqual({ ...FILES, 'captions-0': Buffer.from(CAPTIONS).toString('base64') })
  await expect(other.getByRole('button', { name: /^Keep in/ })).toHaveCount(0)

  // gone from the account, it stays on both devices
  await inFkn(other).getByRole('button', { name: `Remove ${TITLE} from FKN` }).click()
  const removal = other.getByRole('dialog', { name: 'Remove kept video?' })
  await expect(removal).toContainText(`${TITLE} will be deleted from your FKN account.`)
  await removal.getByRole('button', { name: 'Remove' }).click()
  await expect(inFkn(other)).toHaveCount(0)
  await expect(upload(other)).toBeVisible()
  expect(account.objects.size).toBe(0)
  await expect.poll(() => account.list()?.videos).toEqual([])
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')) })
  await expect(inFkn(page)).toHaveCount(0)
  await expect(here(page)).toContainText('1 video')
  await expect(upload(page)).toBeVisible()
})

test('an upload with no room for it, or that is cancelled, leaves nothing in FKN, and a copy gone there leaves the list (APP-2019)', async ({ page }) => {
  const account = createFknAccount({ room: 100_000 })
  await account.use(page)
  await open(page, true)
  await upload(page).click()
  await expect(question(page)).toContainText('which has 97.7 KB left.')
  await expect(question(page).getByRole('button', { name: 'Keep in FKN' })).toBeDisabled()
  await question(page).getByRole('button', { name: 'Close' }).click()

  // another app took the room meanwhile
  account.room = 1_000_000
  await page.reload()
  await upload(page).click()
  await expect(question(page)).toContainText('which has 976.6 KB left.')
  account.room = 10
  await question(page).getByRole('button', { name: 'Keep in FKN' }).click()
  await expect(page.getByText('Upload failed: Not enough room in your FKN account')).toBeVisible()
  await expect(upload(page)).toBeVisible()

  account.room = 1_000_000
  account.hold = new Promise(() => {})
  await upload(page).click()
  await question(page).getByRole('button', { name: 'Keep in FKN' }).click()
  await page.getByRole('region', { name: 'Active downloads' }).getByRole('button', { name: `Cancel ${TITLE}` }).click()
  await expect(upload(page)).toBeVisible()
  await expect(inFkn(page)).toHaveCount(0)
  expect([account.objects.size, account.list()?.videos ?? []]).toEqual([0, []])

  account.hold = undefined
  await upload(page).click()
  await question(page).getByRole('button', { name: 'Keep in FKN' }).click()
  await expect(inFkn(page)).toContainText(TITLE)
  await here(page).getByRole('button', { name: `Remove kept video ${TITLE}` }).click()
  await page.getByRole('dialog', { name: 'Remove kept video?' }).getByRole('button', { name: 'Remove' }).click()
  await expect(here(page)).toHaveCount(0)
  account.objects.clear()
  await inFkn(page).getByRole('button', { name: 'Keep in FTube' }).click()
  await expect(page.getByText('Download failed: This video is no longer kept in FKN')).toBeVisible()
  await expect(inFkn(page)).toHaveCount(0)
  await expect.poll(() => account.list()?.videos).toEqual([])
})
