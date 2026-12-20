import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/comment-translate-harness.tsx'

test('translates foreign comments and replies manually, toggles See original, and handles errors (APP-1168)', async ({ page }) => {
  test.setTimeout(120_000)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(() => {
    if (window === top && !localStorage.getItem('yt-client:settings')) {
      localStorage.setItem('yt-client:settings', JSON.stringify({ autoTranslateComments: false }))
    }
  })
  await page.goto('/privacy')

  const root = page.locator('[data-comment-translate-harness="true"]')
  await expect(async () => {
    await page.evaluate(async (path) => {
      const mod = await import(path) as typeof import('./fixtures/comment-translate-harness')
      ;(window as unknown as { __commentTranslateHarness?: ReturnType<typeof mod.mountCommentTranslateHarness> }).__commentTranslateHarness = mod.mountCommentTranslateHarness()
    }, HARNESS)
    await expect(root.locator('.comment')).toHaveCount(3, { timeout: 5_000 })
  }).toPass({ timeout: 60_000 })

  const jaComment = root.locator('.comment').nth(0)
  const enComment = root.locator('.comment').nth(1)
  const deComment = root.locator('.comment').nth(2)

  // English comment has no translate button; foreign comments do.
  await expect(enComment.locator('[data-comment-translate]')).toHaveCount(0)
  const jaButton = jaComment.locator('[data-comment-translate="idle"]').first()
  await expect(jaButton).toHaveText('Translate to English')

  await jaButton.click()
  await expect(jaComment.locator('[data-comment-translated="true"]')).toHaveText('[en] Ayase made another great song! 🔥 1:23')
  await expect(jaComment.locator('[data-comment-translated-flag="true"]')).toBeVisible()
  await expect(jaComment.locator('[data-comment-translate="translated"]')).toHaveText('See original')
  await expect(jaComment.locator('.translate-credit')).toHaveText('(Translated by Google)')

  // Toggling back restores original comment text cleanly and re-translating reuses component state without re-fetching.
  await jaComment.locator('[data-comment-translate="translated"]').click()
  await expect(jaComment.locator('[data-comment-translated="true"]')).toHaveCount(0)
  await expect(jaComment.locator('[data-comment-translated-flag="true"]')).toHaveCount(0)
  await expect(jaComment).toContainText('また良い曲作りましたなAyase氏 🔥 1:23')
  await expect(jaComment.locator('[data-comment-translate="idle"]').first()).toHaveText('Translate to English')
  await jaComment.locator('[data-comment-translate="idle"]').first().click()
  await expect(jaComment.locator('[data-comment-translated="true"]')).toHaveText('[en] Ayase made another great song! 🔥 1:23')
  await expect(jaComment.locator('[data-comment-translated-flag="true"]')).toBeVisible()
  await jaComment.locator('[data-comment-translate="translated"]').click()
  await expect(jaComment.locator('[data-comment-translated="true"]')).toHaveCount(0)

  // Expanding replies lets users translate foreign replies inside the thread too.
  await jaComment.getByRole('button', { name: 'Comments, 1 reply', exact: true }).click()
  const reply = jaComment.locator('.reply-row').first()
  await expect(reply.locator('[data-comment-translate="idle"]')).toHaveText('Translate to English')
  await reply.locator('[data-comment-translate="idle"]').click()
  await expect(reply.locator('[data-comment-translated="true"]')).toHaveText('[en] What a great video, I love it so much!')

  // Failed translation surfaces a toast and restores the Translate button.
  await deComment.locator('[data-comment-translate="idle"]').click()
  await expect(page.locator('.toast')).toContainText('Unable to translate comment.')
  await expect(deComment.locator('[data-comment-translate="idle"]')).toHaveText('Translate to English')

  const calls = await page.evaluate(() => (window as unknown as { __commentTranslateHarness: { translateCalls: () => { text: string, targetLanguage: string }[] } }).__commentTranslateHarness.translateCalls())
  expect(calls.filter(call => call.text.includes('Ayase氏'))).toHaveLength(1)
})

test('persists Comments & emoji settings, supports search, and auto-translates without overriding See original (APP-1168)', async ({ page }) => {
  test.setTimeout(120_000)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/settings')

  // Settings search discovers both Comments & emoji controls.
  const searchInput = page.getByRole('combobox', { name: 'Search settings', exact: true })
  await searchInput.fill('auto-translate comments')
  await expect(page.getByRole('option', { name: /Auto-translate comments/ })).toBeVisible()
  await searchInput.fill('comment translation language')
  await expect(page.getByRole('option', { name: /Comment translation language/ })).toBeVisible()
  await page.getByRole('option', { name: /Comment translation language/ }).click()

  const autoToggle = page.locator('[data-setting-target="auto-translate-comments"]')
  const langSelect = page.locator('[data-setting-target="comment-translate-language"]')
  await expect(autoToggle).toBeChecked()
  await expect(langSelect).toHaveValue('')

  // Verify disabling persists across reloads.
  await autoToggle.click()
  await expect(autoToggle).not.toBeChecked()
  await page.reload()
  await expect(page.locator('[data-setting-target="auto-translate-comments"]')).not.toBeChecked()

  await page.locator('[data-setting-target="auto-translate-comments"]').click()
  await page.locator('[data-setting-target="comment-translate-language"]').selectOption('fr')
  await expect(page.locator('[data-setting-target="auto-translate-comments"]')).toBeChecked()
  await expect(page.locator('[data-setting-target="comment-translate-language"]')).toHaveValue('fr')

  // Verify persistence across reloads.
  await page.reload()
  await expect(page.locator('[data-setting-target="auto-translate-comments"]')).toBeChecked()
  await expect(page.locator('[data-setting-target="comment-translate-language"]')).toHaveValue('fr')

  // Mount the comments harness with auto-translate active and French selected.
  const root = page.locator('[data-comment-translate-harness="true"]')
  await page.evaluate(async (path) => {
    const mod = await import(path) as typeof import('./fixtures/comment-translate-harness')
    ;(window as unknown as { __commentTranslateHarness?: ReturnType<typeof mod.mountCommentTranslateHarness> }).__commentTranslateHarness = mod.mountCommentTranslateHarness()
  }, HARNESS)
  await expect(root.locator('.comment')).toHaveCount(3)

  const jaComment = root.locator('.comment').nth(0)
  await expect(jaComment.locator('[data-comment-translated="true"]')).toHaveText('[fr] Ayase made another great song! 🔥 1:23')
  await expect(jaComment.locator('[data-comment-translated-flag="true"]')).toBeVisible()
  await expect(jaComment.locator('[data-comment-translate="translated"]')).toHaveText('See original')

  // Clicking See original opts that comment out of automatic re-translation even if replies expand or re-render occurs.
  await jaComment.locator('[data-comment-translate="translated"]').click()
  await expect(jaComment.locator('[data-comment-translated="true"]')).toHaveCount(0)
  await expect(jaComment.locator('[data-comment-translate="idle"]').first()).toHaveText('Translate to French')

  // Expanding replies auto-translates the newly rendered Spanish reply into French while keeping parent original.
  await jaComment.getByRole('button', { name: 'Comments, 1 reply', exact: true }).click()
  const reply = jaComment.locator('.reply-row').first()
  await expect(reply.locator('[data-comment-translated="true"]')).toHaveText('[fr] What a great video, I love it so much!')
  await expect(jaComment.locator('> .body > .comment-lead [data-comment-translated="true"]')).toHaveCount(0)
})

test('auto-translates only comments outside preferred browser languages by default (APP-1783)', async ({ page }) => {
  test.setTimeout(120_000)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['en-US', 'de-DE'] })
  })
  await page.goto('/privacy')

  const root = page.locator('[data-comment-translate-harness="true"]')
  await expect(async () => {
    await page.evaluate(async (path) => {
      const mod = await import(path) as typeof import('./fixtures/comment-translate-harness')
      ;(window as unknown as { __commentTranslateHarness?: ReturnType<typeof mod.mountCommentTranslateHarness> }).__commentTranslateHarness = mod.mountCommentTranslateHarness()
    }, HARNESS)
    await expect(root.locator('.comment')).toHaveCount(3, { timeout: 5_000 })
  }).toPass({ timeout: 60_000 })

  const jaComment = root.locator('.comment').nth(0)
  const enComment = root.locator('.comment').nth(1)
  const deComment = root.locator('.comment').nth(2)

  await expect(jaComment.locator('[data-comment-translated="true"]')).toHaveText('[en] Ayase made another great song! 🔥 1:23')
  await expect(jaComment.locator('[data-comment-translated-flag="true"]')).toBeVisible()
  await expect(enComment.locator('[data-comment-translate]')).toHaveCount(0)
  await expect(deComment.locator('[data-comment-translate]')).toHaveCount(0)

  const calls = await page.evaluate(() => (window as unknown as { __commentTranslateHarness: { translateCalls: () => { text: string, targetLanguage: string }[] } }).__commentTranslateHarness.translateCalls())
  expect(calls).toHaveLength(1)
  expect(calls[0]!.text).toContain('Ayase氏')
})
