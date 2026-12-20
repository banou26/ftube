import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  clearCommentTranslationCache,
  formatCommentLanguageName,
  resolveCommentTargetLanguage,
  resolvePreferredCommentLanguages,
  shouldOfferCommentTranslation,
  translateCommentCached,
} from '../../../src/comments/translate'
import { base64Bytes, encodeCommentTranslateAction, protoField } from '../../../src/sources/youtube/protobuf'

const decodeUtf8 = (value: Uint8Array | number | undefined) => {
  expect(value).toBeInstanceOf(Uint8Array)
  return new TextDecoder().decode(value as Uint8Array)
}

describe('encodeCommentTranslateAction', () => {
  it('encodes InnerTube type 22 comment translation payloads with URL-safe base64url characters', () => {
    const token = encodeCommentTranslateAction('また良い曲作りましたなAyase氏🔥 1:23', 'ja-en'.slice(3))
    const decodedToken = decodeURIComponent(token)
    expect(decodedToken).not.toMatch(/[+/]/)

    const bytes = base64Bytes(token)
    expect(protoField(bytes, [1])).toBe(22)
    expect(protoField(bytes, [2])).toBe(2)
    expect(decodeUtf8(protoField(bytes, [31, 3, 1, 1]))).toBe('また良い曲作りましたなAyase氏🔥 1:23')
    expect(decodeUtf8(protoField(bytes, [31, 4]))).toBe('en')
  })
})

describe('resolveCommentTargetLanguage', () => {
  it('prefers valid explicit overrides and falls back to normalized browser languages', () => {
    expect(resolveCommentTargetLanguage('ja', ['en-US'])).toBe('ja')
    expect(resolveCommentTargetLanguage('pt_br', ['en-US'])).toBe('pt-BR')
    expect(resolveCommentTargetLanguage(undefined, ['fr-FR', 'en-US'])).toBe('fr')
    expect(resolveCommentTargetLanguage(undefined, ['zh-TW', 'en-US'])).toBe('zh-TW')
    expect(resolveCommentTargetLanguage('not a lang!', [])).toBe('en')
  })
})

describe('resolvePreferredCommentLanguages', () => {
  it('normalizes and deduplicates browser preferred languages while honoring explicit overrides', () => {
    expect(resolvePreferredCommentLanguages('ja', ['en-US', 'de-DE'])).toEqual(['ja'])
    expect(resolvePreferredCommentLanguages('pt_br', ['en-US'])).toEqual(['pt-BR'])
    expect(resolvePreferredCommentLanguages(undefined, ['fr-FR', 'fr-CA', 'en-US', 'zh-TW', 'zh-CN'])).toEqual([
      'fr',
      'en',
      'zh-TW',
      'zh-CN',
    ])
    expect(resolvePreferredCommentLanguages('not a lang!', [])).toEqual(['en'])
  })
})

describe('formatCommentLanguageName', () => {
  it('returns readable English names for common and regional BCP-47 tags', () => {
    expect(formatCommentLanguageName('en')).toBe('English')
    expect(formatCommentLanguageName('ja')).toBe('Japanese')
    expect(formatCommentLanguageName('fr')).toBe('French')
    expect(formatCommentLanguageName('pt-BR')).toContain('Portuguese')
  })
})

describe('shouldOfferCommentTranslation', () => {
  it('detects non-Latin comments when targeting a Latin language and vice versa', () => {
    expect(shouldOfferCommentTranslation('また良い曲作りましたなAyase氏', 'en')).toBe(true)
    expect(shouldOfferCommentTranslation('你好世界，这个视频真棒！非常喜欢。', 'en')).toBe(true)
    expect(shouldOfferCommentTranslation('정말 좋은 영상이네요 감사합니다', 'en')).toBe(true)
    expect(shouldOfferCommentTranslation('Очень крутое видео, спасибо автор!', 'en')).toBe(true)
    expect(shouldOfferCommentTranslation('Great track! Thanks for watching everyone', 'ja')).toBe(true)
    expect(shouldOfferCommentTranslation('また良い曲作りましたなAyase氏', 'ja')).toBe(false)
    expect(shouldOfferCommentTranslation('こんにちは世界', 'zh-TW')).toBe(true)
    expect(shouldOfferCommentTranslation('这个视频太棒了非常喜欢', 'ja')).toBe(true)
  })

  it('detects common Latin-script languages cleanly while avoiding English false positives', () => {
    expect(shouldOfferCommentTranslation('¡Qué buen video, me encanta mucho!', 'en')).toBe(true)
    expect(shouldOfferCommentTranslation("C'est vraiment incroyable cette vidéo, merci beaucoup !", 'en')).toBe(true)
    expect(shouldOfferCommentTranslation('Das ist wirklich ein großartiges Video, vielen Dank!', 'en')).toBe(true)
    expect(shouldOfferCommentTranslation('Esse vídeo está muito bom, obrigado pelo trabalho!', 'en')).toBe(true)
    expect(shouldOfferCommentTranslation('Great track!', 'en')).toBe(false)
    expect(shouldOfferCommentTranslation('Thanks for watching everyone', 'en')).toBe(false)
    expect(shouldOfferCommentTranslation('Totally agree', 'en')).toBe(false)
    expect(shouldOfferCommentTranslation('Glad you liked it', 'en')).toBe(false)
    expect(shouldOfferCommentTranslation('Ayase', 'en')).toBe(false)
  })

  it('skips translation when text matches any preferred language and offers it otherwise', () => {
    expect(shouldOfferCommentTranslation('Das ist wirklich ein großartiges Video, vielen Dank!', 'en', ['en', 'de'])).toBe(false)
    expect(shouldOfferCommentTranslation('Great track! Thanks for watching everyone', 'en', ['en', 'de'])).toBe(false)
    expect(shouldOfferCommentTranslation('また良い曲作りましたなAyase氏', 'en', ['en', 'de'])).toBe(true)
    expect(shouldOfferCommentTranslation('¡Qué buen video, me encanta mucho!', 'en', ['en', 'de'])).toBe(true)
    expect(shouldOfferCommentTranslation('また良い曲作りましたなAyase氏', 'en', ['en', 'ja'])).toBe(false)
    expect(shouldOfferCommentTranslation('你好世界，这个视频真棒！非常喜欢。', 'en', ['en', 'ja'])).toBe(true)
    expect(shouldOfferCommentTranslation('Das ist wirklich ein großartiges Video, vielen Dank!', 'fr', ['fr'])).toBe(true)
    expect(shouldOfferCommentTranslation("C'est vraiment incroyable cette vidéo, merci beaucoup !", 'fr', ['fr'])).toBe(false)
  })

  it('ignores non-linguistic noise such as timestamps, URLs, mentions, and emojis', () => {
    expect(shouldOfferCommentTranslation('🔥🎉💯', 'en')).toBe(false)
    expect(shouldOfferCommentTranslation('@user https://youtu.be/dQw4w9WgXcQ 1:23 👍', 'en')).toBe(false)
    expect(shouldOfferCommentTranslation('12:34 - 15:00', 'ja')).toBe(false)
  })
})

describe('translateCommentCached', () => {
  afterEach(() => {
    clearCommentTranslationCache()
    vi.restoreAllMocks()
  })

  it('caches translations, deduplicates in-flight requests, and skips caching failures', async () => {
    let calls = 0
    const deferred: (() => void)[] = []
    const fetcher = vi.fn((text: string, lang: string) => new Promise<string>((resolve) => {
      calls += 1
      deferred.push(() => resolve(`${lang}:${text}`))
    }))

    const first = translateCommentCached('こんにちは', 'en', fetcher)
    const second = translateCommentCached('こんにちは', 'en', fetcher)
    expect(calls).toBe(1)
    deferred.shift()!()
    await expect(Promise.all([first, second])).resolves.toEqual(['en:こんにちは', 'en:こんにちは'])

    // Subsequent call resolves from cache without calling fetcher again.
    await expect(translateCommentCached('こんにちは', 'en', fetcher)).resolves.toBe('en:こんにちは')
    expect(calls).toBe(1)

    // Failures are not cached so subsequent retries can succeed.
    let attempt = 0
    const flaky = vi.fn(async () => {
      attempt += 1
      if (attempt === 1) throw new Error('temporary failure')
      return 'Recovered'
    })
    await expect(translateCommentCached('失敗', 'en', flaky)).rejects.toThrow('temporary failure')
    await expect(translateCommentCached('失敗', 'en', flaky)).resolves.toBe('Recovered')
    expect(attempt).toBe(2)

    // Synchronous fetcher throws also release in-flight state rather than poisoning retries.
    let syncAttempt = 0
    const syncFlaky = vi.fn(() => {
      syncAttempt += 1
      if (syncAttempt === 1) throw new Error('sync throw')
      return Promise.resolve('Recovered sync')
    })
    await expect(translateCommentCached('同期失敗', 'en', syncFlaky)).rejects.toThrow('sync throw')
    await expect(translateCommentCached('同期失敗', 'en', syncFlaky)).resolves.toBe('Recovered sync')
    expect(syncAttempt).toBe(2)
  })

  it('bounds concurrent upstream translation requests to 3 and evicts oldest entries past 500', async () => {
    let active = 0
    let maxActive = 0
    const releases: (() => void)[] = []
    const fetcher = (text: string) => new Promise<string>((resolve) => {
      active += 1
      maxActive = Math.max(maxActive, active)
      releases.push(() => {
        active -= 1
        resolve(`t:${text}`)
      })
    })

    const batch = Array.from({ length: 7 }, (_, i) => translateCommentCached(`msg-${i}`, 'en', fetcher))
    await vi.waitFor(() => expect(releases).toHaveLength(3))
    expect(maxActive).toBe(3)

    let done = false
    const all = Promise.all(batch).finally(() => { done = true })
    while (!done) {
      if (releases.length > 0) {
        releases.shift()!()
      } else {
        await Promise.resolve()
      }
    }
    await expect(all).resolves.toHaveLength(7)
    expect(maxActive).toBe(3)

    clearCommentTranslationCache()
    let calls = 0
    const countFetcher = async (text: string) => {
      calls += 1
      return `x:${text}`
    }
    for (let i = 0; i < 501; i += 1) {
      await translateCommentCached(`item-${i}`, 'en', countFetcher)
    }
    expect(calls).toBe(501)
    // item-500 is still cached; item-0 was evicted past 500.
    await translateCommentCached('item-500', 'en', countFetcher)
    expect(calls).toBe(501)
    await translateCommentCached('item-0', 'en', countFetcher)
    expect(calls).toBe(502)
  })
})
