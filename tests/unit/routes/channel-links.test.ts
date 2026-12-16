import { describe, expect, it } from 'vite-plus/test'

import { channelLinks } from '../../../src/routes/channel-links'

describe('channel links shared by the banner and About', () => {
  it('unwraps redirects, keeps creator order, and counts each usable destination once', () => {
    const profile = 'https://www.example.org/profile?item=x%20y'
    expect(channelLinks([
      { title: '  Artist profile  ', url: `https://www.youtube.com/redirect?q=${encodeURIComponent(profile)}`, displayUrl: 'example.org/profile' },
      { title: 'Profile repeated', url: profile },
      { title: 'Journal', url: 'http://journal.example' },
      { title: '  ', url: 'https://example.org/other' },
    ])).toEqual([
      { title: 'Artist profile', url: profile, host: 'example.org', displayUrl: 'example.org/profile' },
      { title: 'Journal', url: 'http://journal.example/', host: 'journal.example' },
      { title: 'example.org', url: 'https://example.org/other', host: 'example.org' },
    ])
  })

  it('drops malformed, credentialed and non-web destinations even if the display text looks valid', () => {
    const unsafe = [
      '/relative', 'bad address', 'data:text/plain,example', 'javascript:void(0)', 'file:///example',
      'https://www.youtube.com/redirect?q=javascript%3Avoid%280%29',
      'https://www.example.org@other.example/', 'https://some:secret@example.org/',
    ]
    expect(channelLinks(unsafe.map(url => ({ title: 'Profile', displayUrl: 'example.org', url })))).toEqual([])
    expect(channelLinks()).toEqual([])
  })
})
