import type { Page } from '@playwright/test'

import { gzipSync } from 'node:zlib'

/** Opens the page as somebody signed in to FKN, with these lists on the account. Signing out of FKN works. */
export const signInToFkn = async (page: Page, lists: Record<string, unknown>) => {
  const files = Object.entries(lists).map(([path, list]) => [path, [...gzipSync(JSON.stringify(list))]])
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
      const missing = new Error()
      const files = window.cloudFiles = new Map(${JSON.stringify(files)}.map(([path, bytes]) => [path, new Uint8Array(bytes)]))
      export const availability = async () => window.disconnected ? 'disconnected' : 'connected'
      export const encryption = async () => ({ unlocked: true, enrolled: true })
      export const isNotFound = error => error === missing
      export const isConflict = () => false
      export const readFileSealed = async () => { throw missing }
      export const promises = {
        readFile: async path => files.get(path) ?? Promise.reject(missing),
        writeFile: async (path, data) => void files.set(path, data),
      }
    `,
  }))
}

/** The list that the account has at `path` now. */
export const onAccount = <List>(page: Page, path: string) => page.evaluate(async (path) => {
  const packed = (Reflect.get(window, 'cloudFiles') as Map<string, Uint8Array<ArrayBuffer>>).get(path)!
  return JSON.parse(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).text()) as List
}, path)
