import type { Page } from '@playwright/test'

import { hideFknNotice } from './test'

/** Opens a page of the real app on the answers of fixtures/search-answers-engine.ts, away from the network. */
export const openAnswers = async (page: Page, path: string) => {
  await hideFknNotice(page)
  await page.route('https://**', route => route.abort())
  await page.route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: "export { startLocalEngine } from '/tests/browser/fixtures/search-answers-engine.ts'",
  }))
  await page.goto(path)
}
