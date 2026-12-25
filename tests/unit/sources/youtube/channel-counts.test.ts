import { expect, it } from 'vite-plus/test'

import { Parser, YT } from 'youtubei.js'

import { normalizeChannel } from '../../../../src/sources/youtube/normalize'
import fixture from '../../fixtures/channel-page-header.json'

/* Through the real parser, whose patch in patches/ keeps a part's label. The parts are as youtube.com sent them on 2026-12-25,
   with words to some requests and with icons to others. */

const handle = { text: { content: '@BlenderOfficial' }, enableTruncation: true }
const videoIcon = {
  startIndex: 5,
  length: 0,
  element: { type: { imageType: { image: { sources: [{ customImageSource: { youtubeIconSource: { clientResource: { icon: 'YTICON_OUTLINE_VIDEO_S24' } } } }] } } } },
}

const counts = (...metadataParts: object[]) => {
  const response = structuredClone(fixture.unsubscribed)
  Object.assign(response.header.pageHeaderRenderer.content.pageHeaderViewModel, {
    metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [handle, ...metadataParts] }] } },
  })
  const channel = normalizeChannel(new YT.Channel(undefined as never, Parser.parseResponse(response as never), true))
  return [channel.handle, channel.subscriberCountText, channel.videoCountText]
}

it('reads the counts of a channel by their words', () => {
  expect(counts(
    { text: { content: '1.26M subscribers' }, accessibilityLabel: '1.26 million subscribers' },
    { text: { content: '1.5K videos' } },
  )).toEqual(['@BlenderOfficial', '1.26M subscribers', '1.5K videos'])
})

it('names them where icons stand in place of the words', () => {
  const part = (content: string, accessibilityLabel: string, attachmentRuns?: object[]) =>
    ({ text: { content, attachmentRuns }, accessibilityLabel, leadingIcon: { name: '', height: 12, width: 12 } })
  expect(counts(part('1.26M1.5K', '1.26 million subscribers, 1.5K videos', [videoIcon])))
    .toEqual(['@BlenderOfficial', '1.26M subscribers', '1.5K videos'])
  expect(counts(part('84.6K1', '84.6 thousand subscribers, 1 video', [videoIcon])))
    .toEqual(['@BlenderOfficial', '84.6K subscribers', '1 video'])
  expect(counts(part('812', '812 subscribers'))).toEqual(['@BlenderOfficial', '812 subscribers', undefined])
})
