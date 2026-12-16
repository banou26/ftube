import type { ComponentChildren } from 'preact'
import type { InboxFilters } from './filters'

import { createContext } from 'preact'
import { useContext, useEffect, useState } from 'preact/hooks'

import { useSession } from '../session'
import { inboxStorageKey, readInboxFilters, toggleInboxType, writeInboxFilters } from './filters'

type Snapshot = { viewer: string, key?: string, filters: InboxFilters }
type Preferences = {
  filters: InboxFilters
  toggle: (channel: string, type: Parameters<typeof toggleInboxType>[2]) => void
}
const Context = createContext<Preferences | undefined>(undefined)

export const useInboxPreferences = () => useContext(Context)

/** Share one account-scoped filter snapshot across the header and every channel bell. */
export const InboxPreferences = ({ children }: { children: ComponentChildren }) => {
  const session = useSession()
  const selected = session.accounts.find(account => account.selected)
  const identity = selected?.brandPageId || selected?.handle || session.handle
  const viewer = session.ready && session.signedIn ? JSON.stringify([identity, selected?.authUser]) : undefined
  const [snapshot, setSnapshot] = useState<Snapshot>()

  useEffect(() => {
    if (!viewer) {
      setSnapshot(undefined)
      return
    }
    let current = true
    let key: string | undefined
    const load = () => {
      if (current) setSnapshot({ viewer, key, filters: readInboxFilters(key) })
    }
    // A sign-in slot alone is not a stable identity across sign-outs.
    if (identity) void inboxStorageKey(viewer).then(value => { key = value }).catch(() => {}).then(load)
    else load()
    const onStorage = (event: StorageEvent) => {
      if (key && (event.key === key || event.key === null)) load()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      current = false
      window.removeEventListener('storage', onStorage)
    }
  }, [viewer, identity])

  const preferences: Preferences | undefined = snapshot && snapshot.viewer === viewer
    ? {
      filters: snapshot.filters,
      toggle: (channel, type) => {
        const filters = toggleInboxType(snapshot.filters, channel, type)
        writeInboxFilters(filters, snapshot.key)
        setSnapshot({ ...snapshot, filters })
      },
    }
    : undefined
  return <Context.Provider value={preferences}>{children}</Context.Provider>
}
