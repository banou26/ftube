import type { Page } from '@playwright/test'

type State = 'signed out' | 'locked' | 'signed in'

/** An FKN account of its own, with its files and what is stored on it, which any number of browsers sign in to. */
export const createFknAccount = ({ room = 1_000_000 } = {}) => {
  const files = new Map<string, string>()
  const objects = new Map<string, string>()
  const account = {
    room,
    objects,
    list: () => JSON.parse(files.get('kept/v1/videos.json') ?? 'null') as { videos: { id: string, key: string, bytes: number }[], deleted: Record<string, number> } | null,
    /** Lets an upload end only once this is over. */
    hold: undefined as Promise<void> | undefined,
    /** Gives `page` this account's FKN. Its card is signed in to, and opened, with one click each. */
    use: async (page: Page, state: State = 'signed in') => {
      await page.route('https://*.sdbx.app/**', route => route.abort())
      // the bytes go as base64, since a request does not tell what a blob in it holds
      await page.route('**/fkn-account/**', async (route) => {
        const [, kind, name] = /\/fkn-account\/(files|objects|room)\/?(.*)$/.exec(decodeURIComponent(route.request().url()))!
        if (kind === 'room') return route.fulfill({ json: account.room - [...objects.values()].reduce((sum, data) => sum + data.length * 3 / 4, 0) })
        const kept = kind === 'files' ? files : objects
        const method = route.request().method()
        if (method === 'PUT') {
          if (kind === 'objects') await account.hold
          kept.set(name!, route.request().postData()!)
        }
        if (method === 'DELETE') kept.delete(name!)
        if (method === 'GET' && !kept.has(name!)) return route.fulfill({ status: 404 })
        return route.fulfill({ body: method === 'GET' ? kept.get(name!)! : '' })
      })
      await page.addInitScript((state) => {
        Object.assign(window, { fkn: { state: sessionStorage.getItem('fkn') ?? state } })
      }, state)
      const set = (state: State) => `
        window.fkn.state = '${state}'
        sessionStorage.setItem('fkn', '${state}')
      `
      await page.route(/\/@fkn_lib_account\.js/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `
          const listeners = []
          const tell = () => { for (const listener of listeners) listener({ switched: true }) }
          export const onChange = async listener => (listeners.push(listener), () => {})
          export const info = async () => window.fkn.state === 'signed out' ? null : { id: 'one' }
          export const login = async () => { ${set('locked')}; tell(); return true }
          export const logout = async () => { ${set('signed out')}; tell() }
        `,
      }))
      await page.route(/\/@fkn_lib_cloud_fs\.js/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `
          const missing = new Error('not found')
          export const availability = async () => window.fkn.state === 'signed out' ? 'disconnected' : 'connected'
          export const encryption = async () => ({ unlocked: window.fkn.state === 'signed in', enrolled: true })
          export const unlock = async () => { ${set('signed in')}; return true }
          export const quota = async () => ({ remaining: await (await fetch('/fkn-account/room')).json() })
          export const isNotFound = error => error === missing
          export const isConflict = () => false
          export const readFileSealed = async () => { throw missing }
          export const promises = {
            readFile: async path => {
              // the lists that are gzipped are not kept here
              const answer = path.endsWith('.gz') ? undefined : await fetch('/fkn-account/files/' + path)
              if (!answer?.ok) throw missing
              return answer.text()
            },
            writeFile: async (path, data) => {
              if (typeof data === 'string') await fetch('/fkn-account/files/' + path, { method: 'PUT', body: data })
            },
          }
        `,
      }))
      await page.route(/\/@fkn_lib_storage\.js/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `
          const refused = code => Object.assign(new Error('storage: its own words'), { code })
          const nameOf = url => 'objects/' + url.split('/').at(-1)
          export const put = async (data, { signal, onProgress } = {}) => {
            const bytes = new Uint8Array(await data.arrayBuffer())
            if (bytes.length > await (await fetch('/fkn-account/room')).json()) throw refused('quota')
            const url = 'https://cdn.fkn.app/' + crypto.randomUUID()
            onProgress({ loaded: Math.round(bytes.length / 2), total: bytes.length })
            await fetch('/fkn-account/' + nameOf(url), { method: 'PUT', body: bytes.toBase64(), signal })
            onProgress({ loaded: bytes.length, total: bytes.length })
            return { url, key: 'key of ' + url, size: bytes.length, status: 'ready', created: Date.now() }
          }
          export const get = async (url, key) => {
            const answer = await fetch('/fkn-account/' + nameOf(url))
            if (!answer.ok) throw refused('not-found')
            if (key !== 'key of ' + url) throw refused('integrity')
            return new Blob([Uint8Array.fromBase64(await answer.text())])
          }
          const remove = async url => { await fetch('/fkn-account/' + nameOf(url), { method: 'DELETE' }) }
          export { remove as delete }
        `,
      }))
    },
  }
  return account
}
