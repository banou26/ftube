import type { SourceShortPill } from '../types'

const BUTTON = 'title,titleFormatted/content,onTap/innertubeCommand(commandMetadata/webCommandMetadata/url,reelWatchEndpoint/playlistId,showEngagementPanelEndpoint/identifier/tag)'
const ITEM = `playerDisclosureViewModel/text,shortsDisclosuresViewModel/disclosures/content,reelCarouselViewModel/buttonViewModels/reelCarouselButtonViewModel/buttonViewModel/buttonViewModel(${BUTTON})`
const PANEL = `overlay/reelPlayerOverlayRenderer/playerOverlay/reelPlayerOverlayViewModel/metapanel/reelMetapanelViewModel/metadataItems(${ITEM})`
const HOW_THIS_WAS_MADE = 'engagementPanels/engagementPanelSectionListRenderer/content/structuredDescriptionContentRenderer/items/howThisWasMadeSectionViewModel'

/** What youtube.com's Shorts player asks for a Short, cut down to what is read here: 1 KB in place of 60 to 630 (2026-12-25). */
export const SHORT_OVERLAY = `/reel/reel_item_watch?$fields=${PANEL},${HOW_THIS_WAS_MADE}` as const

type Button = {
  title?: string
  titleFormatted?: { content?: string }
  onTap?: {
    innertubeCommand?: {
      commandMetadata?: { webCommandMetadata?: { url?: string } }
      reelWatchEndpoint?: { playlistId?: string }
      showEngagementPanelEndpoint?: { identifier?: { tag?: string } }
    }
  }
}

type Item = {
  playerDisclosureViewModel?: { text?: string }
  shortsDisclosuresViewModel?: { disclosures?: { content?: string } }
  reelCarouselViewModel?: { buttonViewModels?: { reelCarouselButtonViewModel?: { buttonViewModel?: { buttonViewModel?: Button } } }[] }
}

type Overlay = {
  overlay?: { reelPlayerOverlayRenderer?: { playerOverlay?: { reelPlayerOverlayViewModel?: { metapanel?: { reelMetapanelViewModel?: { metadataItems?: Item[] } } } } } }
}

const buttonPill = (button: Button | undefined) => {
  const command = button?.onTap?.innertubeCommand
  const url = command?.commandMetadata?.webCommandMetadata?.url
  const playlistId = command?.reelWatchEndpoint?.playlistId
  return {
    // a creator's own sound with a song in it
    text: (button?.titleFormatted?.content ?? button?.title)?.replace(/^Original Sound \(Contains music from: (.+)\)$/, '$1'),
    // a series names the Short it stands on, and its episodes are a playlist; one video in eight has a `pp` of YouTube's own after its id (2026-12-26)
    url: playlistId ? `/playlist?list=${playlistId}` : url?.match(/^\/(?:watch\?v=|shorts\/)[\w-]{11}/)?.[0],
    isSound: command?.showEngagementPanelEndpoint?.identifier?.tag === 'engagement-panel-shorts-audio-pivot' || undefined,
  }
}

/** The small pills under a Short's title, in youtube.com's order. */
export const shortPills = (answer: unknown): SourceShortPill[] =>
  ((answer as Overlay).overlay?.reelPlayerOverlayRenderer?.playerOverlay?.reelPlayerOverlayViewModel?.metapanel?.reelMetapanelViewModel?.metadataItems ?? [])
    .flatMap(item => [
      { text: item.playerDisclosureViewModel?.text },
      { text: item.shortsDisclosuresViewModel?.disclosures?.content },
      ...(item.reelCarouselViewModel?.buttonViewModels ?? []).map(each => buttonPill(each.reelCarouselButtonViewModel?.buttonViewModel?.buttonViewModel)),
    ])
    .filter((pill): pill is SourceShortPill => Boolean(pill.text))
