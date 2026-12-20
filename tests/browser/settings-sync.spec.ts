import { expect, hideFknNotice, test } from './test'

// Replace only the account and storage modules. The startup path, app stores,
// FKN unlock button, local persistence and cross-device reconciliation are real.
test('syncs preferences on unlock, follows edits and restores this device on FKN logout', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route(/\/@fkn_lib_account\.js/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export const onChange = async listener => {
        window.addEventListener('test-logout', () => listener({ switched: true }))
        return () => {}
      }
      export const logout = async () => {
        window.disconnected = true
        window.dispatchEvent(new Event('test-logout'))
      }
    `,
  }))
  await page.route(/\/@fkn_lib_cloud_fs\.js/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      let unlocked = false
      const missing = new Error()
      export const availability = async () => window.disconnected ? 'disconnected' : 'connected'
      export const encryption = async () => ({ unlocked, enrolled: true })
      export const unlock = async () => unlocked = true
      export const isNotFound = e => e === missing
      export const readFileSealed = async path => {
        const text = window.saved
        if (!text) throw missing
        return { data: new TextEncoder().encode(text), updatedAt: 'rev' }
      }
      export const promises = {
        readFile: async () => { throw missing },
        writeFile: async (path, text) => {
          if (path === 'settings/v1/settings.json') window.saved = text
        }
      }
    `,
  }))
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({
      extensionSeen: true, pageBackground: { imageId: 'local-file', imageName: 'family.png' },
    }))
    localStorage.setItem('yt-client:downloads', '[]')
    localStorage.setItem('yt-client:search-filters', '{"type":"VIDEO"}')
    localStorage.setItem('yt-client:download-prefs', '{"maxHeight":720}')
  })
  await page.goto('/settings?section=account')
  const row = page.locator('[data-setting-target="settings-sync"]')
  const unlock = row.getByRole('button', { name: 'Unlock' })
  await expect(unlock).toBeVisible({ timeout: 30_000 })
  const saved = () => page.evaluate(() => Reflect.get(window, 'saved') as string | undefined)
  expect(await saved()).toBeUndefined()
  await unlock.click()
  await expect(row).toContainText('Synced with FKN')
  const file = JSON.parse((await saved())!)
  expect(file.values.search).toEqual({ type: 'VIDEO' })
  expect(file.values.downloads).toEqual({ maxHeight: 720 })
  expect(file.values.feed.hide.homeShorts).toBe(false)
  expect(file.values.feed.hide).toMatchObject({ homeMissed: true, channelMissed: true, homeTopics: true, homeNews: true })
  expect(Object.keys(file.values).sort()).toEqual(['chat', 'downloads', 'feed', 'icons', 'party', 'search', 'settings'])
  expect(await saved()).not.toMatch(/extensionSeen|local-file|family.png|yt-client:/)

  file.values.settings.hideShorts = true
  file.values.settings.theme = 'light'
  file.values.feed.hide.live = true
  file.values.feed.hide.homeShorts = true
  file.values.feed.hide.homeMissed = true
  file.values.feed.hide.channelMissed = false
  file.values.chat.enabled = true
  file.values.party.panelDensity = 'compact'
  file.values.icons = ['🐳']
  file.values.downloads = {}
  file.values.search = {}
  await page.evaluate(text => Reflect.set(window, 'saved', text), JSON.stringify(file))
  await row.getByRole('button', { name: 'Sync now' }).click()
  const stored = (key: string) => page.evaluate(k => JSON.parse(localStorage.getItem('yt-client:' + k) ?? 'null'), key)
  // A device following a light OS theme can already be light before the remote edit arrives.
  await expect.poll(() => stored('feed-view')).toMatchObject({ hide: { live: true, homeShorts: true } })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await stored('settings')).toMatchObject({ pageBackground: { imageName: 'family.png' } })
  expect(await stored('party-chat-settings')).toMatchObject({ panelDensity: 'compact' })
  expect(await stored('over-screen-messages')).toMatchObject({ enabled: true })
  expect(await stored('group-icons')).toEqual(['🐳'])
  expect(await stored('download-prefs')).toEqual({})
  expect(await stored('search-filters')).toBeNull()

  const nav = page.getByRole('navigation', { name: 'Settings' })
  await nav.getByRole('link', { name: 'Home & feeds', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'In case you missed it on Home' })).not.toBeChecked()
  await page.getByRole('checkbox', { name: 'In case you missed it on channel pages' }).uncheck()
  await expect.poll(async () => JSON.parse((await saved())!).values.feed.hide)
    .toMatchObject({ homeMissed: true, channelMissed: true, homeTopics: true, homeNews: true })
  const shorts = page.getByRole('combobox', { name: 'Show Shorts', exact: true })
  await expect(shorts).toHaveValue('none')
  await shorts.selectOption('except-home')
  await expect.poll(async () => JSON.parse((await saved())!).values.settings.hideShorts).toBe(false)
  expect(JSON.parse((await saved())!).values.feed.hide.homeShorts).toBe(true)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Sign out of FKN' }).click()
  await expect.poll(() => stored('settings-sync')).toBeNull()
  expect(await stored('settings')).toMatchObject({ theme: 'device' })
  expect(await stored('feed-view')).toMatchObject({ hide: { homeShorts: false, homeMissed: true, channelMissed: true, homeTopics: true, homeNews: true } })
  expect(await stored('search-filters')).toEqual({ type: 'VIDEO' })
  expect(await stored('download-prefs')).toEqual({ maxHeight: 720 })
})

test('keeps dismissed homeMissed across locked reload, unlock, and older-build cloud stripping', async ({ page }) => {
  await hideFknNotice(page)
  await page.goto('/privacy')
  const seedCloud = await page.evaluate(async (path) => {
    const { defaultPreferences } = await import(path) as typeof import('../../src/preferences')
    const values = defaultPreferences()
    values.feed.hide.homeMissed = false
    return JSON.stringify({ file: 'remote-file-id', values })
  }, '/src/preferences.ts')

  let cloudText: string | undefined = seedCloud
  let unlocked = false
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('**/__test_cloud', async route => {
    const req = route.request()
    if (req.method() === 'PUT') {
      const body = JSON.parse(req.postData() ?? '{}') as { unlocked?: boolean, text?: string }
      if (typeof body.unlocked === 'boolean') unlocked = body.unlocked
      if (typeof body.text === 'string') cloudText = body.text
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ unlocked, text: cloudText ?? null }) })
      return
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ unlocked, text: cloudText ?? null }) })
  })
  await page.route(/\/@fkn_lib_account\.js/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export const onChange = async () => () => {}
      export const logout = async () => {}
    `,
  }))
  await page.route(/\/@fkn_lib_cloud_fs\.js/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const missing = new Error()
      const state = () => fetch('/__test_cloud').then(r => r.json())
      export const availability = async () => 'connected'
      export const encryption = async () => ({ unlocked: (await state()).unlocked, enrolled: true })
      export const unlock = async () => {
        await fetch('/__test_cloud', { method: 'PUT', body: JSON.stringify({ unlocked: true }) })
        return true
      }
      export const isNotFound = e => e === missing
      export const isConflict = () => false
      export const readFileSealed = async () => {
        const { text } = await state()
        if (!text) throw missing
        return { data: new TextEncoder().encode(text), updatedAt: 'rev' }
      }
      export const promises = {
        readFile: async () => { throw missing },
        writeFile: async (path, text) => {
          if (path === 'settings/v1/settings.json') {
            await fetch('/__test_cloud', { method: 'PUT', body: JSON.stringify({ text }) })
          }
        },
      }
    `,
  }))

  await page.addInitScript(() => {
    if (window === top && !localStorage.getItem('yt-client:feed-view')) {
      localStorage.setItem('yt-client:feed-view', JSON.stringify({ hide: { homeMissed: false } }))
    }
  })
  await page.goto('/settings?group=recommendations')
  const onHome = page.getByRole('checkbox', { name: 'In case you missed it on Home' })
  await expect(onHome).toBeChecked()
  await onHome.uncheck()
  await expect(onHome).not.toBeChecked()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('yt-client:settings-sync-base'))).not.toBeNull()

  // Reload while locked, then unlock against a cloud file that still has homeMissed: false.
  await page.reload()
  await expect(onHome).not.toBeChecked()
  const nav = page.getByRole('navigation', { name: 'Settings' })
  await nav.getByRole('link', { name: 'Account & sync', exact: true }).click()
  const row = page.locator('[data-setting-target="settings-sync"]')
  await row.getByRole('button', { name: 'Unlock' }).click()
  await expect(row).toContainText('Synced with FKN')
  await expect.poll(() => JSON.parse(cloudText!).values.feed.hide.homeMissed).toBe(true)

  // Simulate an older npm build (0.0.86) syncing and stripping homeMissed from cloud storage.
  const stripped = JSON.parse(cloudText!) as { file: string, values: { feed: { hide: Record<string, unknown> } } }
  delete stripped.values.feed.hide.homeMissed
  delete stripped.values.feed.hide.channelMissed
  delete stripped.values.feed.hide.homeNews
  cloudText = JSON.stringify(stripped)

  await row.getByRole('button', { name: 'Sync now' }).click()
  await expect.poll(() => JSON.parse(cloudText!).values.feed.hide.homeMissed).toBe(true)
  await nav.getByRole('link', { name: 'Home & feeds', exact: true }).click()
  await expect(onHome).not.toBeChecked()

  // An explicit remote restore of homeMissed: false from a modern build still restores it.
  const restored = JSON.parse(cloudText!) as { file: string, values: { feed: { hide: Record<string, unknown> } } }
  restored.values.feed.hide.homeMissed = false
  cloudText = JSON.stringify(restored)
  await nav.getByRole('link', { name: 'Account & sync', exact: true }).click()
  await row.getByRole('button', { name: 'Sync now' }).click()
  await nav.getByRole('link', { name: 'Home & feeds', exact: true }).click()
  await expect(onHome).toBeChecked()
})
