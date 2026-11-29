import { describe, expect, it } from 'vite-plus/test'

import {
  INTERFACE_ACCEPT_LANGUAGE,
  INTERFACE_LANGUAGE,
  withInterfaceLanguage,
  withLanguage,
} from '../../../src/engine/accept-language'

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
