import type { SourceChannelPage, SourceVideo } from '../../src/sources/types'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

/* Signed out. Groups live in this profile's localStorage, so each test starts with none. The guide only lists
   groups when it is expanded, which needs a viewport wider than 1312px. */

test.use({ viewport: { width: 1440, height: 900 } })

const BLENDER = 'UCSMOQeBJ2RAnuFungnQOxLg'

test('creates, renames and deletes a group from the manager, and keeps it across a reload', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/feed/groups')
  const main = page.locator('main')
  await expect(main.getByText('No groups yet')).toBeVisible({ timeout: 30_000 })

  await main.getByRole('button', { name: 'New group' }).click()
  const created = page.getByRole('dialog', { name: 'New group' })
  await expect(created.getByRole('button', { name: 'Create' })).toBeDisabled()
  await created.getByLabel('Name').fill('Songs')
  await created.getByRole('radio', { name: '🎵' }).click()
  await created.getByRole('button', { name: 'Create' }).click()
  await expect(main.getByRole('link', { name: /Songs/ })).toContainText('0 channels')
  const guide = page.getByRole('navigation', { name: 'Guide' })
  await guide.getByRole('button', { name: 'Groups', exact: true }).click()
  await expect(guide.getByRole('link', { name: 'Songs' })).toBeVisible()

  await main.getByRole('button', { name: 'Edit Songs' }).click()
  const edited = page.getByRole('dialog', { name: 'Edit group' })
  await edited.getByLabel('Name').fill('Tunes')
  await edited.getByRole('button', { name: 'Save' }).click()
  await expect(main.getByRole('link', { name: /Tunes/ })).toBeVisible()
  await expect(main.getByRole('link', { name: /Songs/ })).toHaveCount(0)

  await page.reload()
  await expect(main.getByRole('link', { name: /Tunes/ })).toBeVisible({ timeout: 30_000 })
  await expect(main.getByRole('link', { name: /Tunes/ })).toContainText('🎵')

  await main.getByRole('button', { name: 'Delete Tunes' }).click()
  const confirm = page.getByRole('dialog', { name: 'Delete Tunes?' })
  await confirm.getByRole('button', { name: 'Delete' }).click()
  await expect(main.getByText('No groups yet')).toBeVisible()

  await page.reload()
  await expect(main.getByText('No groups yet')).toBeVisible({ timeout: 30_000 })
})

test('says that the browser has no room for a new group, which stays until the page is closed', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/feed/groups')
  const main = page.locator('main')
  await expect(main.getByText('No groups yet')).toBeVisible({ timeout: 30_000 })
  await page.evaluate(() => {
    for (let size = 2 ** 22; size >= 1; size /= 2) {
      try {
        localStorage.setItem(`filler ${size}`, 'x'.repeat(size))
      } catch {
        // half as much may still go in
      }
    }
  })
  await main.getByRole('button', { name: 'New group' }).click()
  const created = page.getByRole('dialog', { name: 'New group' })
  await created.getByLabel('Name').fill('Songs')
  await created.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByRole('status').getByText('Your browser’s storage is full')).toBeVisible()
  await expect(main.getByRole('link', { name: /Songs/ })).toBeVisible()
})

test('group edit selects all filtered channels, previews a channel on hover and navigates on click', async ({ page }) => {
  test.setTimeout(120_000)
  // Keep the centred row under the pointer. Changing height from 900 to 720 moved it up by 90 px.
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/privacy')
  await expect(async () => {
    const host = page.locator('[data-group-picker-harness]')
    if (await host.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/menu-data-harness')
        harness.mountGroupPicker()
      }, '/tests/browser/fixtures/menu-data-harness.tsx')
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })

  const dialog = page.getByRole('dialog', { name: 'New group' })
  await expect(dialog.getByRole('checkbox', { name: 'Alpha Tech' })).toBeVisible()

  // pre-select Gamma Music outside the filter, then filter to Tech and select all filtered
  await dialog.getByRole('checkbox', { name: 'Gamma Music' }).check()
  await dialog.getByRole('searchbox', { name: 'Filter subscriptions' }).fill('tech')
  const selectAll = dialog.getByRole('checkbox', { name: 'Select all (2)' })
  await expect(selectAll).not.toBeChecked()
  await selectAll.check()
  await expect(dialog.getByRole('checkbox', { name: 'Alpha Tech' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: 'Beta Tech' })).toBeChecked()
  // unchecking one filtered channel makes Select all indeterminate
  await dialog.getByRole('checkbox', { name: 'Beta Tech' }).uncheck()
  await expect.poll(() => selectAll.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true)
  // checking Select all selects both again, and unchecking clears only filtered channels (Gamma Music stays)
  await selectAll.check()
  await expect(dialog.getByRole('checkbox', { name: 'Beta Tech' })).toBeChecked()
  await selectAll.uncheck()
  await expect(dialog.getByRole('checkbox', { name: 'Alpha Tech' })).not.toBeChecked()
  await expect(dialog.getByRole('button', { name: 'Remove Gamma Music' })).toBeVisible()

  // hovering a subscription row shows its page preview card with stats and latest video
  const alphaRow = dialog.locator('.channel-option', { hasText: 'Alpha Tech' })
  await alphaRow.hover()
  const preview = page.locator('[data-channel-preview="UCaaaaaaaaaaaaaaaaaaaaaa"]')
  await expect(preview).toBeVisible({ timeout: 10_000 })
  await expect(preview).toContainText('120K subscribers')
  await expect(preview).toContainText('Alpha Tech latest video')
  await expect(preview).toContainText('5:25')
  // where it would lie over the window's own buttons, there is none
  await page.setViewportSize({ width: 1024, height: 720 })
  await expect(preview).toHaveCSS('visibility', 'hidden')
  expect(await alphaRow.evaluate(row => row.matches(':hover'))).toBe(true)
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(preview).toBeVisible()
  const list = dialog.locator('.channels', { has: page.locator('.channel-option') })
  expect(await list.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)

  // clicking a channel in the subscription list toggles its checkbox without navigating away
  await alphaRow.getByText('Alpha Tech', { exact: true }).click()
  await expect(page).toHaveURL('/privacy')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: 'Alpha Tech' })).toBeChecked()
  await alphaRow.getByText('Alpha Tech', { exact: true }).click()
  await expect(dialog.getByRole('checkbox', { name: 'Alpha Tech' })).not.toBeChecked()

  // clicking a channel in the selected list above still goes to its channel page and closes the dialog
  await dialog.getByRole('link', { name: 'Gamma Music' }).click()
  await expect(page).toHaveURL('/channel/UCcccccccccccccccccccccc')
  await expect(dialog).toHaveCount(0)
})

test('nests subfolders, collapses in the guide, rolls up child uploads on the parent, and promotes on delete', async ({ page }) => {
  test.setTimeout(120_000)
  const upload: SourceVideo = { id: 'blender0001', title: 'A new release', publishedAt: new Date(Date.now() - 86_400_000).toISOString(), durationSeconds: 95, badges: [] }
  await installEngineHook(page, ({ upload, channelId }) => ({
    call: ({ method, args, next }) => {
      if (method === 'channelUploads') return args[0] === channelId ? [upload] : []
      if (method === 'videosNow') return [upload]
      return next(...args)
    },
  }), { upload, channelId: BLENDER })
  await page.goto('/feed/groups')
  const main = page.locator('main')
  await expect(main.getByText('No groups yet')).toBeVisible({ timeout: 30_000 })

  // create parent folder
  await main.getByRole('button', { name: 'New group' }).click()
  const parentDialog = page.getByRole('dialog', { name: 'New group' })
  await parentDialog.getByLabel('Name').fill('Graphics')
  await parentDialog.getByRole('button', { name: 'Create' }).click()
  await expect(main.getByRole('link', { name: /Graphics/ })).toBeVisible()

  // create subfolder inside Graphics from the row action
  await main.getByRole('button', { name: 'New subfolder in Graphics' }).click()
  const childDialog = page.getByRole('dialog', { name: 'New group' })
  await expect(childDialog.getByLabel('Parent folder')).not.toHaveValue('')
  await childDialog.getByLabel('Name').fill('Blender3D')
  await childDialog.getByRole('button', { name: 'Create' }).click()

  await expect(main.locator('li[data-depth="1"]').getByRole('link', { name: /Blender3D/ })).toBeVisible()
  await expect(main.getByRole('link', { name: /Graphics/ })).toContainText('1 subfolder')

  // guide shows nested row and collapses/expands child folder
  const guide = page.getByRole('navigation', { name: 'Guide' })
  await guide.getByRole('button', { name: 'Groups', exact: true }).click()
  await expect(guide.locator('[data-depth="1"]').getByRole('link', { name: 'Blender3D' })).toBeVisible()
  await guide.getByRole('button', { name: 'Collapse Graphics' }).click()
  await expect(guide.getByRole('link', { name: 'Blender3D' })).toHaveCount(0)
  await guide.getByRole('button', { name: 'Expand Graphics' }).click()
  await expect(guide.getByRole('link', { name: 'Blender3D' })).toBeVisible()

  // the subfolder gets a channel
  await page.evaluate((channel) => {
    const key = 'yt-client:groups'
    const groups = JSON.parse(localStorage.getItem(key)!) as { name: string }[]
    localStorage.setItem(key, JSON.stringify(groups.map(group =>
      group.name === 'Blender3D' ? { ...group, channels: [channel], updatedAt: Date.now() } : group)))
    dispatchEvent(new StorageEvent('storage', { key }))
  }, { id: BLENDER, name: 'Blender' })

  // parent folder shows subfolder chip and aggregates child channel uploads
  await guide.getByRole('link', { name: 'Graphics' }).click()
  await expect(page.locator('h1')).toHaveText('Graphics')
  await expect(page.getByText('1 channel • 1 subfolder')).toBeVisible()
  await expect(main.locator('.subgroups').getByRole('link', { name: /Blender3D/ })).toBeVisible()
  await expect(main.locator('article').getByRole('link', { name: 'A new release' }).first()).toBeVisible()

  // clicking subfolder chip shows parent breadcrumb
  await main.locator('.subgroups').getByRole('link', { name: /Blender3D/ }).click()
  await expect(page.locator('h1')).toHaveText('Blender3D')
  await expect(main.getByRole('navigation', { name: 'Parent folders' }).getByRole('link', { name: /Graphics/ })).toBeVisible()

  // deleting parent promotes subfolder back to top level
  await page.goto('/feed/groups')
  await main.getByRole('button', { name: 'Delete Graphics' }).click()
  const confirm = page.getByRole('dialog', { name: 'Delete Graphics?' })
  await expect(confirm.getByText('Subfolders will move up one level.')).toBeVisible()
  await confirm.getByRole('button', { name: 'Delete' }).click()
  await expect(main.locator('li[data-depth="0"]').getByRole('link', { name: /Blender3D/ })).toBeVisible()
})

test('shows group suggestions on channel pages with null tags, on watch pages, and on search channel cards', async ({ page }) => {
  test.setTimeout(120_000)
  await installMockPlayback(page)
  await installEngineHook(page, ({ blender }) => ({
    call: ({ method, args, next }) => {
      if (method === 'search') return { results: [{ kind: 'channel', id: blender, name: 'Blender' }], refinements: [] }
      if (method === 'channelTags') return args[0] === blender ? ['blender', 'Blender Foundation', '3d', 'tutorials'] : ['music']
      return next(...args)
    },
  }), { blender: BLENDER })

  await page.goto('/privacy')
  await expect(async () => {
    const host = page.locator('[data-channel-header-harness="tags-fallback"]')
    if (await host.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/menu-data-harness')
        harness.mountChannelHeader('tags-fallback')
      }, '/tests/browser/fixtures/menu-data-harness.tsx')
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })

  const channelHost = page.locator('[data-channel-header-harness="tags-fallback"]')
  await expect(channelHost.locator('h1')).toHaveText('Quiet Creator')
  await channelHost.getByRole('button', { name: 'Add to group', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Suggested' }).getByRole('menuitem', { name: 'Create ASMR' })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto('/watch?v=dockvid0001')
  const watchMoreActions = page.locator('main').getByRole('button', { name: 'More actions', exact: true })
  await expect(watchMoreActions).toBeVisible({ timeout: 30_000 })
  await watchMoreActions.click()
  await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: 'Groups', exact: true }).click()
  const groupsDialog = page.getByRole('dialog', { name: 'Groups' })
  await expect(groupsDialog).toBeVisible()
  await expect(groupsDialog.getByRole('button', { name: 'Create Music', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto('/results?search_query=Blender')
  const searchGroups = page.locator('main').getByRole('button', { name: 'Add to group', exact: true }).first()
  await expect(searchGroups).toBeVisible({ timeout: 30_000 })
  await searchGroups.click()
  await expect(page.getByRole('group', { name: 'Suggested' }).getByRole('menuitem', { name: 'Create 3D' })).toBeVisible()
})

test('shows multiple suggestions including top 3 relevant tags in Groups menu, creates one and adds to an existing one', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:groups', JSON.stringify([
      { id: 'g-tech', name: 'Tech', emoji: '💻', channels: [], updatedAt: Date.now() },
      { id: 'g-music', name: 'Music', emoji: '🎵', channels: [], updatedAt: Date.now() },
    ]))
  })
  await page.goto('/feed/channels')
  await expect(async () => {
    const host = page.locator('[data-channels-harness]')
    if (await host.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as typeof import('./fixtures/menu-data-harness')
        harness.mountChannelsSurface({ withLinux: true })
      }, '/tests/browser/fixtures/menu-data-harness.tsx')
    }
    await expect(host).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })

  const harness = page.locator('[data-channels-harness]')
  const suggested = page.getByRole('group', { name: 'Suggested' })
  await harness.locator('.list .row', { hasText: 'Beta Music' }).getByRole('button', { name: 'Add to group', exact: true }).click()
  await suggested.getByRole('menuitem', { name: 'Add to Music', exact: true }).click()
  await expect(page.getByText('Added to Music')).toBeVisible()
  await expect(suggested).toHaveCount(0)

  const linuxRow = harness.locator('.list .row', { hasText: 'The Linux Experiment' })
  await linuxRow.getByRole('button', { name: 'Add to group', exact: true }).click()
  await expect(suggested).toBeVisible()
  await expect(suggested.getByRole('menuitem', { name: 'Add to Tech', exact: true })).toBeVisible()
  await expect(suggested.getByRole('menuitem', { name: 'Create Linux', exact: true })).toBeVisible()
  await expect(suggested.getByRole('menuitem', { name: 'Create Linux Desktop', exact: true })).toBeVisible()
  await expect(suggested.getByRole('menuitem', { name: 'Create Linux News', exact: true })).toBeVisible()
  await expect(suggested.getByRole('menuitem', { name: 'Create Linux 2025' })).toHaveCount(0)
  await expect(suggested.getByRole('menuitem', { name: 'Create Best Linux' })).toHaveCount(0)
  await expect(suggested.getByRole('menuitem', { name: 'Create Linux Videos' })).toHaveCount(0)
  await expect(suggested.getByRole('menuitem', { name: 'Create Switching To Linux' })).toHaveCount(0)

  await suggested.getByRole('menuitem', { name: 'Create Linux', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New group' })
  await expect(dialog.getByLabel('Name')).toHaveValue('Linux')
  await expect(dialog.getByRole('radio', { name: '💻' })).toHaveAttribute('aria-checked', 'true')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByText('Added to Linux')).toBeVisible()
  await linuxRow.getByRole('button', { name: 'Edit groups', exact: true }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Linux', exact: true })).toHaveAttribute('aria-checked', 'true')
})

test('allows removing icons on hover in the group dialog, persists across reloads, and keeps the last icon', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/feed/groups')
  await page.evaluate(() => {
    localStorage.setItem('yt-client:groups', JSON.stringify([{
      id: 'g-edit',
      name: 'Play',
      emoji: '🎮',
      channels: [],
      updatedAt: Date.now(),
    }]))
    window.dispatchEvent(new StorageEvent('storage', { key: 'yt-client:groups' }))
  })
  await page.getByRole('button', { name: 'Edit Play' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit group' })
  await expect(dialog).toBeVisible()

  // the dialog can still move under the pointer as it opens
  const removeIcon = async (icon: string) => {
    const remove = dialog.getByRole('button', { name: `Remove ${icon} icon` })
    await expect(async () => {
      await dialog.getByRole('radio', { name: icon }).hover()
      await remove.click({ timeout: 1_000 })
    }).toPass({ timeout: 30_000 })
    await expect(dialog.getByRole('radio', { name: icon })).toHaveCount(0)
  }
  await expect(dialog.getByRole('button', { name: 'Remove 🎮 icon' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Remove ⭐ icon' })).toBeHidden()
  await removeIcon('⭐')

  // Removing the currently active icon falls back to the first remaining icon cleanly.
  await expect(dialog.getByRole('radio', { name: '🎮' })).toHaveAttribute('aria-checked', 'true')
  await removeIcon('🎮')
  await expect(dialog.getByRole('radio', { name: '📁' })).toHaveAttribute('aria-checked', 'true')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)

  await page.reload()
  await page.getByRole('button', { name: 'Edit Play' }).click()
  await expect(dialog.getByRole('radio', { name: '⭐' })).toHaveCount(0)
  await expect(dialog.getByRole('radio', { name: '🎮' })).toHaveCount(0)
  await expect(dialog.getByRole('radio', { name: '📁' })).toHaveAttribute('aria-checked', 'true')

  // Never offers remove button when only one icon remains in the list.
  await page.evaluate(() => {
    localStorage.setItem('yt-client:group-icons', JSON.stringify(['📁']))
    window.dispatchEvent(new StorageEvent('storage', { key: 'yt-client:group-icons' }))
  })
  await expect(dialog.getByRole('radio', { name: '📁' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Remove 📁 icon' })).toHaveCount(0)
})

test.describe('with a finger', () => {
  test.use({ hasTouch: true })

  test('a tap on the corner of an icon chooses it, and one on the cross that then shows removes it', async ({ page }) => {
    await page.goto('/feed/groups')
    await page.getByRole('main').getByRole('button', { name: 'New group' }).click()
    const dialog = page.getByRole('dialog', { name: 'New group' })
    const icon = dialog.getByRole('radio', { name: '⭐' })
    const { width } = (await icon.boundingBox())!
    await icon.tap({ position: { x: width - 3, y: 3 } })
    await expect(icon).toHaveAttribute('aria-checked', 'true')
    await dialog.getByRole('button', { name: 'Remove ⭐ icon' }).tap()
    await expect(icon).toHaveCount(0)
  })
})

test('finds the tags of a real channel', { tag: '@youtube' }, async ({ page }) => {
  test.setTimeout(120_000)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => {
      const answer = await next(...args)
      if (method === 'channel') Object.assign(window, { tags: (answer as SourceChannelPage).channel.tags })
      return answer
    },
  }))
  await page.goto(`/channel/${BLENDER}`)
  await expect.poll(() => page.evaluate(() => (window as unknown as { tags?: string[] }).tags?.length ?? 0), { timeout: 90_000 }).toBeGreaterThan(0)
})
