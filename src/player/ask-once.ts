/**
 * Has the browser asked about each picture and each sound once, as the answer for both together is that for each alone. Shaka asks
 * about every pair, one after the other. For a video in 4K that is 168 times, which took the window of an Android app 11 to 22 s and
 * Chrome on that phone half a second (measured 2026-12-26). Shaka's own work on each pair stays, which `evenAudioBitrates` spares it
 * for the languages of a dubbed video.
 */
export const askOnce = (capabilities: Pick<MediaCapabilities, 'decodingInfo'>) => {
  const ask = capabilities.decodingInfo.bind(capabilities)
  const answers = new Map<string, ReturnType<typeof ask>>()
  const once = (about: MediaDecodingConfiguration) => {
    // a sound's data rate changes no answer
    const key = JSON.stringify({ ...about, audio: about.audio && { ...about.audio, bitrate: 0 } })
    const answer = answers.get(key) ?? ask(about)
    answers.set(key, answer)
    return answer
  }
  capabilities.decodingInfo = async (about) => {
    const { audio, video, ...rest } = about
    if (!audio || !video) return once(about)
    const [picture, sound] = await Promise.all([once({ ...rest, video }), once({ ...rest, audio })])
    return {
      ...picture,
      supported: picture.supported && sound.supported,
      smooth: picture.smooth && sound.smooth,
      powerEfficient: picture.powerEfficient && sound.powerEfficient,
    }
  }
}
