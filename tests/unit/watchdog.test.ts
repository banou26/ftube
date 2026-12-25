/// <reference types="vite/client" />
import { expect, it, vi } from 'vite-plus/test'

import WatchdogReporter from '../browser/watchdog-reporter'

// raw text through vite, since vite.config.ts shims node:fs to an empty module under vp test
const specs = import.meta.glob<string>('../browser/*.spec.ts', { query: '?raw', import: 'default', eager: true })

// A check that goes missing leaves the watchdog green. YouTube stops a video after a minute in a browser that says it is
// automated, and without @youtube a check would hold up a release on the day that YouTube changes.
it('the watchdog looks for a search, captions, a channel, a Short, comments and a video, in a plain browser', () => {
  const found = Object.entries(specs).flatMap(([file, text]) =>
    [...text.matchAll(/^plainTest\(.+, \{ tag: \['@youtube', '@watchdog'\] \}/gm)].map(() => file.replace('../browser/', '')))
  expect(found).toEqual(['browsing.spec.ts', 'captions.spec.ts', 'channel-routes.spec.ts', 'shorts.spec.ts', 'watch-page.spec.ts', 'watch-player.spec.ts'])
})

it('the watchdog says in one line what failed, and nothing of the rest', () => {
  const said = vi.spyOn(console, 'log').mockImplementation(() => {})
  const reporter = new WatchdogReporter()
  reporter.onTestEnd({ title: 'a Short plays' }, { error: { message: 'Error: the Short did not play\n\nexpect(received).toBeGreaterThan(expected)' } })
  reporter.onTestEnd({ title: 'a search answers with videos' }, {})
  expect(said.mock.calls).toEqual([['\n::error title=watchdog::a Short plays: the Short did not play']])
  said.mockRestore()
})
