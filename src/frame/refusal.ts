import type { PlaybackRefusal } from './protocol'

type RawText = string | { simpleText?: string, content?: string, runs?: { text?: string }[] }

type SignInButton = { signInEndpoint?: unknown }

type PlayabilityStatus = {
  status?: string
  reason?: string
  desktopLegacyAgeGateReason?: number
  liveStreamability?: {
    liveStreamabilityRenderer?: {
      offlineSlate?: { liveStreamOfflineSlateRenderer?: { scheduledStartTime?: string, mainText?: RawText } }
      pollDelayMs?: string
    }
  }
  errorScreen?: {
    playerLegacyDesktopYpcOfferRenderer?: { itemTitle?: string, itemThumbnail?: string, offerDescription?: string }
    playerInterstitialRenderer?: {
      content?: {
        interstitialViewModel?: {
          title?: RawText
          description?: RawText
          primaryButton?: { buttonViewModel?: { buttonSize?: string, onTap?: { innertubeCommand?: SignInButton } } }
        }
      }
    }
    playerErrorMessageRenderer?: {
      reason?: RawText
      subreason?: RawText
      proceedButton?: { buttonRenderer?: { navigationEndpoint?: SignInButton } }
    }
  }
}

const textOf = (value: RawText | undefined) => {
  const text = typeof value === 'string'
    ? value
    : value?.simpleText ?? value?.content ?? value?.runs?.map((run) => run.text ?? '').join('')
  return text?.trim() || undefined
}

const widest = (thumbnails: { url?: string, width?: number }[] | undefined) =>
  [...thumbnails ?? []].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]?.url

/**
 * Read an explicit upstream refusal. An incomplete response is a load error.
 * Of the LOGIN_REQUIRED responses only age restrictions and private videos are final.
 */
export const readRefusal = (raw: Record<string, unknown>): PlaybackRefusal => {
  const playability = (raw.playabilityStatus ?? {}) as PlayabilityStatus
  const status = playability.status
  if (typeof status !== 'string' || !status.trim()) throw new Error('The video response is missing its playback status.')
  const screen = playability.errorScreen
  const offer = screen?.playerLegacyDesktopYpcOfferRenderer
  const interstitial = screen?.playerInterstitialRenderer?.content?.interstitialViewModel
  const message = screen?.playerErrorMessageRenderer
  const stream = playability.liveStreamability?.liveStreamabilityRenderer
  const slate = stream?.offlineSlate?.liveStreamOfflineSlateRenderer
  const reason = textOf(playability.reason)
  // "The page needs to be reloaded." is said to a player that YouTube does not take, and another one can (2026-12-25)
  const final = status === 'ERROR' || (status === 'UNPLAYABLE' && !/reloaded/.test(reason ?? ''))
    || (status === 'LOGIN_REQUIRED' && (playability.desktopLegacyAgeGateReason !== undefined || /private/i.test(reason ?? '')))
  const button = interstitial?.primaryButton?.buttonViewModel
  const signIn = button?.onTap?.innertubeCommand?.signInEndpoint !== undefined
    || message?.proceedButton?.buttonRenderer?.navigationEndpoint?.signInEndpoint !== undefined
  const details = raw.videoDetails as { thumbnail?: { thumbnails?: { url?: string, width?: number }[] } } | undefined
  return {
    status,
    title: textOf(slate?.mainText) ?? textOf(offer?.itemTitle) ?? textOf(interstitial?.title) ?? textOf(message?.reason) ?? reason
      ?? (status === 'LOGIN_REQUIRED' ? 'Sign in to watch this video' : 'Video unavailable'),
    description: textOf(offer?.offerDescription) ?? textOf(interstitial?.description) ?? textOf(message?.subreason),
    thumbnail: offer ? widest(details?.thumbnail?.thumbnails) : undefined,
    avatar: textOf(offer?.itemThumbnail),
    signIn: signIn || undefined,
    largeSignIn: (signIn && button?.buttonSize === 'BUTTON_VIEW_MODEL_SIZE_LARGE') || undefined,
    startsAt: Number(slate?.scheduledStartTime) * 1_000 || undefined,
    pollMs: Number(stream?.pollDelayMs) || undefined,
    final,
  }
}

/**
 * Whether YouTube refuses a video for where it was asked from: for the country, or for an address that it takes for a
 * VPN's, as Serie A has it. Only its words tell, and only in English, in which FTube asks /player (measured 2026-12-26).
 */
export const refusesPlace = (raw: Record<string, unknown>) =>
  /in your (?:country|area)|VPN/.test(JSON.stringify(raw.playabilityStatus ?? null))
