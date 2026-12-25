import { useEffect, useState } from 'preact/hooks'

/** When each deleted item went, by id, so a copy of it elsewhere does not bring it back. */
export type Deleted = Record<string, number>

/**
 * What ties a list to the FKN account. `file` is the account file it was last merged with, and `account` FKN's ID of whose
 * it is, which it can have before any merge. A list with neither is this browser's own.
 */
export type AccountLink = { file?: string, account?: string, deleted: Deleted }

const isName = (value: unknown): value is string => typeof value === 'string' && value !== ''

export const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
export const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

export const coerceLink = (value: unknown): AccountLink => {
  const { file, account, deleted } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const kept: Deleted = {}
  if (deleted && typeof deleted === 'object') {
    for (const [id, at] of Object.entries(deleted)) if (typeof at === 'number' && Number.isFinite(at)) kept[id] = at
  }
  return { ...(isName(file) ? { file } : {}), ...(isName(account) ? { account } : {}), deleted: kept }
}

const full = Promise.withResolvers<void>()

/** Settles once the browser has no room for a value: what a person does from then on is gone at the next visit. */
export const storageFull = full.promise

/** For a store of its own that could not write: a storage that cannot even be reached is blocked, not full. */
export const noteFull = () => {
  if (browserStorage()) full.resolve()
}

/** The time of an edit: later than the copy it replaces whatever this clock says, or a slow clock's edit would lose to the one before it. */
export const stamp = (after = 0) => Math.max(Date.now(), after + 1)

/**
 * A value kept in `storage` under `keys`, with every change, this tab's or another tab's (the `storage` event on
 * `events`), told to subscribers. Without storage, or once it refused a write, it lives in memory only and
 * `persists()` says false.
 */
export const createKept = <Value extends object>({ keys, read, write, onSave }: {
  keys: readonly string[]
  /** The value out of what is under each key: null for nothing, undefined for what is not JSON. */
  read: (stored: unknown[]) => Value
  /** What goes under each key. Other tabs hear of them one by one, in this order. */
  write: (value: Value) => unknown[]
  onSave?: (before: Value, after: Value) => void
}, storage?: Storage, events?: EventTarget) => {
  const stored = () => keys.map((key): unknown => {
    try {
      return JSON.parse(storage?.getItem(key) ?? 'null')
    } catch {
      return undefined
    }
  })

  // read on the first use: a long list costs time that a page which never asks for it should not spend
  let value: Value | undefined
  let persists = storage !== undefined
  const listeners = new Set<() => void>()
  const edits = new Set<() => void>()
  const add = (set: Set<() => void>) => (listener: () => void) => {
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }
  const publish = () => {
    for (const listener of listeners) listener()
  }

  const get = () => value ??= read(stored())
  const save = (next: Value) => {
    const before = get()
    value = next
    try {
      write(next).forEach((part, index) => storage?.setItem(keys[index]!, JSON.stringify(part)))
    } catch {
      // the value in memory still stands, until the page is closed
      persists = false
      full.resolve()
    }
    onSave?.(before, next)
    publish()
  }

  events?.addEventListener('storage', (event) => {
    const { key } = event as StorageEvent
    // a null key is the other tab clearing the whole storage
    if (key !== null && !keys.includes(key)) return
    value = undefined
    publish()
  })

  return {
    get,
    /** What any tab last saved, which every edit starts from: this tab may not have heard of the last one. */
    latest: () => {
      const now = stored()
      // a storage that cannot be read now is not one without a value
      if (persists && !now.includes(undefined)) value = read(now)
      return get()
    },
    save,
    /** Saves `change`, and tells the sync to carry it to the account now. */
    edit: (change: Partial<Value>) => {
      save({ ...get(), ...change })
      for (const listener of edits) listener()
    },
    /** Told after every edit made in this tab. */
    onEdit: add(edits),
    subscribe: add(listeners),
    persists: () => persists,
    /** The value as storage has it, so that another tab's change is in it. */
    snapshot: () => read(stored()),
  }
}

export type KeptValue<Value extends object> = ReturnType<typeof createKept<Value>>

/** `get()` of something kept, again after every change of it. */
export const useKept = <T,>({ subscribe }: { subscribe: (listener: () => void) => () => void }, get: () => T) => {
  const [value, setValue] = useState(get)
  useEffect(() => {
    const refresh = () => setValue(get)
    refresh()
    return subscribe(refresh)
  }, [])
  return value
}

export const browserStorage = () => {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}
