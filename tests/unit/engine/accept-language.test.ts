import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  INTERFACE_ACCEPT_LANGUAGE,
  INTERFACE_LANGUAGE,
  ownLanguage,
  withInterfaceLanguage,
  withLanguage,
} from '../../../src/engine/accept-language'

afterEach(() => { vi.unstubAllGlobals() })

it('a browser has a language of its own when its first one is not English', () => {
  const own = (language: string) => {
    vi.stubGlobal('navigator', { language })
    return ownLanguage()
  }
  expect(['fr-FR', 'de', 'zh-Hant-TW', 'enm'].map(own)).toEqual(['fr-FR', 'de', 'zh-Hant-TW', 'enm'])
  expect(['en', 'en-US', 'EN-gb'].map(own)).toEqual([undefined, undefined, undefined])
})

describe('accept-language headers', () => {
  it('adds the browser languages when Accept-Language is absent', () => {
    expect(withLanguage({ 'x-test': '1' }, ['fr-FR', 'fr', 'en-US'])).toEqual({
      'x-test': '1',
      'accept-language': 'fr-FR,fr;q=0.9,en-US;q=0.8',
    })
  })

  it('preserves an explicit Accept-Language in withLanguage', () => {
    expect(withLanguage({ 'Accept-Language': 'ja-JP' }, ['fr-FR'])).toEqual({ 'Accept-Language': 'ja-JP' })
  })

  it('normalizes YouTube interface metadata requests to English', () => {
    expect(INTERFACE_LANGUAGE).toBe('en')
    expect(INTERFACE_ACCEPT_LANGUAGE).toBe('en-US,en;q=0.9')
    expect(withInterfaceLanguage({ 'x-test': '1' })).toEqual({
      'x-test': '1',
      'accept-language': 'en-US,en;q=0.9',
    })
    expect(withInterfaceLanguage({ 'Accept-Language': 'fr-FR,fr;q=0.9', referer: 'https://www.youtube.com/' })).toEqual({
      referer: 'https://www.youtube.com/',
      'accept-language': 'en-US,en;q=0.9',
    })
    expect(withInterfaceLanguage({ 'accept-language': '*' })).toEqual({
      'accept-language': 'en-US,en;q=0.9',
    })
  })
})
