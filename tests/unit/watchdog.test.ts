/// <reference types="vite/client" />
import type { Locator } from '@playwright/test'

import { expect, it, vi } from 'vite-plus/test'

import { checkPlayback } from '../browser/watchdog-playback'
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

it('logs only playback facts on failure and preserves the assertion even if the page closed', async () => {
  const said = vi.spyOn(console, 'log').mockImplementation(() => {})
  const failure = new Error('playback did not start')
  const fail = async () => { throw failure }
  const video = { currentTime: 0, readyState: 0, paused: true, error: { code: 2, message: 'private' }, checkVisibility: () => true, src: 'private' }
  const notice = {
    getAttribute: (attribute: string) => attribute === 'data-playability-status' ? 'LOGIN_REQUIRED' : 'private',
    querySelectorAll: () => [{ textContent: 'Retry' }, { textContent: 'private' }],
  }
  const root = {
    hasAttribute: (attribute: string) => attribute === 'data-short-id',
    querySelector: (selector: string) => selector === 'video' ? video : notice,
  }
  const evaluateAll = vi.fn(async (read: (nodes: unknown[]) => unknown) => read([root]))
  const player = { evaluateAll } as unknown as Locator
  try {
    await checkPlayback(player, async () => {})
    expect(evaluateAll).not.toHaveBeenCalled()
    expect(said).not.toHaveBeenCalled()
    await expect(checkPlayback(player, fail)).rejects.toBe(failure)
    expect(said).toHaveBeenCalledOnce()
    expect(JSON.parse(said.mock.calls[0]![1])).toEqual({
      player: 'short', loginRequired: true, signIn: false, retry: true,
      video: { currentTime: 0, readyState: 0, paused: true, visible: true, error: 2 },
    })
    evaluateAll.mockRejectedValueOnce(new Error('private'))
    await expect(checkPlayback(player, fail)).rejects.toBe(failure)
    expect(JSON.stringify(said.mock.calls)).not.toContain('private')
  } finally {
    said.mockRestore()
  }
})
