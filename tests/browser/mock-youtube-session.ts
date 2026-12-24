import type { Page } from '@playwright/test'

import { hideFknNotice } from './test'

/**
 * Without a network, FKN's page and YouTube's account answer from fixtures/youtube-session.ts. The session that FKN kept
 * is what `test-jar` in the page's sessionStorage says, for example `partial` while it still comes back, or `unread` while
 * its cookies cannot be read.
 */
export const installYouTubeSession = async (page: Page) => {
  await hideFknNotice(page)
  await page.context().route('https://**', route => route.abort())
  await page.context().route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route(/\/src\/engine\/platform\.ts(?:\?t=\d+)?$/, route => route.fulfill({
    contentType: 'text/javascript',
    body: `export * from '/src/engine/platform.ts?original'
           export { waitForBroker } from '/tests/browser/fixtures/youtube-session.ts'`,
  }))
}
