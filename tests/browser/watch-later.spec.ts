import type { Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

type Scenario = { saved: boolean, automatic: boolean, hiddenUnavailable?: number, failRead?: boolean }
type Recording = { reads: number, adds: string[], removes: string[], fail: boolean, failRead: boolean }
const recording = (page: Page) => page.evaluate(() => Reflect.get(window, '__reminders') as Recording)

const open = async (page: Page, scenario: Scenario, suffix = '') => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('https://youtubei.googleapis.com/**', route => route.abort())
  await page.addInitScript(({ automatic }) => {
    if (window !== top) return
    localStorage.setItem('yt-client:settings', JSON.stringify({ removeWatchedLater: automatic, autoplay: false }))
  }, scenario)
  await installMockPlayback(page)
  await installEngineHook(page, ({ saved, hiddenUnavailable = 0, failRead = false }: Scenario) => {
    const state: Recording = { reads: 0, adds: [], removes: [], fail: false, failRead }
    Reflect.set(window, '__reminders', state)
    const row = (id: string, setVideoId: string) => ({ video: { id, title: 'Sample video', badges: [] }, setVideoId })
    let entries = [row('other', 'unrelated'), ...(saved ? [row('dockvid0001', 'reminder')] : [])]
    return {
      call: ({ method, args, next }) => {
        switch (method) {
          case 'session': return { signedIn: true, name: 'Sample account', handle: '@example', accounts: [] }
          case 'subscribedChannels': return []
          case 'unseenNotificationCount': return 0
          case 'playlists': return { items: [] }
          case 'playlist': {
            if (args[0] !== 'WL') throw new Error('Unexpected playlist')
            state.reads++
            if (state.failRead) throw new Error('Offline')
            return {
              playlist: { id: 'WL', title: 'Watch later', videoCountText: (entries.length + hiddenUnavailable) + ' videos', isEditable: true, canReorder: true },
              items: entries.map((entry, i) => ({ ...entry, index: i + 1 })),
            }
          }
          case 'addToPlaylist': {
            if (args[0] !== 'WL') throw new Error('Unexpected playlist')
            if (state.fail) throw new Error('Offline')
            const [id] = args[1] as string[]
            if (!id) throw new Error('Missing ID')
            state.adds.push(id)
            const slot = 'added-' + state.adds.length
            entries.push(row(id, slot))
            return { id: 'WL', addedSetVideoId: slot }
          }
          case 'removeFromPlaylist': {
            if (args[0] !== 'WL') throw new Error('Unexpected playlist')
            if (state.fail) throw new Error('Offline')
            const [slot] = args[1] as string[]
            if (!slot) throw new Error('Missing slot')
            state.removes.push(slot)
            entries = entries.filter(entry => entry.setVideoId !== slot)
            return { id: 'WL' }
          }
          case 'watch':
          case 'comments':
          case 'openPlayback':
          case 'closePlayback':
          case 'prefetchPlayback':
          case 'warmPlayback':
            return next(...args)
          default: return null
        }
      },
    }
  }, scenario)
  await page.goto('/watch?v=dockvid0001' + suffix)
  const button = page.locator('main button.watch-later')
  await expect(button).toHaveAttribute('aria-pressed', String(scenario.saved), { timeout: 30_000 })
  await expect(button).toBeEnabled()
  return button
}

const finish = async (page: Page, seek = false) => {
  const video = page.locator('main [data-player-root] video').first()
  await expect(video).toHaveJSProperty('duration', 180)
  await video.evaluate((element, seek) => {
    if (seek) element.dispatchEvent(new Event('seeking'))
    Object.defineProperties(element, {
      currentTime: { configurable: true, value: 180 },
      ended: { configurable: true, value: true },
      played: { configurable: true, value: { length: 1, start: () => 0, end: () => 180 } },
    })
    element.dispatchEvent(new Event('ended'))
  }, seek)
}

test('the direct action adds and removes the exact Watch later slot and supports Undo', async ({ page }) => {
  await page.setViewportSize({ width: 1450, height: 900 })
  const button = await open(page, { saved: false, automatic: false })
  await button.press('Enter')
  await expect(button).toHaveAccessibleName('Remove from Watch later')
  await expect(button).toBeFocused()
  await expect(button.getByText('Watch later')).toBeVisible()
  await finish(page)
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await button.click()
  await expect(button).toHaveAccessibleName('Save to Watch later')
  expect(await recording(page)).toMatchObject({ adds: ['dockvid0001'], removes: ['added-1'] })
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  expect((await recording(page)).adds).toHaveLength(2)
})

test('the opt-in action removes a completed reminder once and keeps the saved state on an offline failure', async ({ page }) => {
  const button = await open(page, { saved: true, automatic: true })
  await finish(page)
  await expect(button).toHaveAccessibleName('Save to Watch later')
  expect((await recording(page)).removes).toEqual(['reminder'])
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(button).toHaveAccessibleName('Remove from Watch later')
  await finish(page)
  await page.evaluate(() => { Reflect.get(window, '__reminders').fail = true })
  await button.click()
  await expect(button).toHaveAccessibleName('Retry Watch later')
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => {
    Reflect.get(window, '__reminders').fail = false
    window.dispatchEvent(new Event('online'))
  })
  await expect(button).toHaveAccessibleName('Remove from Watch later')
  expect((await recording(page)).removes).toEqual(['reminder'])
})

test('saves, removes, and undoes Watch later when hidden unavailable videos raise videoCountText, and notifies failed manual retries', async ({ page }) => {
  await page.setViewportSize({ width: 1450, height: 900 })
  const button = await open(page, { saved: false, automatic: false, hiddenUnavailable: 2 })
  await button.click()
  await expect(button).toHaveAccessibleName('Remove from Watch later')
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await button.click()
  await expect(button).toHaveAccessibleName('Save to Watch later')
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Undo', exact: true }).last().click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => {
    const rec = Reflect.get(window, '__reminders') as Recording
    rec.fail = true
    rec.failRead = true
  })
  await button.click()
  await expect(button).toHaveAccessibleName('Retry Watch later')
  await button.click()
  await expect(page.getByText('Could not check Watch later', { exact: true })).toBeVisible()
})

test('a seek or playback inside another playlist leaves the reminder untouched', async ({ page }) => {
  for (const suffix of ['', '&list=another&index=1']) {
    const button = await open(page, { saved: true, automatic: true }, suffix)
    await finish(page, !suffix)
    await button.press('Tab')
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(await recording(page)).toMatchObject({ reads: 1, removes: [] })
  }
})
