import { describe, expect, it } from 'vite-plus/test'

import { insertAtCursor } from '../../../src/components/insert-at-cursor'

describe('insertAtCursor', () => {
  it('inserts an emoji at the start, middle, and end of a draft', () => {
    expect(insertAtCursor('hello world', 0, 0, '🔥')).toEqual({ value: '🔥hello world', cursor: 2 })
    expect(insertAtCursor('hello world', 5, 5, ' 👏')).toEqual({ value: 'hello 👏 world', cursor: 8 })
    expect(insertAtCursor('hello', 5, 5, '❤️')).toEqual({ value: 'hello❤️', cursor: 7 })
  })

  it('replaces a selected range and clamps out-of-range offsets', () => {
    expect(insertAtCursor('nice [bad] video', 5, 10, '🔥')).toEqual({ value: 'nice 🔥 video', cursor: 7 })
    expect(insertAtCursor('hi', -5, 99, '🎉')).toEqual({ value: '🎉', cursor: 2 })
    expect(insertAtCursor('', 0, 0, '🚀')).toEqual({ value: '🚀', cursor: 2 })
  })
})
