import type * as NodeChildProcess from 'node:child_process'

import { describe, expect, it } from 'vite-plus/test'

import { APP_COMMIT_HASH, normalizeCommitHash } from '../../src/version'

const proc = (globalThis as unknown as { process: NodeJS.Process }).process
const childProcess = proc.getBuiltinModule('node:child_process') as typeof NodeChildProcess

const expectedCommitHash = (): string => {
  const raw = proc.env.VITE_APP_COMMIT_HASH
    || proc.env.CF_PAGES_COMMIT_SHA
    || proc.env.GITHUB_SHA
    || childProcess.execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  return raw.trim().slice(0, 7).toLowerCase()
}

describe('APP_COMMIT_HASH', () => {
  it('normalizes valid full or short hex commit hashes to 7 lowercase chars', () => {
    expect(normalizeCommitHash('BB7083276A1234567890ABCDEF1234567890ABCD')).toBe('bb70832')
    expect(normalizeCommitHash('  e54cf783  ')).toBe('e54cf78')
    expect(normalizeCommitHash('74EF7AD')).toBe('74ef7ad')
    expect(normalizeCommitHash('123456')).toBeUndefined()
    expect(normalizeCommitHash('not-a-hash')).toBeUndefined()
    expect(normalizeCommitHash('')).toBeUndefined()
    expect(normalizeCommitHash(null)).toBeUndefined()
    expect(normalizeCommitHash(undefined)).toBeUndefined()
  })

  it('matches the active 7-character lowercase git commit hash', () => {
    expect(APP_COMMIT_HASH).toMatch(/^[0-9a-f]{7}$/)
    expect(APP_COMMIT_HASH).toBe(expectedCommitHash())
  })
})
