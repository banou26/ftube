import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { chromium } from '@playwright/test'

const NIX_CHROME_PATH = '/etc/profiles/per-user/banou/bin/google-chrome'

const CACHE_BINARY_PATHS = [
  'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  'chrome-linux64/chrome',
  'chrome-linux/chrome',
]

const cachedChromiumBinary = (expectedPath: string): { path: string, revision: number } | undefined => {
  const cacheDir = process.env.PLAYWRIGHT_BROWSERS_PATH
    || join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright')
  if (!existsSync(cacheDir)) return undefined

  const expectedMatch = /chromium(?:_headless_shell)?-(\d+)/.exec(expectedPath)
  const expectedRevision = expectedMatch ? Number(expectedMatch[1]) : undefined
  const candidates: { path: string, revision: number }[] = []

  for (const entry of readdirSync(cacheDir)) {
    const match = /^chromium-(\d+)$/.exec(entry)
    if (!match) continue
    const revision = Number(match[1])
    for (const rel of CACHE_BINARY_PATHS) {
      const candidate = join(cacheDir, entry, rel)
      if (existsSync(candidate)) {
        candidates.push({ path: candidate, revision })
        break
      }
    }
  }

  candidates.sort((a, b) => {
    if (expectedRevision === undefined) return b.revision - a.revision
    const aNewer = a.revision >= expectedRevision
    const bNewer = b.revision >= expectedRevision
    if (aNewer !== bNewer) return aNewer ? -1 : 1
    return aNewer ? a.revision - b.revision : b.revision - a.revision
  })
  return candidates[0]
}

/** Returns Chromium launch options compatible with unpacked extensions on Linux and macOS. */
export function extensionChromiumOptions() {
  if (process.env.CHROMIUM_BIN) {
    return { executablePath: process.env.CHROMIUM_BIN }
  }
  if (existsSync(NIX_CHROME_PATH)) {
    return { executablePath: NIX_CHROME_PATH }
  }
  let expectedPath = ''
  try {
    expectedPath = chromium.executablePath()
  } catch {
    expectedPath = ''
  }
  const best = cachedChromiumBinary(expectedPath)
  const expectedMatch = /chromium(?:_headless_shell)?-(\d+)/.exec(expectedPath)
  const expectedRevision = expectedMatch ? Number(expectedMatch[1]) : undefined
  if (best && expectedRevision !== undefined && best.revision === expectedRevision) {
    return { channel: 'chromium' as const }
  }
  if (best) {
    return { executablePath: best.path }
  }
  return { channel: 'chromium' as const }
}
