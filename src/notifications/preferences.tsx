import type { ComponentChildren } from 'preact'
import type { InboxFilters, InboxType } from './filters'

import { createContext } from 'preact'
import { useContext, useEffect, useState } from 'preact/hooks'

import { atHandle, useSession } from '../session'
import { inboxStorageKey, readInboxFilters, subscribeInboxFilters, switchInboxType, writeInboxFilters } from './filters'

type Snapshot = { viewer: string, key?: string, filters: InboxFilters, refused?: boolean }
type Preferences = {
  filters: InboxFilters
  toggle: (channel: string, type: InboxType) => void
}
const Context = createContext<Preferences | undefined>(undefined)

export const useInboxPreferences = () => useContext(Context)

/** Share one account-scoped filter snapshot across the header and every channel bell. */
export const InboxPreferences = ({ children }: { children: ComponentChildren }) => {
  const session = useSession()
  const selected = session.accounts.find(account => account.selected)
  const rawHandle = selected?.handle || session.handle
  const rawIdentity = selected?.brandPageId || rawHandle
  const canonicalIdentity = selected?.brandPageId
    ? `brand:${selected.brandPageId}`
    : rawHandle
      ? `handle:${atHandle(rawHandle).toLowerCase()}`
      : undefined
  const legacyViewer = rawIdentity ? JSON.stringify([rawIdentity, selected?.authUser]) : undefined
  const viewer = session.ready && session.signedIn ? (canonicalIdentity ?? legacyViewer ?? '') : undefined
  const [snapshot, setSnapshot] = useState<Snapshot>()

  useEffect(() => {
    if (viewer === undefined) {
      setSnapshot(undefined)
      return
    }
    let current = true
    let key: string | undefined
    const load = () => {
      if (current) setSnapshot({ viewer, key, filters: readInboxFilters(key) })
    }
    // A sign-in slot alone is not a stable identity across sign-outs or devices.
    if (canonicalIdentity) {
      void (async () => {
        const canonicalKey = await inboxStorageKey(canonicalIdentity)
        if (readInboxFilters(canonicalKey).size === 0 && legacyViewer && legacyViewer !== canonicalIdentity) {
          const legacyKey = await inboxStorageKey(legacyViewer)
          if (legacyKey !== canonicalKey) {
            const legacy = readInboxFilters(legacyKey)
            if (legacy.size > 0) {
              writeInboxFilters(legacy, canonicalKey)
              writeInboxFilters(new Map(), legacyKey, false)
            }
          }
        }
        key = canonicalKey
      })().catch(() => {}).then(load)
    } else {
      load()
    }
    const onStorage = (event: StorageEvent) => {
      if (key && (event.key === key || event.key === null)) load()
    }
    const offInbox = subscribeInboxFilters(load)
    window.addEventListener('storage', onStorage)
    return () => {
      current = false
      offInbox()
      window.removeEventListener('storage', onStorage)
    }
  }, [viewer, canonicalIdentity, legacyViewer])

  const preferences: Preferences | undefined = snapshot && snapshot.viewer === viewer
    ? {
      filters: snapshot.filters,
      toggle: (channel, type) => {
        // another tab may have set one that this one has not heard of, unless the browser refused to save the last one here
        const now = snapshot.key && !snapshot.refused ? readInboxFilters(snapshot.key, snapshot.filters) : snapshot.filters
        const filters = switchInboxType(now, snapshot.filters, channel, type)
        const refused = !writeInboxFilters(filters, snapshot.key)
        setSnapshot({ ...snapshot, filters, refused })
      },
    }
    : undefined
  return <Context.Provider value={preferences}>{children}</Context.Provider>
}
