import { storage } from '@banou/ponyfill'
import { afterEach, expect, it, vi } from 'vite-plus/test'

import { canKeep, removeKept } from '../../../src/offline/files'
import { keptVideos } from '../../../src/offline/store'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('offers to keep a video where a page can write files and hold a lock, but on no iPhone or iPad', () => {
  vi.stubGlobal('FileSystemFileHandle', class { createWritable() {} })
  const mac = { locks: {}, standalone: false, maxTouchPoints: 0 }
  for (const [navigator, offered] of [
    [{ locks: {}, maxTouchPoints: 10 }, true], [mac, true], [{ ...mac, maxTouchPoints: 5 }, false], [{ maxTouchPoints: 0 }, false],
  ] as const) {
    vi.stubGlobal('navigator', navigator)
    expect(canKeep()).toBe(offered)
  }
  vi.stubGlobal('navigator', mac)
  vi.stubGlobal('FileSystemFileHandle', class {})
  expect(canKeep()).toBe(false)
})

it('takes a video off the list where the browser refuses its folder', async () => {
  const root = { getDirectoryHandle: () => Promise.reject(new DOMException('Refused', 'SecurityError')) }
  vi.spyOn(storage, 'getDirectory').mockResolvedValue(root as unknown as FileSystemDirectoryHandle)
  keptVideos.add({ id: 'a', title: 'A', bytes: 1, keptAt: 1 })
  await removeKept('a')
  expect(keptVideos.all()).toEqual([])
})
