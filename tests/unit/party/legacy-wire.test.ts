import { describe, expect, it } from 'vite-plus/test'

import { read } from '../../../src/party/legacy-wire'

const player = { paused: false, time: 12.5, rate: 1.5, at: 1_000 }
const follow = (d: unknown) => ({ wt: 1, t: 'f', f: 'follow', d })

describe('the messages of a tab from before December 26', () => {
  it.each([
    ['nav', { t: 'nav', path: '/watch?v=abc' }, follow({ t: 'nav', path: '/watch?v=abc' })],
    ['playback', { t: 'playback', s: player }, follow({ t: 'playback', s: player })],
    ['state', { t: 'state', path: '/watch?v=abc', s: player }, follow({ t: 'state', path: '/watch?v=abc', s: player })],
    ['chat', { t: 'chat', text: 'ready' }, { wt: 1, t: 'f', f: 'chat', d: 'ready' }],
  ])('are read: %s', (_kind, old, frame) => {
    expect(JSON.parse(read(JSON.stringify(old)))).toEqual(frame)
  })

  it('leaves everything else alone', () => {
    for (const text of ['not json', '3', 'null', '{"t":"later"}', '{"wt":1,"t":"leader","to":"a"}', '{"wt":1,"t":"f","f":"queue","d":{"t":"nav"}}', '{"wt":1,"t":"f","f":"follow","d":null}']) {
      expect(read(text)).toBe(text)
    }
  })
})
