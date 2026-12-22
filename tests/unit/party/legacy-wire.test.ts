import { describe, expect, it } from 'vite-plus/test'

import { read, write } from '../../../src/party/legacy-wire'

const player = { paused: false, time: 12.5, rate: 1.5, at: 1_000 }
const follow = (d: unknown) => ({ wt: 1, t: 'f', f: 'follow', d })

describe('the messages from before the shared library', () => {
  it.each([
    ['nav', { t: 'nav', path: '/watch?v=abc' }, follow({ t: 'nav', path: '/watch?v=abc' })],
    ['playback', { t: 'playback', s: player }, follow({ t: 'playback', s: player })],
    ['state', { t: 'state', path: '/watch?v=abc', s: player }, follow({ t: 'state', path: '/watch?v=abc', s: player })],
    ['chat', { t: 'chat', text: 'ready' }, { wt: 1, t: 'f', f: 'chat', d: 'ready' }],
    ['name', { t: 'name', name: 'Sam' }, { wt: 1, t: 'name', name: 'Sam' }],
    ['social', { t: 'social', p: '{"t":"social.hello","v":1}' }, { wt: 1, t: 'social', p: '{"t":"social.hello","v":1}' }],
    ['ping', { t: 'ping', n: 3, at: 500 }, { wt: 1, t: 'ping', n: 3, at: 500 }],
    ['pong', { t: 'pong', n: 3, at: 500, host: 520 }, { wt: 1, t: 'pong', n: 3, at: 500, leader: 520 }],
  ])('carries %s both ways', (_kind, old, frame) => {
    expect(JSON.parse(read(JSON.stringify(old)))).toMatchObject(frame)
    // an old tab reads it, whatever else is in it, and a new one gets the library's frame back
    expect(JSON.parse(write(JSON.stringify(frame)))).toMatchObject(old)
    expect(JSON.parse(read(write(JSON.stringify(frame))))).toMatchObject(frame)
  })

  it('leaves everything else alone', () => {
    for (const text of ['not json', '3', 'null', '{"t":"later"}', '{"wt":1,"t":"leader","to":"a"}', '{"wt":1,"t":"f","f":"queue","d":{"t":"nav"}}', '{"wt":1,"t":"f","f":"follow","d":null}']) {
      expect([read(text), write(text)]).toEqual([text, text])
    }
  })
})
