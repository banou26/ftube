import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { noteAccount } from '../../../src/engine/signed-in'
import { forgetRecommendations, playedShort, recommendationOrder } from '../../../src/feeds/recommendations'
import { watchedStore } from '../../../src/history/watched'
import { updateSettings } from '../../../src/settings'

const items = ['one', 'two', 'three'].map(id => ({ id }))
const picks = (order = recommendationOrder()) => order(items, item => item).map(item => item.id)

beforeEach(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
  })
  noteAccount(false)
})

afterEach(() => {
  noteAccount()
  forgetRecommendations()
  watchedStore.clear()
  updateSettings({ historyPaused: false })
  vi.unstubAllGlobals()
})

it('keeps the current feed still and moves a played Short down only on the next visit', () => {
  const before = recommendationOrder()
  playedShort('one')
  noteAccount(false)
  expect(picks(before)).toEqual(['one', 'two', 'three'])
  expect(picks()).toEqual(['two', 'three', 'one'])
  expect(watchedStore.videos()).toEqual([])
})

it('keeps a return to Home at the same cards until a fresh visit or a clear', () => {
  const first = recommendationOrder('home')
  playedShort('one')
  expect(recommendationOrder('home', false)).toBe(first)
  expect(picks(recommendationOrder('home'))).toEqual(['two', 'three', 'one'])
  forgetRecommendations()
  expect(picks(recommendationOrder('home', false))).toEqual(['one', 'two', 'three'])
})

it('never mixes local and account recommendations or carries recent Shorts across account changes', () => {
  watchedStore.add({ id: 'one', title: 'One' })
  expect(picks()).toEqual(['two', 'three', 'one'])
  noteAccount(true)
  expect(picks()).toEqual(['one', 'two', 'three'])
  playedShort('two')
  expect(picks()).toEqual(['one', 'three', 'two'])
  noteAccount(false)
  expect(picks()).toEqual(['two', 'three', 'one'])
})

it('does not remember a new Short with watch history paused', () => {
  updateSettings({ historyPaused: true })
  playedShort('one')
  updateSettings({ historyPaused: false })
  expect(picks()).toEqual(['one', 'two', 'three'])
})

it('rotates only on a fresh visit and does not need writable storage', () => {
  expect(picks(recommendationOrder('shorts'))).toEqual(['one', 'two', 'three'])
  const second = picks(recommendationOrder('shorts'))
  expect(second).toEqual(['two', 'three', 'one'])
  expect(picks(recommendationOrder('shorts', false))).toEqual(second)
  expect(picks(recommendationOrder('explore'))).toEqual(['one', 'two', 'three'])
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('unavailable') } })
  expect(picks(recommendationOrder('shorts'))).toEqual(['one', 'two', 'three'])
})
