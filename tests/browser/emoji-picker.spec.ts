import { installFakeBar } from './fkn-bar-helper'
import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/emoji-picker-harness.tsx'

test('reworked YouTube emoji picker works with channel tabs, skin tones, settings, and group dialog', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const root = page.locator('[data-emoji-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as { mountEmojiPickerHarness: () => { picked: () => string[] } }
        const state = harness.mountEmojiPickerHarness()
        ;(window as unknown as { __emojiHarness?: typeof state }).__emojiHarness = state
      }, HARNESS)
    }
    await expect(root.getByRole('button', { name: 'Insert emoji', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await root.getByRole('button', { name: 'Insert emoji', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Emoji picker', exact: true })
  await expect(picker).toBeVisible()
  await expect(picker.getByRole('searchbox', { name: 'Search emoji', exact: true })).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'Channel', exact: true })).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'Smileys', exact: true })).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'Gestures', exact: true })).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'Travel', exact: true })).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'Activities', exact: true })).toBeVisible()

  await picker.getByRole('button', { name: 'Choose skin tone', exact: true }).click()
  const tones = picker.getByRole('listbox', { name: 'Skin tone', exact: true })
  await expect(tones).toBeVisible()
  await tones.getByRole('option', { name: 'Medium skin tone', exact: true }).click()

  const thumbsUp = picker.getByRole('button', { name: 'Thumbs up', exact: true })
  await expect(thumbsUp).toHaveText('👍🏽')
  await thumbsUp.click()
  await picker.getByRole('button', { name: ':party:', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)

  const picked = await page.evaluate(() => (window as unknown as { __emojiHarness: { picked: () => string[] } }).__emojiHarness.picked())
  expect(picked).toEqual(['👍🏽', ':party: '])

  const customAppearance = root.locator('#custom-appearance')
  await customAppearance.locator('[data-setting-target="seek-bar-handle"] > summary').click()
  await customAppearance.getByRole('tab', { name: 'Emoji', exact: true }).click()
  const inlineGroup = customAppearance.getByRole('group', { name: 'Seek handle emojis', exact: true })
  await expect(inlineGroup.getByRole('searchbox', { name: 'Search emoji', exact: true })).toBeVisible()
  await expect(inlineGroup.getByRole('button', { name: 'Choose skin tone', exact: true })).toBeVisible()
  await expect(inlineGroup.getByRole('tab', { name: 'Travel', exact: true })).toBeVisible()
  await inlineGroup.getByRole('button', { name: 'Rocket', exact: true }).click()
  await expect(root.getByTestId('seek-handle-state')).toHaveText('🚀')

  await root.getByRole('button', { name: 'Open group dialog', exact: true }).click()
  const groupDialog = page.getByRole('dialog', { name: 'New group', exact: true })
  await expect(groupDialog).toBeVisible()
  await groupDialog.getByRole('button', { name: 'More emojis', exact: true }).click()
  await expect(picker).toBeVisible()

  // Escape dismisses only the stacked emoji picker while keeping GroupDialog open
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(groupDialog).toBeVisible()

  await groupDialog.getByRole('button', { name: 'More emojis', exact: true }).click()
  await expect(picker).toBeVisible()
  const pickerTopHit = await picker.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return Boolean(hit && el.contains(hit))
  })
  expect(pickerTopHit).toBe(true)

  await picker.getByRole('button', { name: 'Rocket', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(groupDialog.getByRole('radio', { name: '🚀', exact: true })).toBeChecked()
  await groupDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(groupDialog).toHaveCount(0)
})

test('opens at once, and takes the keyboard when its list of emojis is there', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  const { promise: held, resolve: arrive } = Promise.withResolvers<void>()
  await page.route('**/src/components/emoji-catalog.ts*', async (route) => {
    await held
    await route.continue()
  })
  await page.goto('/feed/groups')
  await page.getByRole('button', { name: 'New group', exact: true }).click({ timeout: 60_000 })
  await page.getByRole('button', { name: 'More emojis', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Emoji picker', exact: true })
  await expect(picker).toBeVisible()
  expect((await picker.boundingBox())!.height).toBeGreaterThan(200)
  arrive()
  await expect(picker.getByRole('searchbox', { name: 'Search emoji', exact: true })).toBeFocused()
})

test('separates YouTube global emojis from locked channel membership emojis and blocks locked picks', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')

  const root = page.locator('[data-emoji-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as {
          mountEmojiPickerHarness: (customEmojis?: unknown[]) => { picked: () => string[] }
        }
        const img = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#0ea5e9"/></svg>')
        const state = harness.mountEmojiPickerHarness([
          { id: 'UC1/panic', shortcut: ':_Panic:', url: img, group: 'channel', locked: true, lockReason: 'Members only' },
          { id: 'UCkszU2WH9gy1mb0dV-11UJg/yt', shortcut: ':ytwave:', url: img, group: 'youtube' },
        ])
        ;(window as unknown as { __emojiHarness?: typeof state }).__emojiHarness = state
      }, HARNESS)
    }
    await expect(root.getByRole('button', { name: 'Insert emoji', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  await root.getByRole('button', { name: 'Insert emoji', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Emoji picker', exact: true })
  await expect(picker.getByRole('tab', { name: 'Channel', exact: true })).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'YouTube', exact: true })).toBeVisible()
  await expect(picker).toContainText('Channel emojis')
  await expect(picker).toContainText('Members only')
  await expect(picker).toContainText('YouTube emojis')

  const lockedBtn = picker.getByRole('button', { name: ':_Panic: (Members only)', exact: true })
  await expect(lockedBtn).toHaveAttribute('aria-disabled', 'true')
  await expect(lockedBtn).toHaveAttribute('data-locked', 'true')
  await lockedBtn.click({ force: true })

  const ytBtn = picker.getByRole('button', { name: ':ytwave:', exact: true })
  await ytBtn.click()

  const picked = await page.evaluate(() => (window as unknown as { __emojiHarness: { picked: () => string[] } }).__emojiHarness.picked())
  expect(picked).toEqual([':ytwave: '])
})

test('keeps the emoji picker popover clear of FKN\'s Docked bar when opening above', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await installFakeBar(page, 'docked')
  await page.setViewportSize({ width: 1280, height: 420 })
  await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('main')).toBeVisible()

  const root = page.locator('[data-emoji-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as { mountEmojiPickerHarness: () => { picked: () => string[] } }
        harness.mountEmojiPickerHarness()
      }, HARNESS)
    }
    await expect(root.getByRole('button', { name: 'Insert emoji', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const trigger = root.getByRole('button', { name: 'Insert emoji', exact: true })
  await trigger.evaluate((button) => {
    button.style.position = 'fixed'
    button.style.left = '280px'
    button.style.top = '340px'
    button.style.zIndex = '2000'
  })
  await trigger.click()

  const picker = page.getByRole('dialog', { name: 'Emoji picker', exact: true })
  await expect(picker).toBeVisible()
  await expect.poll(async () => (await picker.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(48)
})

test('supports global YouTube emojis, Unicode 15.1 search, Flags tab, and RichText inline custom images', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.route('https://yt3.ggpht.com/**', route =>
    route.fulfill({
      status: 200,
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#ff66aa"/></svg>',
    }))
  await page.goto('/privacy')

  const root = page.locator('[data-emoji-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as {
          mountEmojiPickerHarness: (
            customEmojis?: unknown[],
            options?: { includeYoutubeEmojis?: boolean, previewRuns?: unknown[] },
          ) => { picked: () => string[] }
        }
        const state = harness.mountEmojiPickerHarness([], {
          includeYoutubeEmojis: true,
          previewRuns: [
            {
              __typename: 'TextRun',
              text: 'Wave ',
              bold: null,
              url: null,
              videoId: null,
              startSeconds: null,
              browseId: null,
              emojiUrl: null,
              emojiLabel: null,
            },
            {
              __typename: 'TextRun',
              text: ':hand-pink-waving:',
              bold: null,
              url: null,
              videoId: null,
              startSeconds: null,
              browseId: null,
              emojiUrl: 'https://yt3.ggpht.com/waving-test.png',
              emojiLabel: ':hand-pink-waving:',
            },
          ],
        })
        ;(window as unknown as { __emojiHarness?: typeof state }).__emojiHarness = state
      }, HARNESS)
    }
    await expect(root.getByRole('button', { name: 'Insert emoji', exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })

  const inlineImg = root.getByTestId('rich-text-preview').locator('img.inline-emoji')
  await expect(inlineImg).toHaveAttribute('src', 'https://yt3.ggpht.com/waving-test.png')
  await expect(inlineImg).toHaveAttribute('alt', ':hand-pink-waving:')

  await root.getByRole('button', { name: 'Insert emoji', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Emoji picker', exact: true })
  await expect(picker.getByRole('tab', { name: 'YouTube', exact: true })).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'Flags', exact: true })).toBeVisible()
  await expect(picker.getByRole('tab', { name: 'Smileys', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => picker.locator('.emoji-grid').evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await expect.poll(() => picker.locator('.emoji-tabs').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)

  const searchBox = picker.getByRole('searchbox', { name: 'Search emoji', exact: true })
  await searchBox.fill('melting')
  await expect(picker.getByRole('button', { name: 'Melting face', exact: true })).toBeVisible()
  await searchBox.fill('japan')
  await expect(picker.getByRole('button', { name: 'Flag: Japan', exact: true })).toBeVisible()

  await searchBox.fill('')
  await picker.getByRole('tab', { name: 'YouTube', exact: true }).click()
  await expect(picker.getByRole('button', { name: ':hand-pink-waving:', exact: true })).toBeVisible()
  await picker.getByRole('button', { name: ':hand-pink-waving:', exact: true }).click()

  const picked = await page.evaluate(() => (window as unknown as { __emojiHarness: { picked: () => string[] } }).__emojiHarness.picked())
  expect(picked).toEqual([':hand-pink-waving: '])
})
