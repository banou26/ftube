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

const header = (...metadataParts: object[]) => {
  const response = structuredClone(fixture.unsubscribed)
  Object.assign(response.header.pageHeaderRenderer.content.pageHeaderViewModel, {
    metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts }] } },
  })
  return normalizeChannel(new YT.Channel(undefined as never, Parser.parseResponse(response as never), true))
}

const counts = (...parts: object[]) => {
  const channel = header(handle, ...parts)
  return [channel.handle, channel.subscriberCountText, channel.videoCountText]
}

const part = (content: string, accessibilityLabel: string, attachmentRuns?: object[]) =>
  ({ text: { content, attachmentRuns }, accessibilityLabel, leadingIcon: { name: '', height: 12, width: 12 } })

it('reads the counts of a channel by their words', () => {
  expect(counts(
    { text: { content: '1.26M subscribers' }, accessibilityLabel: '1.26 million subscribers' },
    { text: { content: '1.5K videos' } },
  )).toEqual(['@BlenderOfficial', '1.26M subscribers', '1.5K videos'])
})

it('names them where icons stand in place of the words', () => {
  expect(counts(part('1.26M1.5K', '1.26 million subscribers, 1.5K videos', [videoIcon])))
    .toEqual(['@BlenderOfficial', '1.26M subscribers', '1.5K videos'])
  expect(counts(part('84.6K1', '84.6 thousand subscribers, 1 video', [videoIcon])))
    .toEqual(['@BlenderOfficial', '84.6K subscribers', '1 video'])
  expect(counts(part('812', '812 subscribers'))).toEqual(['@BlenderOfficial', '812 subscribers', undefined])
})

it('keeps pronouns apart from the counts after them', () => {
  expect(header(handle, { text: { content: 'he' }, tooltip: 'Pronouns: he (English)' }, part('470502', '470 subscribers, 502 videos', [videoIcon])))
    .toMatchObject({ pronouns: 'he', subscriberCountText: '470 subscribers', videoCountText: '502 videos' })
  expect(header(handle).pronouns).toBeUndefined()
})

// an artist's topic channel, which has neither a handle nor subscribers
it('does not take a number of videos for subscribers', () => {
  const topic = header(part('445', '445 videos'))
  expect(topic.videoCountText).toBe('445 videos')
  expect(topic.subscriberCountText).toBeUndefined()
})
