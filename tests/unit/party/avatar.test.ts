import type { Person } from '../../../src/social'

import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { avatarInitialOf, safeAvatarSrc } from '../../../src/social/avatar'

const person = (overrides: Partial<Person> = {}): Person => ({
  name: 'alice',
  displayName: 'Alice Example',
  friend: false,
  picture: 'blob:https://youtube.fkn.app/0b6c7e1a-1f4e-4c55-9a1e-1d2f3a4b5c6d',
  ...overrides,
})

describe('safeAvatarSrc', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('accepts https and inline image data URIs and trims whitespace', () => {
    expect(safeAvatarSrc(' https://social.fkn.app/avatar.png ')).toBe('https://social.fkn.app/avatar.png')
    expect(safeAvatarSrc('data:image/png;base64,iVBOR')).toBe('data:image/png;base64,iVBOR')
  })

  // Mutation: accept only https and data URIs, and every picture Social hands over, a blob of the page, draws nothing.
  it("accepts a blob: URL of this page, the shape of every picture Social hands over, and no other page's", () => {
    vi.stubGlobal('location', { origin: 'https://youtube.fkn.app' })
    expect(safeAvatarSrc(person().picture)).toBe(person().picture)
    expect(safeAvatarSrc('blob:https://evil.example/0b6c7e1a-1f4e-4c55-9a1e-1d2f3a4b5c6d')).toBeNull()
    expect(safeAvatarSrc('blob:https://youtube.fkn.app.evil.example/0b6c7e1a')).toBeNull()
  })

  it('rejects unsafe schemes, relative paths, and empty values', () => {
    expect(safeAvatarSrc('javascript:alert(1)')).toBeNull()
    expect(safeAvatarSrc('http://social.fkn.app/avatar.png')).toBeNull()
    expect(safeAvatarSrc('data:text/html,<svg onload=alert(1)>')).toBeNull()
    expect(safeAvatarSrc('//social.fkn.app/avatar.png')).toBeNull()
    expect(safeAvatarSrc('/avatar.png')).toBeNull()
    expect(safeAvatarSrc('   ')).toBeNull()
    expect(safeAvatarSrc('')).toBeNull()
    expect(safeAvatarSrc(null)).toBeNull()
    expect(safeAvatarSrc(undefined)).toBeNull()
  })
})

describe('avatarInitialOf', () => {
  it("takes what Social calls the person, a friend's nickname included, then their name, then ?", () => {
    expect(avatarInitialOf(person({ displayName: 'buddy', friend: true }))).toBe('B')
    expect(avatarInitialOf(person())).toBe('A')
    expect(avatarInitialOf(person({ displayName: '   ', name: 'carol' }))).toBe('C')
    expect(avatarInitialOf(person({ displayName: '   ', name: '' }))).toBe('?')
  })

  it('keeps multi-codepoint graphemes intact', () => {
    expect(avatarInitialOf(person({ displayName: '👩‍🔬 Ada' }))).toBe('👩‍🔬')
  })
})
