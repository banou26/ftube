import { beforeEach, describe, expect, it } from 'vite-plus/test'

import { appendQueueEntry, clearQueue, getQueue, insertQueueEntry, moveInQueue, nextInQueueIndex, previousInQueueIndex, removeFromQueue, replaceQueue, restoreQueue, setQueueIndex, syncQueueVideo } from '../../../src/player/queue'

describe('local playback queue', () => {
  beforeEach(() => {
    clearQueue()
  })

  it('appends unique entries in order and ignores duplicates', () => {
    expect(appendQueueEntry({ id: 'v1', title: 'First' })).toBe(true)
    expect(appendQueueEntry({ id: 'v2', title: 'Second' })).toBe(true)
    expect(appendQueueEntry({ id: 'v1', title: 'Duplicate' })).toBe(false)
    expect(getQueue().items.map(item => item.id)).toEqual(['v1', 'v2'])
  })

  it('updates currentIndex cleanly across removals and reorders', () => {
    appendQueueEntry({ id: 'v1', title: 'First' })
    appendQueueEntry({ id: 'v2', title: 'Second' })
    appendQueueEntry({ id: 'v3', title: 'Third' })
    setQueueIndex(1)

    moveInQueue(0, 2)
    expect(getQueue().items.map(item => item.id)).toEqual(['v2', 'v3', 'v1'])
    expect(getQueue().currentIndex).toBe(0)

    moveInQueue(2, 0)
    expect(getQueue().items.map(item => item.id)).toEqual(['v1', 'v2', 'v3'])
    expect(getQueue().currentIndex).toBe(1)

    removeFromQueue(0)
    expect(getQueue().items.map(item => item.id)).toEqual(['v2', 'v3'])
    expect(getQueue().currentIndex).toBe(0)
    expect(nextInQueueIndex()).toBe(1)

    removeFromQueue(0)
    expect(getQueue().items.map(item => item.id)).toEqual(['v3'])
    expect(getQueue().currentIndex).toBe(-1)
    expect(nextInQueueIndex()).toBe(0)
  })

  it('keeps next pointing to the following entry when removing the playing item from the middle', () => {
    appendQueueEntry({ id: 'a', title: 'A' })
    appendQueueEntry({ id: 'b', title: 'B' })
    appendQueueEntry({ id: 'c', title: 'C' })
    setQueueIndex(1)
    removeFromQueue(1)
    expect(getQueue().currentIndex).toBe(-1)
    expect(nextInQueueIndex()).toBe(1)
    expect(getQueue().items[nextInQueueIndex()!]?.id).toBe('c')
    expect(previousInQueueIndex()).toBe(0)
  })

  it('syncs active index by videoId and clears active state on unrelated videos', () => {
    appendQueueEntry({ id: 'v1', title: 'First' })
    appendQueueEntry({ id: 'v2', title: 'Second' })
    syncQueueVideo('v2')
    expect(getQueue().currentIndex).toBe(1)
    syncQueueVideo('unrelated')
    expect(getQueue().currentIndex).toBe(-1)
  })

  it('takes other videos, and goes on after the one that plays, or else where it is told to', () => {
    appendQueueEntry({ id: 'v1', title: 'First' })
    const items = ['v2', 'v3', 'v4'].map(id => ({ id, title: id }))
    replaceQueue({ items, resumeIndex: 2 }, 'v2')
    expect(getQueue()).toEqual({ items, currentIndex: 0, resumeIndex: 1 })
    replaceQueue({ items, resumeIndex: 2 }, 'unrelated')
    expect(getQueue()).toEqual({ items, currentIndex: -1, resumeIndex: 2 })
    // the party's queue stays the same one as long as nobody changes what is in it
    syncQueueVideo('v4')
    expect(getQueue().items).toBe(items)
  })

  it('inserts removed entries back cleanly and preserves newer items when restoring a cleared queue', () => {
    appendQueueEntry({ id: 'v1', title: 'First' })
    appendQueueEntry({ id: 'v2', title: 'Second' })
    setQueueIndex(0)

    removeFromQueue(1)
    appendQueueEntry({ id: 'v3', title: 'Third' })
    insertQueueEntry({ id: 'v2', title: 'Second' }, 1, false)
    expect(getQueue().items.map(item => item.id)).toEqual(['v1', 'v2', 'v3'])
    expect(getQueue().currentIndex).toBe(0)

    const beforeClear = getQueue()
    clearQueue()
    appendQueueEntry({ id: 'v4', title: 'Fourth' })
    restoreQueue(beforeClear)
    expect(getQueue().items.map(item => item.id)).toEqual(['v1', 'v2', 'v3', 'v4'])
  })
})
