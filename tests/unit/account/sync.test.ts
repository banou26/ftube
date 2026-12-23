import { E2E_INTEGRITY_MESSAGE, E2E_RETIRED_FORMAT_MESSAGE, E2E_STALE_EPOCH_MESSAGE } from '@fkn/lib/messages'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { accountSync, type Cloud, type SyncOutcome } from '../../../src/account/sync'
import { createGroupStore, GROUPS_SYNC_KEY } from '../../../src/groups/store'
import { GROUPS_FILE, GROUPS_PATH, GROUPS_V1_PATH } from '../../../src/groups/sync'
import { createWatchedStore, HISTORY_FILE } from '../../../src/history/watched'

const ALPHA = { id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Alpha' }
const BETA = { id: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Beta' }
const GAMMA = { id: 'UCcccccccccccccccccccccc', name: 'Gamma' }

const memoryStorage = () => {
  const data = new Map<string, string>()
  const storage: Storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size
    },
  }
  return { data, storage }
}

const group = (id: string, updatedAt: number, name = id) => ({ id, name, emoji: '📁', channels: [], updatedAt })

type Call = keyof Cloud

/**
 * FKN as the sync meets it: accounts whose files are kept apart, and browsers each signed in to at most one. A call
 * takes its account when it is made, as @fkn/lib pins it. A sealed call with no key raises FKN's card.
 */
const fknWorld = () => {
  const files = new Map<string, string | Uint8Array>()
  // the error an account's file reads with: an encryption reset, a damaged file
  const failing = new Map<string, string>()
  const never = new Promise<never>(() => {})

  const browser = (account?: string, { unlocked = true, storage = memoryStorage() as ReturnType<typeof memoryStorage> | null } = {}) => {
    const state = {
      account,
      unlocked,
      cards: 0,
      // FKN tells the ID of the account, which here is its name
      told: true,
      calls: { availability: 0, account: 0, unlocked: 0, read: 0, write: 0 } satisfies Record<Call, number>,
      hang: new Set<Call>(),
      writeGate: undefined as Promise<void> | undefined,
      // FKN drops a key from before a reset when a read finds the file sealed under an older one
      dropsKeyOnReset: false,
      listeners: new Set<(change?: { switched: boolean }) => void>(),
    }
    const sealed = (call: Call) => {
      state.calls[call] += 1
      if (!state.account) throw new Error('storage: not connected')
      if (!state.unlocked) {
        state.cards += 1
        throw new Error('a sealed call raised the connect card')
      }
      return state.account
    }
    const cloud: Cloud = {
      availability: async () => {
        state.calls.availability += 1
        if (state.hang.has('availability')) return never
        return state.account ? 'connected' : 'disconnected'
      },
      account: async () => {
        state.calls.account += 1
        if (state.hang.has('account')) return never
        return state.told ? state.account : undefined
      },
      unlocked: async () => {
        state.calls.unlocked += 1
        if (state.hang.has('unlocked')) return never
        return state.unlocked
      },
      read: async (path) => {
        const account = sealed('read')
        if (state.hang.has('read')) return never
        const failure = failing.get(account)
        if (failure) {
          if (state.dropsKeyOnReset && failure === E2E_STALE_EPOCH_MESSAGE) state.unlocked = false
          throw new Error(failure)
        }
        return files.get(`${account}:${path}`) ?? null
      },
      write: async (path, data) => {
        const account = sealed('write')
        if (state.hang.has('write')) return never
        await state.writeGate
        files.set(`${account}:${path}`, data)
        failing.delete(account)
      },
    }
    let tail = Promise.resolve()
    const open = ({ boundMs, onStatus }: { boundMs?: number, onStatus?: (outcome: SyncOutcome) => void } = {}) => {
      const store = createGroupStore(storage?.storage)
      const sync = accountSync({
        file: GROUPS_FILE,
        store,
        cloud,
        onAccountChange: listener => state.listeners.add(listener),
        lock: work => (tail = tail.then(work, work)),
        onStatus,
        boundMs,
      })
      return { store, sync }
    }
    const openHistory = ({ boundMs, onStatus }: { boundMs?: number, onStatus?: (outcome: SyncOutcome) => void } = {}) => {
      const store = createWatchedStore(storage?.storage)
      const sync = accountSync({
        file: HISTORY_FILE,
        store,
        cloud,
        onAccountChange: listener => state.listeners.add(listener),
        lock: work => (tail = tail.then(work, work)),
        onStatus,
        boundMs,
      })
      return { store, sync }
    }
    const signIn = (next?: string) => {
      const switched = next !== state.account
      state.account = next
      for (const listener of state.listeners) listener({ switched })
    }
    const total = () => Object.values(state.calls).reduce((sum, count) => sum + count, 0)
    // runs `effect` once, when `call` next answers and before the step sees the answer
    const after = (call: 'availability' | 'unlocked' | 'read', effect: () => void) => {
      const original: (path: string) => Promise<unknown> = cloud[call]
      Object.assign(cloud, {
        [call]: async (path: string) => {
          const answer = await original(path)
          Object.assign(cloud, { [call]: original })
          effect()
          return answer
        },
      })
    }
    return { state, cloud, data: storage?.data, open, openHistory, signIn, total, after }
  }

  const fileOf = (account: string) => {
    const text = files.get(`${account}:${GROUPS_PATH}`) as string | undefined
    return text ? JSON.parse(text) as { file: string, groups: { id: string, name: string }[], deleted: Record<string, number> } : undefined
  }
  const namesOf = (account: string) => fileOf(account)?.groups.map(kept => kept.name)
  return { browser, files, failing, fileOf, namesOf }
}

const names = (store: { getGroups: () => { name: string }[] }) => store.getGroups().map(kept => kept.name)
const followed = (store: { getFollows: () => { name: string }[] }) => store.getFollows().map(kept => kept.name)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('accountSync, on the groups', () => {
  it('works signed out of FKN without reading or writing anything, and keeps no record of a deletion', async () => {
    const world = fknWorld()
    const device = world.browser()
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    store.deleteGroup(store.createGroup({ name: 'Old' }).id)
    await sync.check()
    expect(names(store)).toEqual(['Music'])
    expect(device.state.calls.read + device.state.calls.write).toBe(0)
    expect(device.data?.get(GROUPS_SYNC_KEY)).toBe('{"deleted":{}}')
  })

  it('merges each browser\'s own groups into the account at its first sign-in, and both then show all of them', async () => {
    const world = fknWorld()
    const laptop = world.browser()
    const phone = world.browser()
    const onLaptop = laptop.open()
    const onPhone = phone.open()
    onLaptop.store.createGroup({ name: 'Music' })
    onPhone.store.createGroup({ name: 'News' })

    laptop.signIn('ann')
    await onLaptop.sync.check()
    expect(world.namesOf('ann')).toEqual(['Music'])

    phone.signIn('ann')
    await onPhone.sync.check()
    expect(names(onPhone.store)).toEqual(['Music', 'News'])
    await onLaptop.sync.check()
    expect(names(onLaptop.store)).toEqual(['Music', 'News'])
  })

  it('keeps both lists when two browsers each create the account\'s file at once', async () => {
    const world = fknWorld()
    const laptop = world.browser()
    const phone = world.browser()
    const onLaptop = laptop.open()
    const onPhone = phone.open()
    onLaptop.store.createGroup({ name: 'Music' })
    onPhone.store.createGroup({ name: 'News' })
    await onLaptop.sync.check()
    await onPhone.sync.check()

    // both find no file and each writes one under its own id, the phone's last
    let releaseLaptop!: () => void
    let releasePhone!: () => void
    laptop.state.writeGate = new Promise(resolve => releaseLaptop = resolve)
    phone.state.writeGate = new Promise(resolve => releasePhone = resolve)
    laptop.signIn('ann')
    phone.signIn('ann')
    await vi.waitFor(() => expect(laptop.state.calls.write + phone.state.calls.write).toBe(2))
    releaseLaptop()
    await vi.waitFor(() => expect(world.namesOf('ann')).toEqual(['Music']))
    releasePhone()
    await vi.waitFor(() => expect(world.namesOf('ann')).toEqual(['News']))

    await onLaptop.sync.check()
    await onPhone.sync.check()
    expect(world.namesOf('ann')).toEqual(['News', 'Music'])
    expect(names(onLaptop.store)).toEqual(['News', 'Music'])
    expect(names(onPhone.store)).toEqual(['News', 'Music'])
  })

  it('never carries a list into another account from a file the page created before the switch', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open()
    store.createGroup({ name: 'Ann first' })
    await sync.check()
    expect(world.namesOf('ann')).toEqual(['Ann first'])

    device.signIn('bob')
    await sync.check()
    expect(world.fileOf('bob')).toBeUndefined()
    expect(names(store)).toEqual([])
  })

  it('takes a list on a file the page created out of the browser at a sign out, so the next account never gets it', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open()
    store.createGroup({ name: 'Ann first' })
    await sync.check()

    device.signIn(undefined)
    await sync.check()
    expect(names(store)).toEqual([])
    device.signIn('bob')
    await sync.check()
    expect(world.fileOf('bob')).toBeUndefined()
    expect(names(store)).toEqual([])
  })

  it('carries an edit and a deletion from one browser to the other', async () => {
    const world = fknWorld()
    const laptop = world.browser('ann')
    const phone = world.browser('ann')
    const onLaptop = laptop.open()
    const onPhone = phone.open()
    const music = onLaptop.store.createGroup({ name: 'Music' })
    onLaptop.store.createGroup({ name: 'News' })
    await onLaptop.sync.check()
    await onPhone.sync.check()

    onPhone.store.setChannel(music.id, BETA, true)
    await onPhone.sync.check()
    await onLaptop.sync.check()
    expect(onLaptop.store.getGroups()[0]?.channels).toEqual([BETA])

    onLaptop.store.deleteGroup(music.id)
    await onLaptop.sync.check()
    await onPhone.sync.check()
    expect(names(onPhone.store)).toEqual(['News'])
  })

  // one list with one date would let the browser that edited last drop what the other one follows
  it('joins the channels followed in two browsers one by one, and an unfollow in either holds', async () => {
    const world = fknWorld()
    const laptop = world.browser('ann').open()
    const phoneBrowser = world.browser('ann', { unlocked: false })
    const phone = phoneBrowser.open()
    laptop.store.setFollows([ALPHA, BETA], true)
    await laptop.sync.check()
    phone.store.setFollows([GAMMA], true)
    await phone.sync.check()
    phoneBrowser.state.unlocked = true
    await phone.sync.check()
    await laptop.sync.check()
    expect(followed(laptop.store)).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(followed(phone.store)).toEqual(['Alpha', 'Beta', 'Gamma'])

    phone.store.setFollows([ALPHA], false)
    await phone.sync.check()
    await laptop.sync.check()
    expect(followed(laptop.store)).toEqual(['Beta', 'Gamma'])
    laptop.store.setFollows([ALPHA], true)
    await laptop.sync.check()
    await phone.sync.check()
    expect(followed(phone.store)).toEqual(['Beta', 'Gamma', 'Alpha'])
  })

  it('keeps the picture of a channel that another browser brought over from a file, which has none', async () => {
    const world = fknWorld()
    const laptop = world.browser('ann').open()
    const pictured = { ...ALPHA, avatar: 'https://yt3.ggpht.com/alpha' }
    laptop.store.setFollows([pictured], true)
    await laptop.sync.check()
    const phoneBrowser = world.browser(undefined)
    const phone = phoneBrowser.open()
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    phone.store.setFollows([ALPHA, BETA], true)
    later.mockRestore()
    phoneBrowser.signIn('ann')
    await phone.sync.check()
    await laptop.sync.check()
    for (const { store } of [laptop, phone]) {
      expect(store.getFollows()).toEqual([{ ...pictured, updatedAt: expect.any(Number) }, { ...BETA, updatedAt: expect.any(Number) }])
    }
    const writes = phoneBrowser.state.calls.write
    await phone.sync.check()
    expect(phoneBrowser.state.calls.write).toBe(writes)
  })

  it('puts the followed channels back that a build without them left out of the account file', async () => {
    const world = fknWorld()
    const device = world.browser('ann').open()
    device.store.setFollows([ALPHA], true)
    await device.sync.check()
    const { file, groups, deleted } = world.fileOf('ann')!
    world.files.set(`ann:${GROUPS_PATH}`, JSON.stringify({ file, groups: [...groups, group('g', 1, 'Old build')], deleted }))
    await device.sync.check()
    const phone = world.browser('ann').open()
    await phone.sync.check()
    expect(followed(phone.store)).toEqual(['Alpha'])
    expect(names(phone.store)).toEqual(['Old build'])
  })

  it('keeps a deletion when another browser writes a copy it read before the deletion landed', async () => {
    const world = fknWorld()
    const laptop = world.browser('ann')
    const phone = world.browser('ann')
    const onLaptop = laptop.open()
    const onPhone = phone.open()
    const doomed = onLaptop.store.createGroup({ name: 'Doomed' })
    onLaptop.store.createGroup({ name: 'Kept' })
    await onLaptop.sync.check()
    await onPhone.sync.check()

    // both read the same file, then the laptop's write lands and the phone's stale one lands after it
    let releaseLaptop!: () => void
    let releasePhone!: () => void
    laptop.state.writeGate = new Promise(resolve => releaseLaptop = resolve)
    phone.state.writeGate = new Promise(resolve => releasePhone = resolve)
    onLaptop.store.deleteGroup(doomed.id)
    onPhone.store.updateGroup(onPhone.store.getGroups()[1]!.id, { name: 'Kept renamed' })
    await vi.waitFor(() => expect(laptop.state.calls.write + phone.state.calls.write).toBe(3))
    laptop.state.writeGate = phone.state.writeGate = undefined
    releaseLaptop()
    await onLaptop.sync.check()
    releasePhone()
    await onPhone.sync.check()
    expect(world.namesOf('ann')).toEqual(['Doomed', 'Kept renamed'])

    await onLaptop.sync.check()
    await onPhone.sync.check()
    expect(world.namesOf('ann')).toEqual(['Kept renamed'])
    expect(names(onLaptop.store)).toEqual(['Kept renamed'])
    expect(names(onPhone.store)).toEqual(['Kept renamed'])
  })

  it('never merges one account\'s groups into another, even when the switch happened while the page was closed', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const first = device.open()
    first.store.createGroup({ name: 'Ann\'s' })
    await first.sync.check()

    // fkn.app signed out and in as another account while yt-client was closed: no change was heard
    device.state.account = 'bob'
    const again = device.open()
    await again.sync.check()
    expect(names(again.store)).toEqual([])
    expect(world.fileOf('bob')).toBeUndefined()

    again.store.createGroup({ name: 'Bob\'s' })
    await again.sync.check()
    expect(world.namesOf('bob')).toEqual(['Bob\'s'])
    expect(world.namesOf('ann')).toEqual(['Ann\'s'])
  })

  it('writes nothing once an account change was heard during the step', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    await sync.check()
    const read = device.cloud.read
    device.cloud.read = async (path) => {
      const text = await read(path)
      device.cloud.read = read
      device.signIn('bob')
      return text
    }
    store.createGroup({ name: 'News' })
    await sync.check()
    await sync.check()
    expect(world.fileOf('bob')).toBeUndefined()
    expect(world.namesOf('ann')).toEqual(['Music'])
    expect(names(store)).toEqual([])
  })

  it('takes nothing out of the browser when a sign-in is heard while FKN answers signed out', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open()
    const music = store.createGroup({ name: 'Music' })
    await sync.check()

    // fkn.app signed out without a word to this page, and signing back in is heard while FKN answers the step
    device.state.account = undefined
    device.after('availability', () => device.signIn('ann'))
    store.updateGroup(music.id, { name: 'Music 2' })
    await vi.waitFor(() => expect(world.namesOf('ann')).toEqual(['Music 2']))
    expect(names(store)).toEqual(['Music 2'])
  })

  it('reads nothing and raises no card once a switch is heard while it asks for the key', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    await sync.check()
    const reads = device.state.calls.read

    // this browser holds no key for bob's account
    device.after('unlocked', () => {
      device.signIn('bob')
      device.state.unlocked = false
    })
    store.createGroup({ name: 'News' })
    await sync.check()
    await sync.check()
    expect(device.state.cards).toBe(0)
    expect(device.state.calls.read).toBe(reads)
  })

  it('brings nothing in from the old account once a switch is heard during the read', async () => {
    const world = fknWorld()
    const laptop = world.browser('ann')
    const phone = world.browser('ann')
    const onLaptop = laptop.open({ boundMs: 20 })
    const onPhone = phone.open()
    onLaptop.store.createGroup({ name: 'Music' })
    await onLaptop.sync.check()
    onPhone.store.createGroup({ name: 'News' })
    await onPhone.sync.check()

    // FKN stops answering after the switch, so no later step puts the list right
    laptop.after('read', () => {
      laptop.signIn('bob')
      laptop.state.hang.add('availability')
    })
    await onLaptop.sync.check()
    await onLaptop.sync.check()
    expect(names(onLaptop.store)).toEqual(['Music'])
  })

  it('finishes a step during which only the account\'s connection was renewed', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open({ boundMs: 20 })
    store.createGroup({ name: 'Music' })
    await sync.check()

    // FKN stops answering after the renewal, so only this step can carry the new group
    device.after('read', () => {
      device.signIn('ann')
      device.state.hang.add('availability')
    })
    store.createGroup({ name: 'News' })
    await sync.check()
    await sync.check()
    expect(world.namesOf('ann')).toEqual(['Music', 'News'])
  })

  it('never reads or writes while this browser holds no key', async () => {
    const world = fknWorld()
    const device = world.browser('ann', { unlocked: false })
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    await sync.check()
    expect(device.state.calls.unlocked).toBe(1)
    expect(device.state.cards + device.state.calls.read + device.state.calls.write).toBe(0)
    expect(names(store)).toEqual(['Music'])
  })

  it('reads an FKN that does not answer as could not tell: the account\'s groups stay and nothing lands', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open({ boundMs: 20 })
    store.createGroup({ name: 'Music' })
    await sync.check()
    const file = world.fileOf('ann')?.file

    device.state.hang.add('availability')
    await sync.check()
    expect(names(store)).toEqual(['Music'])
    expect(store.snapshot().file).toBe(file)
    device.state.hang.clear()

    const readsBefore = device.state.calls.read
    device.state.hang.add('unlocked')
    store.createGroup({ name: 'News' })
    await sync.check()
    expect(device.state.calls.read).toBe(readsBefore)
    device.state.hang.clear()

    for (const call of ['read', 'write'] as const) {
      device.state.hang.add(call)
      await sync.check()
      expect(world.namesOf('ann')).toEqual(['Music'])
      device.state.hang.clear()
    }

    await sync.check()
    expect(world.namesOf('ann')).toEqual(['Music', 'News'])
  })

  it('takes the account\'s groups out of the browser at an FKN sign out, and leaves them on the account', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    store.deleteGroup(store.createGroup({ name: 'Old' }).id)
    store.setFollows([ALPHA], true)
    await sync.check()
    device.signIn(undefined)
    await sync.check()
    expect(names(store)).toEqual([])
    expect(followed(store)).toEqual([])
    expect(device.data?.get(GROUPS_SYNC_KEY)).toBe('{"deleted":{}}')
    expect(world.namesOf('ann')).toEqual(['Music'])

    device.signIn('ann')
    await sync.check()
    expect(names(store)).toEqual(['Music'])
    expect(followed(store)).toEqual(['Alpha'])
  })

  it.each(['the browser that has it', 'another browser'])('starts the account\'s copy again under a new id after an encryption reset, never with a list it cannot prove is this account\'s, %s first', async (first) => {
    const world = fknWorld()
    const laptop = world.browser('ann')
    const phone = world.browser()
    // merged while FKN did not tell the ID, so nothing says whose the laptop's list is
    laptop.state.told = false
    const created = laptop.open()
    created.store.createGroup({ name: 'Music' })
    await created.sync.check()
    laptop.state.told = true
    const before = world.fileOf('ann')?.file
    // reloaded, the laptop no longer knows it created the file
    const onLaptop = laptop.open()
    const onPhone = phone.open()
    onPhone.store.createGroup({ name: 'News' })

    world.failing.set('ann', E2E_STALE_EPOCH_MESSAGE)
    if (first !== 'another browser') {
      await onLaptop.sync.check()
      expect(names(onLaptop.store)).toEqual([])
    }
    phone.signIn('ann')
    await onPhone.sync.check()
    expect(world.namesOf('ann')).toEqual(['News'])
    expect(world.fileOf('ann')?.file).not.toBe(before)
    await onLaptop.sync.check()
    expect(names(onLaptop.store)).toEqual(['News'])
  })

  it('writes nothing and raises no card when the reset also dropped this browser\'s key', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    device.state.dropsKeyOnReset = true
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    world.failing.set('ann', E2E_STALE_EPOCH_MESSAGE)
    await sync.check()
    expect(device.state.cards + device.state.calls.write).toBe(0)
    expect(names(store)).toEqual(['Music'])
  })

  it('never writes over a file that failed its integrity check or that it cannot read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    for (const text of ['{"v":9}', 'not json']) {
      world.files.set(`ann:${GROUPS_PATH}`, text)
      await sync.check()
      expect(world.files.get(`ann:${GROUPS_PATH}`)).toBe(text)
    }
    world.failing.set('ann', E2E_INTEGRITY_MESSAGE)
    await sync.check()
    expect(device.state.calls.write).toBe(0)
    expect(names(store)).toEqual(['Music'])
    expect(warn).toHaveBeenCalledTimes(3)
  })

  it('does not start without storage, or once storage refused a write, so no edit is undone', async () => {
    const world = fknWorld()
    const seed = world.browser('ann').open()
    seed.store.createGroup({ name: 'On account' })
    await seed.sync.check()

    const refusing = memoryStorage()
    refusing.storage.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    for (const storage of [null, refusing]) {
      const device = world.browser('ann', { storage })
      const { store, sync } = device.open()
      store.createGroup({ name: 'Made here' })
      await sync.check()
      expect(names(store)).toEqual(['Made here'])
      expect(device.total()).toBe(0)
    }
    expect(world.namesOf('ann')).toEqual(['On account'])
  })

  it('keeps an edit whose write storage refused while a step was in flight', async () => {
    const world = fknWorld()
    const storage = memoryStorage()
    const device = world.browser('ann', { storage })
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    await sync.check()
    const read = device.cloud.read
    device.cloud.read = async (path) => {
      const text = await read(path)
      device.cloud.read = read
      storage.storage.setItem = () => {
        throw new Error('QuotaExceededError')
      }
      store.createGroup({ name: 'News' })
      return text
    }
    await sync.check()
    await sync.check()
    expect(names(store)).toEqual(['Music', 'News'])
  })

  it('keeps an edit made while a step was in flight', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const { store, sync } = device.open()
    store.createGroup({ name: 'Music' })
    const read = device.cloud.read
    device.cloud.read = async (path) => {
      const text = await read(path)
      device.cloud.read = read
      store.createGroup({ name: 'News' })
      return text
    }
    await sync.check()
    await vi.waitFor(() => expect(world.namesOf('ann')).toEqual(['Music', 'News']))
    expect(names(store)).toEqual(['Music', 'News'])
  })

  it('never quotes the account file in what it logs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const world = fknWorld()
    const device = world.browser('ann')
    world.files.set(`ann:${GROUPS_PATH}`, 'My private group')
    const { sync } = device.open()
    await sync.check()
    expect(warn).toHaveBeenCalled()
    const logged = warn.mock.calls.map(call => call.map(part => part instanceof Error ? part.message : part))
    expect(JSON.stringify(logged)).not.toContain('private')
  })

  it('migrates an existing v1 account file to v2 on first sync without modifying v1, and syncs parentId across devices', async () => {
    const world = fknWorld()
    const v1Payload = JSON.stringify({
      file: 'legacy-file',
      groups: [{ id: 'legacy-1', name: 'Legacy', emoji: '📁', channels: [BETA], updatedAt: 100 }],
      deleted: {},
    })
    world.files.set(`ann:${GROUPS_V1_PATH}`, v1Payload)

    const laptop = world.browser('ann')
    const phone = world.browser('ann')
    const onLaptop = laptop.open()
    await onLaptop.sync.check()
    expect(names(onLaptop.store)).toEqual(['Legacy'])
    expect(world.files.get(`ann:${GROUPS_V1_PATH}`)).toBe(v1Payload)
    expect(world.fileOf('ann')?.file).toBe('legacy-file')

    const sub = onLaptop.store.createGroup({ name: 'Sub', parentId: 'legacy-1' })
    await onLaptop.sync.check()
    const onPhone = phone.open()
    await onPhone.sync.check()
    expect(onPhone.store.getGroups().find(kept => kept.id === sub.id)?.parentId).toBe('legacy-1')
  })

  it('reports signed-out, locked, unknown, error, and synced outcomes via onStatus', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const world = fknWorld()
    const device = world.browser(undefined)
    const seen: SyncOutcome[] = []
    const { sync } = device.open({ boundMs: 20, onStatus: outcome => seen.push(outcome) })

    await sync.check()
    device.signIn('ann')
    device.state.unlocked = false
    await sync.check()
    device.state.unlocked = true
    await sync.check()
    device.state.hang.add('availability')
    await sync.check()
    device.state.hang.clear()
    device.state.hang.add('unlocked')
    await sync.check()
    device.state.hang.clear()
    device.cloud.read = async () => { throw new Error('network boom') }
    await sync.check()

    expect(seen).toEqual(['signed-out', 'locked', 'synced', 'unknown', 'unknown', 'error'])
  })

  it('runs subsequent checks even when lock invokes work synchronously before returning', async () => {
    const world = fknWorld()
    const device = world.browser('ann')
    const store = createGroupStore(memoryStorage().storage)
    const sync = accountSync({
      file: GROUPS_FILE,
      store,
      cloud: device.cloud,
      onAccountChange: () => {},
      lock: async work => work(),
    })
    await sync.check()
    store.createGroup({ name: 'After first check' })
    await sync.check()
    expect(world.namesOf('ann')).toEqual(['After first check'])
  })
})

describe('accountSync, on the watch history', () => {
  const titles = ({ store }: { store: { videos: () => { title: string }[] } }) => store.videos().map(({ title }) => title).sort()

  it('brings what was watched in two browsers together, packed, and writes nothing once both agree', async () => {
    const world = fknWorld()
    const [phone, laptop] = [world.browser('ana'), world.browser('ana')]
    const [a, b] = [phone.openHistory(), laptop.openHistory()]
    a.store.add({ id: 'one', title: 'One', durationSeconds: 200, seconds: 40 })
    await a.sync.check()
    b.store.add({ id: 'two', title: 'Two', isShort: true })
    await b.sync.check()
    await a.sync.check()
    expect([titles(a), titles(b)]).toEqual([['One', 'Two'], ['One', 'Two']])
    expect((world.files.get(`ana:${HISTORY_FILE.path}`) as Uint8Array).slice(0, 2)).toEqual(new Uint8Array([0x1f, 0x8b]))

    const writes = phone.state.calls.write + laptop.state.calls.write
    await a.sync.check()
    await b.sync.check()
    expect(phone.state.calls.write + laptop.state.calls.write).toBe(writes)

    a.store.leave('one', 150)
    await a.sync.check()
    await b.sync.check()
    expect(b.store.find('one')?.seconds).toBe(150)
  })

  it('clears every browser of the account when it is cleared in one, and keeps what is watched after', async () => {
    const world = fknWorld()
    const [a, b] = [world.browser('ana').openHistory(), world.browser('ana').openHistory()]
    a.store.add({ id: 'one', title: 'One' })
    await a.sync.check()
    await b.sync.check()
    expect(titles(b)).toEqual(['One'])
    a.store.clear()
    await a.sync.check()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1_000)
    b.store.add({ id: 'two', title: 'Two' })
    await b.sync.check()
    await a.sync.check()
    expect([titles(a), titles(b)]).toEqual([['Two'], ['Two']])
  })

  it('leaves the browser at a sign out of FKN and never reaches the next account', async () => {
    const world = fknWorld()
    const browser = world.browser('ana')
    const history = browser.openHistory()
    history.store.add({ id: 'one', title: 'One' })
    await history.sync.check()
    browser.signIn(undefined)
    await history.sync.check()
    expect(titles(history)).toEqual([])
    browser.signIn('bo')
    history.store.add({ id: 'two', title: 'Two' })
    await history.sync.check()
    expect(titles(history)).toEqual(['Two'])
    browser.signIn('ana')
    await history.sync.check()
    expect(titles(history)).toEqual(['One'])
  })
})

describe('accountSync, on whose list it is', () => {
  const titles = ({ store }: { store: { videos: () => { title: string }[] } }) => store.videos().map(({ title }) => title)
  /** A browser with Ann's history, in which somebody else signed in on fkn.app while FTube was closed. */
  const afterAnn = async ({ told = true } = {}) => {
    const world = fknWorld()
    const browser = world.browser('ann')
    browser.state.told = told
    const ann = browser.openHistory()
    ann.store.add({ id: 'ann', title: 'Ann first' })
    await ann.sync.check()
    browser.state.listeners.clear()
    Object.assign(browser.state, { account: 'bob', unlocked: false })
    const seen: SyncOutcome[] = []
    const bob = browser.openHistory({ boundMs: 20, onStatus: outcome => seen.push(outcome) })
    await bob.sync.check()
    const back = async (account: string) => {
      Object.assign(browser.state, { account, unlocked: true })
      const again = browser.openHistory()
      await again.sync.check()
      return titles(again)
    }
    return { world, browser, bob, seen, back }
  }

  it('takes the list of the account before away at once, and gives what is watched while still locked to who watched it', async () => {
    const { bob, browser, back } = await afterAnn()
    expect(titles(bob)).toEqual([])
    bob.store.add({ id: 'bob', title: 'Bob first' })
    await bob.sync.check()
    expect(browser.state.cards).toBe(0)
    browser.state.unlocked = true
    await bob.sync.check()
    expect(titles(bob)).toEqual(['Bob first'])
    expect(await back('ann')).toEqual(['Ann first'])
    expect(await back('bob')).toEqual(['Bob first'])
  })

  it('never gives what was watched while locked to the account that comes back', async () => {
    const { bob, back } = await afterAnn()
    bob.store.add({ id: 'bob', title: 'Bob first' })
    expect(await back('ann')).toEqual(['Ann first'])
  })

  it('takes what was watched while locked away at a sign out', async () => {
    const { bob, browser, back } = await afterAnn()
    bob.store.add({ id: 'bob', title: 'Bob first' })
    browser.signIn(undefined)
    await bob.sync.check()
    expect(titles(bob)).toEqual([])
    expect(await back('ann')).toEqual(['Ann first'])
  })

  it('waits with a list that was never merged while FKN does not tell whose account it is', async () => {
    const { world, bob, browser, seen } = await afterAnn()
    bob.store.add({ id: 'bob', title: 'Bob first' })
    Object.assign(browser.state, { account: 'ann', unlocked: true })
    const file = world.files.get(`ann:${HISTORY_FILE.path}`)
    for (const silence of [() => { browser.state.told = false }, () => { browser.state.hang.add('account') }]) {
      silence()
      await bob.sync.check()
      expect(titles(bob)).toEqual(['Bob first'])
      expect(world.files.get(`ann:${HISTORY_FILE.path}`)).toBe(file)
      expect(seen.at(-1)).toBe('unknown')
    }
    browser.state.hang.clear()
    browser.state.told = true
    await bob.sync.check()
    expect(titles(bob)).toEqual(['Ann first'])
  })

  it('goes by the file alone where FKN never tells an ID', async () => {
    const { bob, browser, back } = await afterAnn({ told: false })
    // nobody can say yet that this is not Ann
    expect(titles(bob)).toEqual(['Ann first'])
    browser.state.unlocked = true
    await bob.sync.check()
    expect(titles(bob)).toEqual([])
    expect(await back('ann')).toEqual(['Ann first'])
  })

  it('keeps whose a list is through a step that is not told, but not once the list is another one', async () => {
    const world = fknWorld()
    const phone = world.browser('bob').openHistory()
    phone.store.add({ id: 'bob', title: 'Bob first' })
    await phone.sync.check()
    const browser = world.browser('ann')
    const opened = async (state: Partial<typeof browser.state>) => {
      Object.assign(browser.state, state)
      const page = browser.openHistory()
      await page.sync.check()
      return page
    }
    const ann = await opened({})
    ann.store.add({ id: 'ann', title: 'Ann first' })
    await ann.sync.check()
    await opened({ told: false })
    expect(titles(await opened({ told: true, account: 'bob', unlocked: false }))).toEqual([])

    await opened({ account: 'ann', unlocked: true })
    expect(titles(await opened({ told: false, account: 'bob' }))).toEqual(['Bob first'])
    expect(titles(await opened({ told: true, unlocked: false }))).toEqual(['Bob first'])
  })

  it('keeps the list of an account that reset its key, whose file no key opens any more', async () => {
    const world = fknWorld()
    const browser = world.browser('ann')
    const seen: SyncOutcome[] = []
    const first = browser.openHistory()
    first.store.add({ id: 'ann', title: 'Ann first' })
    await first.sync.check()
    for (const message of [E2E_STALE_EPOCH_MESSAGE, E2E_RETIRED_FORMAT_MESSAGE]) {
      world.failing.set('ann', message)
      // opened again, the page no longer knows that it created the file, and FKN does not tell the ID at first
      const again = browser.openHistory({ onStatus: outcome => seen.push(outcome) })
      browser.state.told = false
      const writes = browser.state.calls.write
      await again.sync.check()
      expect(browser.state.calls.write).toBe(writes)
      browser.state.told = true
      await again.sync.check()
      expect(titles(again)).toEqual(['Ann first'])
      expect(seen.splice(0)).toEqual(['unknown', 'synced'])
      const phone = world.browser('ann').openHistory()
      await phone.sync.check()
      expect(titles(phone)).toEqual(['Ann first'])
    }

    // a file deleted on fkn.app is meant to be gone
    world.files.delete(`ann:${HISTORY_FILE.path}`)
    const last = browser.openHistory()
    await last.sync.check()
    expect(titles(last)).toEqual([])
  })

  it.each([['locked', false], ['open', true]])('leaves what the account never held to the browser at a sign-out, its storage %s, and saves it at the next sign-in', async (_storage, unlocked) => {
    const world = fknWorld()
    const browser = world.browser('ann')
    const page = browser.openHistory()
    // nothing is watched yet, so the account has no file
    await page.sync.check()
    browser.state.unlocked = unlocked
    page.store.add({ id: 'one', title: 'One' })
    if (!unlocked) await page.sync.check()
    browser.signIn(undefined)
    await page.sync.check()
    expect(titles(page)).toEqual(['One'])

    browser.state.unlocked = true
    browser.signIn('ann')
    await page.sync.check()
    const phone = world.browser('ann').openHistory()
    await phone.sync.check()
    for (const device of [page, phone]) expect(titles(device)).toEqual(['One'])
  })

  it('goes on after a key reset while FKN does not tell the ID, unless the list says that it is somebody’s', async () => {
    const world = fknWorld()
    const reset = () => world.failing.set('ann', E2E_STALE_EPOCH_MESSAGE)
    const laptop = world.browser('ann')
    const page = laptop.open()
    page.store.createGroup({ name: 'Music' })
    await page.sync.check()
    laptop.state.told = false
    reset()
    // the page created the file itself, so the list is this account's
    await page.sync.check()
    expect([world.failing.has('ann'), world.namesOf('ann')]).toEqual([false, ['Music']])

    const phone = world.browser('ann')
    phone.state.told = false
    await phone.open().sync.check()
    reset()
    const opened = phone.open()
    await opened.sync.check()
    opened.store.createGroup({ name: 'News' })
    await opened.sync.check()
    expect(world.namesOf('ann')).toEqual(['News'])
  })

  it('joins what another device did between a key reset and its own unlock', async () => {
    const world = fknWorld()
    const phone = world.browser('ann')
    const onLaptop = world.browser('ann').open()
    const onPhone = phone.open()
    onLaptop.store.createGroup({ name: 'Both' })
    for (const { sync } of [onLaptop, onPhone]) await sync.check()
    world.failing.set('ann', E2E_STALE_EPOCH_MESSAGE)
    phone.state.unlocked = false
    onPhone.store.createGroup({ name: 'Made on the phone' })
    for (const { sync } of [onPhone, onLaptop]) await sync.check()
    phone.state.unlocked = true
    for (const { sync } of [onPhone, onLaptop]) await sync.check()
    for (const { store } of [onPhone, onLaptop]) expect(names(store)).toEqual(['Both', 'Made on the phone'])
  })

  it('leaves the ID out of the account file', async () => {
    const world = fknWorld()
    const { store, sync } = world.browser('ann').open()
    store.createGroup({ name: 'Music' })
    await sync.check()
    expect(store.snapshot().account).toBe('ann')
    expect(Object.keys(world.fileOf('ann')!)).toEqual(['file', 'groups', 'follows', 'deleted'])
  })
})
