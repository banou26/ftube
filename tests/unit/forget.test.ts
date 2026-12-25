import { beforeEach, expect, it, vi } from 'vite-plus/test'

import { deleteEverything, signedInAnywhere } from '../../src/forget'

const HERE = {
  /** What FKN answers: whether somebody is signed in, or nothing. */
  fkn: { signedIn: false } as { signedIn: boolean } | undefined,
  /** Whether this browser has a link to an FKN account, and how the lists stand with it. */
  linked: false,
  state: 'loading',
  youtube: false,
  /** Whose sign-out does not work. */
  stuck: '',
}
const here = { ...HERE }
const done: string[] = []

const { leave } = vi.hoisted(() => ({ leave: (account: string) => async () => {
  done.push(account)
  if (here.stuck === account) throw new Error('still signed in')
} }))

vi.mock('../../src/engine/signed-in', () => ({ readSignedIn: () => here.youtube }))
vi.mock('../../src/settings-sync', () => ({ hasSettingsLink: () => here.linked }))
vi.mock('../../src/groups/sync-live', () => ({
  fknLib: async () => ({}),
  readFkn: async () => here.fkn,
  getGroupSyncStatus: () => here,
  signOutOfFkn: leave('FKN'),
}))
vi.mock('../../src/offline/files', () => ({}))
vi.mock('../../src/sign-in', () => ({ endSignIn: leave('YouTube'), forgetInEveryTab: async () => void done.push('delete') }))

beforeEach(() => {
  Object.assign(here, HERE)
  done.length = 0
  vi.stubGlobal('localStorage', {})
})

it('signs out of FKN and of YouTube first, where somebody is signed in', async () => {
  await deleteEverything()
  expect(done).toEqual(['delete'])

  done.length = 0
  Object.assign(here, { fkn: { signedIn: true }, youtube: true })
  await expect(deleteEverything()).resolves.toBeUndefined()
  expect(done).toEqual(['FKN', 'YouTube', 'delete'])
})

it.each(['FKN', 'YouTube'])('deletes nothing where the sign-out of %s fails, and names it', async (stuck) => {
  Object.assign(here, { fkn: { signedIn: true }, youtube: true, stuck })
  await expect(deleteEverything()).resolves.toBe(stuck)
  expect(done).not.toContain('delete')
})

it('needs an answer of FKN only where an account of it is known here', async () => {
  here.fkn = undefined
  await expect(deleteEverything()).resolves.toBeUndefined()
  for (const known of [{ linked: true }, { linked: false, state: 'locked' }]) {
    done.length = 0
    Object.assign(here, known)
    await expect(deleteEverything()).resolves.toBe('FKN')
    expect(done).toEqual([])
  }
})

it.each([
  ['nobody is signed in', {}, false],
  ['FKN said that nobody is', { state: 'signed-out' }, false],
  ['YouTube is', { youtube: true }, true],
  ['FKN is', { state: 'synced' }, true],
  ['FKN was, and has not answered yet', { linked: true }, true],
])('knows when %s', (_, state, expected) => {
  Object.assign(here, state)
  expect(signedInAnywhere()).toBe(expected)
})
