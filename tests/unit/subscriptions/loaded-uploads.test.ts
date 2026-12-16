import { describe, expect, it } from 'vite-plus/test'

import { loadedUploadCounts } from '../../../src/subscriptions/loaded-uploads'

describe('loaded subscription upload counts', () => {
  it('counts distinct observed uploads without counting live, scheduled or anonymous items', () => {
    const channel = { id: 'UC1' }
    expect([...loadedUploadCounts([
      { id: 'v1', channel },
      { id: 'v1', channel },
      { id: 'v2', channel },
      { id: 'v3', channel, isUpcoming: true },
      { id: 'v4', channel, isLive: true },
      { id: 'v5', channel: { id: 'UC2' } },
      { id: 'v6' },
    ])]).toEqual([['UC1', 2], ['UC2', 1]])
    expect(loadedUploadCounts([]).size).toBe(0)
  })
})
