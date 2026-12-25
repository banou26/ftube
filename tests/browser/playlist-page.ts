import type { Page } from '@playwright/test'
import type { PlaylistCalls, PlaylistScenario } from './fixtures/playlist-engine'

import { hideFknNotice } from './test'

export const openFixture = async (page: Page, target = '/playlist?list=PL-demo', options: PlaylistScenario = {}) => {
  await hideFknNotice(page)
  await page.route('https://**', route => route.abort())
  await page.route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: "export { startLocalEngine } from '/tests/browser/fixtures/playlist-engine.ts'",
  }))
  await page.addInitScript(scenario => Object.assign(window, { playlistScenario: scenario }), options)
  await page.goto(target)
  return page.locator('main')
}

/** What the stand-in engine was asked. FTube's own playlists are drawn before it has started. */
export const calls = async (page: Page) => {
  await page.waitForFunction(() => 'playlistFixture' in window)
  return page.evaluate(() => (window as unknown as { playlistFixture: { calls: PlaylistCalls } }).playlistFixture.calls)
}
