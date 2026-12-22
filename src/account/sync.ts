import type { AccountLink, Deleted } from './kept'

import { E2E_RETIRED_FORMAT_MESSAGE, E2E_STALE_EPOCH_MESSAGE } from '@fkn/lib/messages'

// sealed under a key the account has since reset, or in an envelope the lib no longer opens: no read ever opens it
// again. An integrity failure is not one of them, so that file is never written over.
const GONE_FOR_GOOD = [E2E_STALE_EPOCH_MESSAGE, E2E_RETIRED_FORMAT_MESSAGE].map(message => message.split(': ')[0]!)

const goneForGood = (error: unknown) =>
  error instanceof Error && GONE_FOR_GOOD.some(code => error.message.startsWith(code))

/**
 * Runs `work()` in this synchronous step, so @fkn/lib pins the call to the account the caller just checked. Past
 * `ms`, or on a throw, it answers `orElse()` when given, and otherwise rejects.
 */
export const within = <T>(ms: number, work: () => Promise<T>, orElse?: () => T): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => orElse ? resolve(orElse()) : reject(new Error('FKN did not answer')), ms)
    new Promise<T>(called => called(work())).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        if (orElse) resolve(orElse())
        else reject(error)
      },
    )
  })

/** How long any FKN call may take before it counts as no answer. */
export const FKN_BOUND_MS = 8_000

/** Outcome emitted after a sync step finishes, pauses on auth/lock, or fails. */
export type SyncOutcome = 'unknown' | 'signed-out' | 'locked' | 'synced' | 'error'

/** FKN storage as the sync calls it, unbounded: accountSync bounds each call. */
export type Cloud = {
  availability: () => Promise<'connected' | 'disconnected' | 'unknown'>
  /** FKN's ID for the account signed in, locked or not. Undefined says that it is not known now, never that it is another. */
  account: () => Promise<string | undefined>
  /** Whether this browser holds the key the account's files are sealed with. Raises nothing. */
  unlocked: () => Promise<boolean>
  /** The file, or null when the account has none. */
  read: (path: string) => Promise<string | Uint8Array | null>
  write: (path: string, data: string | Uint8Array) => Promise<void>
}

export type AccountList = { deleted: Deleted }
type Tied<List extends AccountList> = List & Omit<AccountLink, 'deleted'>

/** A list that one file of the account holds, which FKN seals in this browser before it is stored. */
export type AccountFile<List extends AccountList> = {
  path: string
  /** Where older builds keep it: read once, when there is nothing at `path`, and left as it is for them. */
  oldPath?: string
  none: List
  /** The list out of the file's JSON. */
  parse: (value: Record<string, unknown>) => List
  /** One list out of two, the same whichever browser does it. */
  merge: (theirs: List, ours: List) => List
  /** The file's text as it is stored, and back. */
  pack?: (text: string) => Promise<Uint8Array>
  unpack?: (data: Uint8Array) => Promise<string>
}

/** The list as this browser keeps it. */
export type ListStore<List extends AccountList> = {
  persists: () => boolean
  /** The list as storage has it, so that another tab's change is in it. */
  snapshot: () => Tied<List>
  /** Keeps what a step settled on, without counting it as an edit. */
  settle: (list: Tied<List>) => void
  onEdit: (listener: () => void) => unknown
}

/** Keeps an account file gzipped, since FKN stores the sealed bytes as they are. */
export const GZIPPED = {
  pack: async (text: string) =>
    new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()),
  unpack: (data: Uint8Array) =>
    new Response(new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('gzip'))).text(),
}

/** The file's JSON. `file` is a random id minted with it, so a browser can tell another account's list from this one's. */
type Named<List extends AccountList> = List & { file: string }

const unreadable = (path: string) => new Error(`the account's ${path} is not one this build reads`)

/** Throws on a file this build cannot read, never with JSON.parse's own message, which quotes the decrypted text. */
export const parseAccountFile = <List extends AccountList>({ path, parse }: Pick<AccountFile<List>, 'path' | 'parse'>, text: string): Named<List> => {
  let value: Record<string, unknown> | null
  try {
    value = JSON.parse(text) as Record<string, unknown> | null
  } catch {
    throw unreadable(path)
  }
  if (typeof value?.file !== 'string' || !value.file) throw unreadable(path)
  return { file: value.file, ...parse(value) }
}

/** The later deletion of each id in either copy. */
export const mergeDeleted = (theirs: Deleted, ours: Deleted): Deleted => {
  const deleted = { ...theirs }
  for (const [id, at] of Object.entries(ours)) deleted[id] = Math.max(deleted[id] ?? 0, at)
  return deleted
}

/** Per item the later `updatedAt` wins, `theirs` on a tie, and a deletion wins over a copy not edited after it. */
export const mergeById = <Item extends { id: string, updatedAt: number }>(theirs: Item[], ours: Item[], deleted: Deleted) => {
  const byId = new Map<string, Item>()
  for (const item of [...theirs, ...ours]) {
    const kept = byId.get(item.id)
    if (!kept || item.updatedAt > kept.updatedAt) byId.set(item.id, item)
  }
  return [...byId.values()].filter(item => !(item.id in deleted) || item.updatedAt > deleted[item.id]!)
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Keeps the list in `store` in step with its file on the FKN account signed in.
 *
 * Signed out of FKN, the list is this browser's own. Once the account's file can be read, it is merged into it, and
 * from then on the list is the account's. Signing out of FKN takes the account's list out of this browser. Another
 * account's list is never merged into this one: it leaves as soon as FKN names somebody else, and what is added from then
 * on waits for that account's file to open. Without an ID, only the file tells whose a list is. A step that heard of an
 * account change keeps nothing, and one that found the list changed under it leaves it to the next step.
 */
export const accountSync = <List extends AccountList>({
  file: { path, oldPath, none, parse, merge, pack, unpack }, store, cloud, onAccountChange, lock, onStatus,
  newId = () => crypto.randomUUID(), boundMs = FKN_BOUND_MS,
}: {
  file: AccountFile<List>
  store: ListStore<List>
  cloud: Cloud
  /** `account.onChange` of the @fkn/lib realm `cloud` calls. */
  onAccountChange: (listener: (change?: { switched: boolean }) => void) => unknown
  /** One step at a time across every tab of the origin. Runs `work` after it returns, or only one step ever runs. */
  lock: (work: () => Promise<void>) => Promise<void>
  onStatus?: (outcome: SyncOutcome) => void
  newId?: () => string
  boundMs?: number
}) => {
  const textOf = async (data: string | Uint8Array) =>
    typeof data === 'string' ? data : unpack ? unpack(data) : new TextDecoder().decode(data)

  let generation = 0
  // the file this page created, and the account it was created in
  let minted: { file: string, generation: number } | undefined

  const step = async () => {
    const began = generation
    // without storage the snapshot cannot see this tab's edits, and settling would undo them, so a step also stops
    // once storage refused a write, even one made while the step waited on FKN
    const current = () => generation === began && store.persists()
    if (!current()) return

    // FKN not answering reads as "could not tell", never as a sign out
    const availability = await within(boundMs, cloud.availability, () => 'unknown' as const)
    if (availability === 'unknown') {
      if (current()) onStatus?.('unknown')
      return
    }
    if (!current()) return
    if (availability === 'disconnected') {
      const left = store.snapshot()
      const ofAccount = left.file || left.account
      // the account's list leaves with it, and deletions only matter while there is an account copy to merge
      if (ofAccount || Object.keys(left.deleted).length > 0) store.settle(ofAccount ? none : { ...left, deleted: {} })
      onStatus?.('signed-out')
      return
    }

    // a sealed read with no key held raises FKN's card, which only a click may do
    const [account, unlocked] = await Promise.all([
      within(boundMs, cloud.account, () => undefined),
      within(boundMs, cloud.unlocked, () => undefined),
    ])
    if (!current()) return
    const found = store.snapshot()
    if (account && found.account && found.account !== account) store.settle({ ...none, account })
    if (unlocked !== true) {
      onStatus?.(unlocked === false ? 'locked' : 'unknown')
      return
    }
    const before = store.snapshot()
    let data: string | Uint8Array | null = null
    let gone = false
    let moved = false
    try {
      data = await within(boundMs, () => cloud.read(path))
      if (data === null && oldPath) {
        data = await within(boundMs, () => cloud.read(oldPath))
        moved = data !== null
      }
    } catch (error) {
      if (!goneForGood(error)) throw error
      gone = true
    }
    const theirs = data === null ? undefined : parseAccountFile({ path, parse }, await textOf(data))
    // a list on a file this page created with no account change heard since is this account's: two browsers that each
    // found no file both create one, and the later write wins
    const created = minted?.generation === began
    // nothing but the ID tells whose a list is that was never merged, or whose file no key opens any more
    if (!account && before.account && !created && (gone || !before.file)) {
      if (current()) onStatus?.('unknown')
      return
    }
    // another account's list, or one whose file was deleted, is never merged into this one
    const foreign = before.file && before.file !== theirs?.file && !created && !(gone && account && before.account === account)
    const merged = merge(theirs ?? none, foreign ? none : before)
    // written again after a key reset, the file keeps its name: another device still has it under its own list
    const file = theirs?.file ?? (gone && !foreign ? before.file : undefined) ?? newId()
    const changed = gone || moved || (theirs
      ? !same({ file, ...merged }, theirs)
      : !same(merged, none))
    let held = theirs !== undefined
    if (changed) {
      // the read that found the file gone drops a key from before a reset, and a write with none raises FKN's card
      if (gone) {
        const stillUnlocked = await within(boundMs, cloud.unlocked, () => undefined)
        if (stillUnlocked !== true) {
          if (current()) onStatus?.(stillUnlocked === false ? 'locked' : 'unknown')
          return
        }
      }
      const text = JSON.stringify({ file, ...merged })
      const packed = pack ? await pack(text) : text
      if (!current()) return
      await within(boundMs, () => cloud.write(path, packed))
      if (!held) minted = { file, generation: began }
      held = true
    }
    if (!current()) return
    if (!same(store.snapshot(), before)) {
      void start()
      return
    }
    const whose = account ?? (before.file === file ? before.account : undefined)
    // a list that the account holds nothing of stays this browser's own
    store.settle({ ...(held ? { file, account: whose } : {}), ...merged })
    onStatus?.('synced')
  }

  let queued: Promise<void> | undefined
  const start = (): Promise<void> => {
    if (queued) return queued
    let entered = false
    const next = lock(() => {
      entered = true
      queued = undefined
      return step()
    }).catch((error: unknown) => {
      if (queued === next) queued = undefined
      onStatus?.('error')
      console.warn('FKN account sync', path, error)
    })
    if (!entered) queued = next
    return next
  }

  store.onEdit(() => void start())
  void onAccountChange((change) => {
    // false: the same account, its connection renewed
    if (change?.switched !== false) generation += 1
    void start()
  })

  return { check: start }
}
