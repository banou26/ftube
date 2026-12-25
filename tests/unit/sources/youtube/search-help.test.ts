import { describe, expect, it } from 'vite-plus/test'

// via the package surface: `exports` does not publish dist/, so a deep import does not resolve
import { Parser, YT } from 'youtubei.js'

import { createYoutubeSource } from '../../../../src/sources/youtube'
import { normalizeSearchHelp } from '../../../../src/sources/youtube/search-help'
import fixture from '../../fixtures/search-help.json'

/* search-help.json holds two signed-out answers from the United States, captured on 2026-12-25 and cut to the panel:
   `held` for "suicide prevention", whose results youtube.com holds back, and `over` for "domestic violence help", whose
   results follow it. */

const helpOf = async (answer: unknown) => {
  const source = createYoutubeSource({
    fetch: globalThis.fetch,
    createClient: async () => ({
      search: async () => new YT.Search(undefined as never, Parser.parseResponse(answer as never), true),
    }) as never,
  })
  return (await source.search('help')).help
}

describe('the helpline over a search', () => {
  it('reads the panel that stands in place of the results, and the way to them', async () => {
    expect(await helpOf(fixture.held)).toEqual({
      title: 'You\'re not alone',
      body: 'If you or someone you know is having a hard time, talk to somebody today.',
      links: [
        { kind: 'WEBSITE', label: '988 Suicide and Crisis Lifeline', url: 'https://988lifeline.org/' },
        { kind: 'CHAT', label: 'Chat', url: 'https://chat.988lifeline.org/' },
        { kind: 'PHONE', label: 'Call 988', url: 'tel:988' },
      ],
      details: 'Free · Confidential · Hours: Available 24 hours',
      notice: 'The following results may be about suicide or self-harm.',
      showLabel: 'Show anyway',
    })
  })

  it('reads the panel over ordinary results', async () => {
    expect(await helpOf(fixture.over)).toEqual({
      title: 'You\'re not alone',
      links: [
        {
          kind: 'WEBSITE',
          label: 'National Domestic Violence Hotline',
          url: 'https://www.thehotline.org/?utm_source=youtube&utm_medium=organic&utm_campaign=domestic_violence',
        },
        { kind: 'CHAT', label: 'Chat', url: 'https://www.thehotline.org/' },
        { kind: 'PHONE', label: 'Call 1-800-799-SAFE (7233)', url: 'tel:18007997233' },
      ],
      details: 'Free · Confidential · Hours: Available 24 hours',
    })
  })

  it.each([
    ['Call 1 (866) 662-1235', 'tel:18666621235'],
    ['電話 0570-064-556', 'tel:0570064556'],
    ['Call +44 20 7946 0000', 'tel:+442079460000'],
    // more than one number: nothing says which one answers
    ['Call 116 123 (24/7)', undefined],
    ['Call 0800 111 0 111 or 0800 111 0 222', undefined],
    ['Call', undefined],
  ])('dials %s as %s', (label, url) => {
    const help = normalizeSearchHelp([{ type: 'EmergencyOnebox', first_option: { title: { text: 'Help' }, contacts: [{ text: label }] } }])
    expect(help?.links).toEqual([{ kind: 'PHONE', label, url }])
  })

  it('asks for the results held back as youtube.com does, together with the filters', async () => {
    const asked: unknown[] = []
    const source = createYoutubeSource({
      fetch: globalThis.fetch,
      createClient: async () => ({
        actions: { execute: async (_: string, args: { params?: string }) => (asked.push(args.params), {}) },
      }) as never,
    })
    await source.search('help', { anyway: true })
    await source.search('help', { anyway: true, type: 'VIDEO' })
    await source.search('help', { anyway: true, type: 'PLAYLIST' })
    await source.search('help', { anyway: true, exact: true })
    expect(asked).toEqual(['8AEB', 'EgIQAfABAQ==', 'EgIQA_ABAQ==', 'QgIIAfABAQ=='])
  })
})
