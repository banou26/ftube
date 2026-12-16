import { describe, expect, it } from 'vite-plus/test'

import { firstCreatorReply, replyLabel } from '../../../src/comments/reply-branch'

describe('reply previews', () => {
  const viewer = { id: 'viewer', author: { id: 'v' }, text: 'Great work', isHearted: true }
  const creator = { id: 'first', author: { id: 'c' }, text: 'Thanks!', isCreator: true }

  it('uses only the first available direct creator reply and never treats a heart as authorship', () => {
    const nested = { ...viewer, replies: [creator] }
    expect(firstCreatorReply([nested, viewer])).toBeUndefined()
    const deleted = { ...creator, id: 'deleted', author: null, text: '[deleted]' }
    expect(firstCreatorReply([deleted, { ...creator, text: '  ' }, creator, { ...creator, id: 'later' }])).toBe(creator)
  })

  it('keeps a creator reply composed entirely of a custom emoji', () => {
    const emoji = { ...creator, text: '', runs: [{ emojiUrl: 'emoji.png' }] }
    expect(firstCreatorReply([emoji])).toBe(emoji)
  })

  it('names pending branches without reporting a misleading zero', () => {
    expect(replyLabel(0)).toBe('Replies')
    expect(replyLabel(1)).toBe('1 reply')
    expect(replyLabel(12)).toBe('12 replies')
  })
})
