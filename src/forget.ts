import { FKN_BOUND_MS, within } from './account/sync'
import { readSignedIn } from './engine/signed-in'
import { fknLib, getGroupSyncStatus, readFkn, signOutOfFkn } from './groups/sync-live'
import { removeAllKept } from './offline/files'
import { isSandboxHostname } from './origins'
import { hasSettingsLink } from './settings-sync'
import { endSignIn, forgetInEveryTab } from './sign-in'

const DATABASES = ['youtubei.js', 'yt-client-history', 'ftube-backgrounds']

/** It stays, without a record: youtubei.js never closes its own, and to delete that would hold up every page that opens it next. */
const emptyDatabase = async (name: string) => {
  const opening = indexedDB.open(name)
  // it is not there, and youtubei.js could not use one made here
  opening.onupgradeneeded = () => opening.transaction?.abort()
  await new Promise((resolve, reject) => {
    opening.onsuccess = resolve
    opening.onerror = reject
  })
  for (const store of opening.result.objectStoreNames) {
    const emptying = opening.result.transaction(store, 'readwrite')
    emptying.objectStore(store).clear()
    await new Promise((resolve, reject) => {
      emptying.oncomplete = resolve
      emptying.onabort = reject
    })
  }
  opening.result.close()
}

const forget = async () => {
  await Promise.allSettled([
    removeAllKept(),
    // in its own window FKN serves FTube with a service worker and a cache of its own
    isSandboxHostname(location.hostname) ? undefined
      : navigator.serviceWorker?.getRegistrations().then(workers => Promise.all(workers.map(worker => worker.unregister()))),
    caches.keys().then(names => Promise.all(names.filter(name => !name.startsWith('sdbx-')).map(name => caches.delete(name)))),
  ])
  // last, for what another tab wrote until it heard of this
  await Promise.allSettled(DATABASES.map(emptyDatabase))
  localStorage.clear()
}

const knownToFkn = () => hasSettingsLink(localStorage) || ['locked', 'synced', 'error'].includes(getGroupSyncStatus().state)

/** Whether somebody is signed in to YouTube or FKN, as far as this page knows. */
export const signedInAnywhere = () => readSignedIn() || knownToFkn()

const leaveFkn = async () => {
  const known = knownToFkn()
  const fkn = await within(FKN_BOUND_MS, () => fknLib().then(readFkn), () => undefined)
  if (fkn?.signedIn) await signOutOfFkn(fkn.lib)
  else if (!fkn && known) throw new Error('FKN did not answer')
}

/**
 * Deletes all that FTube keeps in this browser, in every tab, and opens the start page. First it signs out of FKN and of
 * YouTube, or the next page would bring it back. Answers which of them it could not sign out of: then nothing is deleted.
 */
export const deleteEverything = async () => {
  try {
    await leaveFkn()
  } catch {
    return 'FKN'
  }
  try {
    if (readSignedIn()) await endSignIn()
  } catch {
    return 'YouTube'
  }
  await forgetInEveryTab(forget)
}
