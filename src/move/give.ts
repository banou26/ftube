import type { ImportedHistory } from '../history/browser-history'
import type { Kept } from './join'

import { deleteImportedHistory, readImportedHistory } from '../history/store'
import { openFiles, removeKept } from '../offline/files'
import { KEPT_KEY, keptVideos } from '../offline/store'
import { FTUBE_ORIGIN } from '../origins'
import { preferences } from '../preferences'
import { deleteBackgroundImage, readBackgroundImageBytes } from '../theme/background-storage'

/*
 * youtube.fkn.app, FTube's other address until December 2026. A browser that kept something there gives it to a page of
 * ftube.fkn.app (take.ts), and goes on there.
 */

/** One message: all that this browser kept but the videos, or one of those with its files. */
export type Given =
  | Kept & { imported?: ImportedHistory, pictures: { id: string, bytes: Uint8Array, name: string }[] }
  | { video: string, files: File[] }

const PATIENCE_MS = 8_000

/*
 * In Safari a frame of another address has a storage of its own, even on the same site, and stores there without an error
 * (iOS 26.5, 2026-12-25). Playwright's WebKit does not, so no test there shows it. A window has the real one, and opens
 * only on a press.
 */
const inWindow = navigator.vendor.startsWith('Apple')

const path = location.hash.slice(1)
// a path alone, or a made-up link would lead anywhere
const next = FTUBE_ORIGIN + (path.startsWith('/') ? path : '/')

let taker: Window | null

const openTaker = () => new Promise<void>((resolve, reject) => {
  const url = `${FTUBE_ORIGIN}/__yt_engine__/take`
  if (inWindow) taker = open(url)
  else {
    const frame = document.createElement('iframe')
    frame.hidden = true
    frame.src = url
    document.body.append(frame)
    taker = frame.contentWindow
  }
  addEventListener('message', ({ origin, source }) => { if (origin === FTUBE_ORIGIN && source === taker) resolve() })
  setTimeout(() => reject(new Error(`${FTUBE_ORIGIN} did not open`)), taker ? PATIENCE_MS : 0)
})

/** Ends once ftube.fkn.app has stored it. */
const give = (given: Given) => new Promise<void>((resolve, reject) => {
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = ({ data: failed }) => failed ? reject(new Error(failed)) : resolve()
  taker!.postMessage(given, FTUBE_ORIGIN, [port2])
})

const giveAll = async () => {
  await openTaker()
  const items: Record<string, string> = { ...localStorage }
  // the device's own beside an account's
  const imageIds = new Set(Object.values(items).flatMap(value => [...value.matchAll(/"imageId":"([\w-]+)"/g)].map(([, id]) => id!)))
  const pictures = await Promise.all([...imageIds].map(async id => ({ id, ...await readBackgroundImageBytes(id) })))
  await give({
    items,
    settings: preferences(),
    imported: await readImportedHistory(),
    pictures: pictures.filter((picture): picture is typeof picture & { bytes: Uint8Array, name: string } => 'bytes' in picture),
  })
  for (const key of Object.keys(items)) if (key !== KEPT_KEY) localStorage.removeItem(key)
  await Promise.all([deleteImportedHistory(), ...[...imageIds].map(deleteBackgroundImage)])

  const videos = keptVideos.all()
  for (const [index, { id }] of videos.entries()) {
    document.querySelector('p')!.textContent = `Moving your videos, ${index + 1} of ${videos.length}`
    await give({ video: id, files: await openFiles(id) })
    await removeKept(id)
  }
  localStorage.clear()
}

const move = async () => {
  // what did not arrive stays, and goes with the next visit
  await giveAll().catch(error => console.warn('FTube: not everything is at ftube.fkn.app yet', error))
  // the old service worker and its copy of the app. A private window can refuse to name them
  await Promise.allSettled([
    navigator.serviceWorker?.getRegistrations().then(workers => Promise.all(workers.map(worker => worker.unregister()))),
    caches.keys().then(names => Promise.all(names.map(name => caches.delete(name)))),
  ])
  if (inWindow) taker?.close()
  location.replace(next)
}

const link = document.querySelector('a')!
link.href = next
if (inWindow) {
  document.body.className = 'press'
  link.onclick = () => {
    void move()
    return false
  }
} else void move()
