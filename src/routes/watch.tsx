import type { ComponentChildren } from 'preact'
import type { WatchTab } from '../components/watch-side-tabs'
import type { WatchActionId } from '../components/watch-actions-layout'
import type { PlaylistPanelData } from '../components/playlist-panel'
import type { LiveChatEmoji, RelatedVideosQuery } from '../generated/graphql'
import type { ClipRange } from '../player/clips'

import type { VideoCardData } from '../components/video-card'

import { css } from '@emotion/react'
import { Flag, FolderPlus, Sparkles } from 'lucide-react'
import { Suspense } from 'preact/compat'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useClient, useQuery } from 'urql'
import { Link, useLocation, useSearch } from 'wouter'

import { Check, Comments as CommentsIcon, Downloads, More, Save, Share as Share2 } from '../components/symbols'
import { stickyPlayerStyle, useStickyPlayer } from '../player/sticky-player'
import { WatchSideTabs, useFullscreenChat } from '../components/watch-side-tabs'
import { WatchLaterButton } from '../components/watch-later'
import { WatchFacts } from '../components/watch-facts'
import { useBackCloses } from '../components/ui/back-closes'
import { Dialog } from '../components/ui/dialog'
import { formatCompact } from '../components/format'
import { useDocumentTitle, useMediaQuery } from '../app'
import { AvatarStack, BylineNames, CollaboratorsButton } from '../components/byline'
import { ChatReplay, ChatReplayTeaser } from '../components/chat-replay'
import { CreatorLink } from '../components/creator-link'
import { DataFailure } from '../components/data-failure'
import { ErrorBoundary, useRetryWhenOnline } from '../components/ui/error-boundary'
import DescriptionBox from '../components/description-box'
import { isDismissedVideo, useDismissed } from '../components/dismissed-videos'
import { lazyRoute } from '../components/lazy-route'
import { matchesGlobalFeedRules } from '../feeds/filter'
import { useFeedViewSettings } from '../feeds/settings'
import { OpenOriginalOnceButton } from '../components/open-original-once'
import { GroupsDialog } from '../components/groups-button'
import { HypeDialog, type HypeAwardResult } from '../components/hype-dialog'
import { actionTooltipStyle, LikePill } from '../components/like-pill'
import LiveChat, { LiveChatTeaser } from '../components/live-chat'
import { useOverScreenSettings } from '../components/over-screen-messages'
import { openDownloadDialog } from '../downloads/store'
import { PlaylistCard } from '../components/playlist-card'
import { PHONE_SIDEWAYS } from '../components/phone-navigation'
import PlaylistPanel from '../components/playlist-panel'
import { QueuePanel } from '../components/queue-panel'
import { Rail } from '../components/rail'
import { RichText } from '../components/rich-text'
import { MembersOnly } from '../components/row-marks'
import SaveMenu, { SaveDialog } from '../components/save-menu'
import ShareDialog from '../components/share-dialog'
import SubscribeButton, { subscribeStyle } from '../components/subscribe-button'
import { computeVisibleWatchActions } from '../components/watch-actions-layout'
import { FeedSentinel } from '../components/use-infinite-feed'
import { COMPACT_CARD_PITCH_PX, computeEndOfCommentsSplit, DEFAULT_SIDEBAR_FIT_COUNT, MIN_SIDEBAR_FIT_COUNT } from '../components/watch-end-suggestions'
import { useQuickShare } from '../components/use-quick-share'
import { VerifiedBadge } from '../components/verified-badge'
import { VideoCard, VideoCardSkeleton } from '../components/video-card'
import { VideoCardCompact, VideoCardCompactSkeleton } from '../components/video-card-compact'
import { watchPanel } from '../components/watch-panel'
import { gql } from '../generated'
import { FTUBE_ORIGIN } from '../origins'
import { registerWatchAmbientStage, useFullPageAmbientActive } from '../player/ambient-glow'
import { cardParamsIn } from '../player/card-params'
import { markStarted, startIn } from '../player/places'
import { parseClipParams, sameClipRange, setClipParams } from '../player/clips'
import { useDeArrow } from '../player/dearrow'
import { watchLink } from '../player/links'
import { prefetchPlayback } from '../player/prefetch'
import { useQueue } from '../player/queue'
import {
  claimPlayer, closePlayer, exitDocumentPip, getPlayerSession, openPlayer, setPanel, setPlayerClip, usePlayerSession,
} from '../player/session'
import { isTheaterActive } from '../player/theater'
import { onStartupMilestone, startupTiming } from '../perf'
import { useEffectiveChapters } from '../player/use-effective-chapters'
import { conversationOf, descriptionOf, WATCH_META_QUERY } from '../player/watch-query'
import { Menu, MenuItem } from '../components/ui/menu'
import { useSetting } from '../settings'
import { useFollows } from '../subscriptions/follows'
import { resolveWatchBackdropLayers } from '../theme/background'
import { useBackgroundImage } from '../theme/background-storage'

const Comments = lazyRoute(() => import('../components/comments'))

// youtube.com's one column, from 999 px down, which also opens the chat replay and chapters under the player
const ONE_COLUMN = '(max-width: 999px)'

const style = css`
  display: grid;
  /* youtube.com's own proportions, measured at 1000 to 2560 px wide on
     2026-11-10: a 16 px margin and gap, 12 px above the player, the sidebar
     27.5% of the window held between 320 px and 35% of the window or 700 px,
     and the player takes the rest, never under 640 px, up to the width whose
     16:9 frame still fits under the header with room below it. A short window
     gives the width the player cannot take to the sidebar, up to that maximum,
     and only what is left past both centers the two. From 1000 to 1007 px wide
     the two keep the left margin and run into the right one (theater centers
     them instead). */
  --player-max: max(64rem, calc((100vh - var(--header-bottom) - 6rem) * 16 / 9));
  --sidebar: clamp(32rem, max(27.5vw, 100% - 1.6rem - var(--player-max)), min(35vw, 70rem));
  grid-template-columns: minmax(64rem, var(--player-max)) var(--sidebar);
  justify-content: safe center;
  /* The sidebar spans BOTH rows, and an auto-sized row absorbs a share of a
     spanning item that is taller than its own content. So a long sidebar
     inflated row 1 and pushed the title and description far below the player:
     measured at 590px below it with 40 related videos, and 1610px once paging
     had loaded more.

     min-content pins row 1 to the player it actually holds, and the FLEXIBLE
     second row is what makes it stick: a spanning item's excess height is
     shared out across intrinsic rows, so a min-content plus auto pair still
     inflated row 1 (measured: a 2007px gap). A flexible track absorbs that
     excess instead. */
  grid-template-rows: min-content min-content 1fr auto;
  align-items: start;
  gap: 0 1.6rem;
  padding: 1.2rem 1.6rem 2.4rem;
  overflow-x: clip;
  isolation: isolate;

  .stage {
    grid-column: 1;
    grid-row: 1;
  }

  /* Reserves the player's box. The player is moved in as a child rather than
     rendered here, so without a size of its own this slot would collapse and
     the page would jump as the video arrives. */
  .player-slot,
  .player-slot > .player-mount,
  .player-slot .player-host {
    position: relative;
    display: block;
    width: 100%;
  }

  .player-slot > .pip-placeholder {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 1.2rem;
    width: 100%;
    aspect-ratio: 16 / 9;
    max-height: calc(100vh - 4.4rem - var(--header-bottom));
    padding: 2.4rem;
    border-radius: 1.2rem;
    background: #0f0f0f;
    color: #f1f1f1;
    text-align: center;
  }

  .player-slot > .pip-placeholder p {
    margin: 0;
    font-size: 1.5rem;
    font-weight: 500;
  }

  .player-slot > .pip-placeholder button {
    height: 3.6rem;
    padding: 0 1.6rem;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 1.8rem;
    background: rgba(255, 255, 255, 0.1);
    color: #ffffff;
    font: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .player-slot > .pip-placeholder button:hover,
  .player-slot > .pip-placeholder button:focus-visible {
    background: rgba(255, 255, 255, 0.2);
  }

  .primary {
    grid-column: 1;
    grid-row: 2;
    min-width: 0;
  }

  /* over a slow line the video comes first: a lazy picture loads once it has a box */
  html[data-line='busy'] & img[loading='lazy'] {
    display: none;
  }

  .comments-slot {
    grid-column: 1;
    grid-row: 3;
    min-width: 0;
    scroll-margin-top: calc(var(--header-bottom) + 1.2rem);
  }

  .panel-slot {
    grid-column: 1;
    margin-top: 1.2rem;
  }

  aside.secondary {
    --watch-tab-height: 4rem;
    --watch-side-gap: 0.8rem;
    grid-column: 2;
    grid-row: 1 / span 3;
    display: flex;
    flex-direction: column;
    gap: var(--watch-side-gap);
    min-width: 0;
    /* youtube.com's 62.5% of the row at every width: 200 of 320, 220 of 352, 330 of 528 */
    --compact-thumb-width: 62.5%;
  }

  .watch-side-content:not([hidden]) { display: contents; }
  .watch-side-content[hidden] { display: none; }
  .secondary > [role='tabpanel'] {
    --side-panel-inset: calc(var(--watch-tab-height) + var(--watch-side-gap));
  }
  /* The desktop column reserves space for its tabs, 12px above and 16px below the conversation. */
  .secondary [role='tabpanel'] > .watch-side-content > .live-chat-slot > :is(.live-chat, .chat-replay) {
    height: max(22rem, calc(100dvh - var(--header-bottom, 5.6rem) - var(--side-panel-inset) - 2.8rem));
  }

  .related-chips {
    min-width: 0;
    margin-bottom: 0.4rem;
    --rail-gap: 0.8rem;
  }

  .related-chip {
    flex: none;
    height: 3.2rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .related-chip:hover {
    background: var(--bg-chip-hover);
  }

  .related-chip.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .related-chip.active:hover {
    background: var(--bg-inverse-hover);
  }

  .related-notice {
    display: flex;
    align-items: center;
    gap: 1.2rem;
    margin: 1.2rem 0;
    color: var(--text-secondary);
    font-size: 1.4rem;
  }

  .related-retry {
    height: 3.2rem;
    padding: 0 1.4rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.6rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
  }

  .related-retry:hover {
    background: var(--bg-hover);
  }

  /* One-column related cards matching youtube.com (measured 2026-11-11):
     999 px -> 3 cards (311.66 px), 800 px -> 2 cards (376 px), 600 px -> 1 card (568 px). */
  .related-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 31rem), 1fr));
    column-gap: 1.6rem;
    row-gap: 2.4rem;
  }

  .show-more-related {
    width: 100%;
    height: 3.6rem;
    margin-top: 1.2rem;
    border: 1px solid var(--border-strong);
    border-radius: 1.8rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .show-more-related:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  .show-more-related:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .comments-end-suggestions {
    grid-column: 1 / -1;
    grid-row: 4;
    margin-top: 2.8rem;
    padding-top: 2rem;
    border-top: 1px solid var(--border-subtle);
    min-width: 0;
  }

  .comments-end-heading {
    margin: 0 0 1.6rem;
    font-size: 1.8rem;
    font-weight: 700;
    line-height: 2.4rem;
    color: var(--text-primary);
  }

  .comments-end-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 28rem), 1fr));
    column-gap: 1.6rem;
    row-gap: 2.4rem;
  }

  /* The columns join this grid in the default view. youtube.com's theater, measured 2026-11-10, runs the player edge
     to edge and keeps the default view's column widths and centering under it, so there they take a grid of their
     own. From 1000 to 1007 px wide the two overflow the margins evenly there. */
  .columns {
    display: contents;
  }

  &.theater {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;
    padding: 0 0 2.4rem;
  }

  &.theater .stage {
    background: transparent;
  }

  &.theater .columns {
    display: grid;
    grid-template-columns: minmax(64rem, var(--player-max)) var(--sidebar);
    grid-template-rows: min-content 1fr auto;
    justify-content: center;
    align-items: start;
    gap: 0 1.6rem;
    padding: 0 1.6rem;
  }

  &.theater .primary {
    grid-row: 1;
  }

  &.theater .comments-slot {
    grid-row: 2;
  }

  &.theater .comments-end-suggestions {
    grid-row: 3;
  }

  /* youtube.com's default theater caps height at window height minus 169px
     (never under 480px); fullscreen theater expands to fill below the header.
     Excluded in :fullscreen so native fullscreen keeps full viewport height.
     Matched on the player's own attribute rather than on a direct child: the
     player is moved in through a slot and a host node, two levels down. */
  &.theater .stage :is([data-player-root]:not(:fullscreen), .player-place) {
    max-height: calc(100vh - 113px - var(--header-bottom));
    min-height: 480px;
    border-radius: 0;
  }

  &.theater-fullscreen .stage :is([data-player-root]:not(:fullscreen), .player-place) {
    width: 100%;
    height: calc(100vh - var(--header-bottom, 5.6rem));
    height: calc(100dvh - var(--header-bottom, 5.6rem));
    max-height: none;
    min-height: 24rem;
    aspect-ratio: auto;
    border-radius: 0;
  }

  &.theater aside.secondary {
    grid-row: 1 / span 2;
    padding-top: 2.4rem;
  }

  /* a party's chat reckons with it too (components/party-chat.tsx) */
  html:has(&.theater.theater-chat) {
    --theater-chat-width: clamp(32rem, 27vw, 40rem);
  }

  &.theater.theater-chat {
    padding-right: var(--theater-chat-width);
  }

  &.theater.theater-chat .columns {
    grid-template-columns: minmax(0, var(--player-max)) clamp(26rem, 25vw, 38rem);
    max-width: 100%;
  }

  .theater-chat-rail {
    position: fixed;
    top: var(--header-bottom, 5.6rem);
    right: 0;
    bottom: 0;
    width: var(--theater-chat-width);
    z-index: 20;
    display: flex;
    flex-direction: column;
    background: var(--bg-subtle);
    border-left: 1px solid var(--border);
  }

  .live-chat-slot {
    min-width: 0;
  }

  .theater-chat-rail > .live-chat-slot {
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  .theater-chat-rail > .live-chat,
  .theater-chat-rail > .live-chat-slot > .live-chat,
  .theater-chat-rail > .chat-replay,
  .theater-chat-rail > .live-chat-slot > .chat-replay {
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    max-height: none;
    border: none;
    border-radius: 0;
  }

  .primary > .chat-replay,
  .primary > .live-chat,
  .primary > .live-chat-teaser,
  .primary > .live-chat-slot {
    margin-top: 1.2rem;
  }

  .publisher-note {
    margin-top: 1.2rem;
    color: var(--text-primary);
    font-size: 1.4rem;
    line-height: 2rem;
  }

  .about {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    column-gap: 1.2rem;
  }

  .about > * {
    flex: 1 1 30rem;
    min-width: 0;
  }

  /* an opened description takes the whole row, as youtube.com's does, and the chat replay card moves under it */
  .about > div:not(.collapsed) {
    flex-basis: 100%;
  }

  .title-row {
    margin: 1.2rem 0 0;
    overflow-wrap: anywhere;
  }

  .title {
    margin: 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .title-row:has(.dearrow-toggle) .title { display: inline; }

  /* the light of the video behind it can be as blue as a link */
  .title-row .title a { color: color-mix(in srgb, var(--accent), var(--text-primary)); }

  .labels {
    display: flex;
    flex-wrap: wrap;
    column-gap: 0.8rem;
    margin-top: 0.4rem;
    color: var(--text-primary);
    font-size: 1.2rem;
    font-weight: 500;
    line-height: 1.8rem;
  }

  .dearrow-toggle {
    display: inline-block;
    margin-inline-start: 0.8rem;
    vertical-align: 0.15em;
    white-space: nowrap;
    height: 2.6rem;
    padding: 0 1rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.3rem;
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .dearrow-toggle:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .watch-facts {
    margin-top: 0.6rem;
  }

  /* what lies under these can be as light as the text: the glow of a white video, or the visitor's own background */
  .title,
  .labels,
  .publisher-note,
  .owner-text,
  .watch-facts {
    text-shadow: var(--ambient-glass-text-shadow);
  }

  .owner-row .watch-facts {
    flex: 0 1 auto;
    max-width: 23rem;
    margin: 0;
    justify-content: end;
  }

  .owner-row {
    --action-height: 4rem;
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 1.2rem;
    margin-top: 1.2rem;
  }

  .owner-info {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 1.2rem;
  }

  .avatars {
    --avatar-size: 2.8rem;
    flex: none;
  }

  .avatar {
    flex: none;
    width: 4rem;
    height: 4rem;
    border-radius: 50%;
    overflow: hidden;
    background: var(--bg-chip);
  }

  .avatar img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .avatar.fallback {
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--text-primary);
    font-size: 1.6rem;
    font-weight: 500;
  }

  .owner-text {
    flex: 0 1 auto;
    min-width: 0;
  }

  .channel-name {
    display: flex;
    align-items: center;
    width: fit-content;
    max-width: 100%;
    font-size: 1.6rem;
    font-weight: 500;
    line-height: 2.2rem;
    color: var(--text-primary);
  }

  /* the badge stays after the ellipsis, as on youtube.com */
  .channel-name .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub-count {
    font-size: 1.2rem;
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .actions {
    display: flex;
    flex-wrap: nowrap;
    flex: none;
    align-items: center;
    gap: 0.8rem;
    margin-left: auto;
  }

  .comment-trigger {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    min-width: var(--action-height);
    height: var(--action-height);
    border-radius: 999px;
    border: none;
    padding: 0 1.2rem;
    color: var(--text-primary);
    background: var(--bg-chip);
    font-weight: 500;
    gap: 0.6rem;
    cursor: pointer;
    white-space: nowrap;
  }

  .comment-trigger:hover { background: var(--bg-chip-hover); }
  .comment-trigger svg { flex: none; }
  .comment-trigger span { overflow: hidden; text-overflow: ellipsis; max-width: 7rem; }

  @media (max-width: 458px) {
    .owner-row { --action-height: 3.6rem; }
    .actions { gap: 0.4rem; }
    .actions .like-pill :is(.like, .dislike), .actions .comment-trigger {
      gap: 0.4rem;
      padding-inline: 0.8rem;
      font-size: 1.3rem;
    }
  }

  @media (max-width: 374px) {
    .actions:has(.comment-trigger) .like-pill :is(.like, .dislike), .actions .comment-trigger {
      padding-inline: 0.5rem;
      gap: 0.3rem;
      font-size: 1.2rem;
    }
    .actions:has(.comment-trigger) .like-pill button > span:last-child:not(:only-child),
    .actions .comment-trigger span { max-width: 3.7rem; text-overflow: ellipsis; overflow: hidden; }
  }

  .action-slot {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  ${actionTooltipStyle}

  .action-slot-end > .action-tooltip {
    right: 0;
    left: auto;
    transform: none;
  }

  .action-slot:not(:has([data-open='true'])):hover > .action-tooltip,
  .action-slot:not(:has([data-open='true'])):has(:focus-visible) > .action-tooltip {
    opacity: 1;
    visibility: visible;
  }

  @media (max-width: 600px) {
    .owner-row {
      flex-direction: column;
      align-items: stretch;
      gap: 1rem;
    }

    .owner-info {
      flex: none;
      width: 100%;
    }

    .actions {
      width: 100%;
      margin-left: 0;
    }
  }

  /* a phone with the browser's text at double size: beside Follow the channel's name has no room, nor has every button in one row */
  @media (max-width: 15em) {
    .owner-info, .actions { flex-wrap: wrap; }
    .owner-text { flex: 1 1 6rem; }
  }

  .round {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--action-height, 3.6rem);
    height: var(--action-height, 3.6rem);
    border: none;
    border-radius: 50%;
    background: var(--bg-chip);
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .round:hover {
    background: var(--bg-chip-hover);
  }

  /* Full-page Watch ambient mode lets backdrop glow show through stage backdrop, action pills, Subscribe, and related chips while preserving crisp hierarchy and contrast. */
  &[data-ambient-full-page='true'] .stage [data-player-root]:not(:fullscreen):has(> [data-player-surface][data-ambient-seamless='true']) {
    background: transparent;
  }

  &[data-ambient-full-page='true'] .owner-row .subscribe {
    background: transparent;
    color: var(--text-primary);
    border: 2px solid var(--text-primary);
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }

  &[data-ambient-full-page='true'] .owner-row .subscribe:hover:not(:disabled) {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .owner-row .subscribe:active:not(:disabled) {
    background: color-mix(in srgb, var(--text-primary) 22%, transparent);
  }

  &[data-ambient-full-page='true'] .owner-row .subscribe:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  &[data-ambient-full-page='true'] .owner-row .subscribe.subscribed {
    background: transparent;
    color: var(--text-primary);
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
  }

  &[data-ambient-full-page='true'] .owner-row .subscribe.subscribed:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .owner-row .subscribe.subscribed:active:not(:disabled),
  &[data-ambient-full-page='true'] .owner-row .subscribe.subscribed[aria-expanded='true'] {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .owner-row .subscribe svg,
  &[data-ambient-full-page='true'] .owner-row .like-pill button svg,
  &[data-ambient-full-page='true'] .owner-row .watch-later svg,
  &[data-ambient-full-page='true'] .owner-row .comment-trigger svg,
  &[data-ambient-full-page='true'] .round svg,
  &[data-ambient-full-page='true'] .comments-slot .comment-find button svg,
  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice svg,
  &[data-ambient-full-page='true'] .comments-slot .replies.branch-count svg {
    filter: var(--ambient-glass-icon-shadow, drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5)));
  }

  &[data-ambient-full-page='true'] .owner-row .like-pill {
    background: transparent;
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
    --like-pill-border: 1px;
    --ratio-like-stroke: color-mix(in srgb, var(--text-primary) 88%, transparent);
    --ratio-dislike-stroke: color-mix(in srgb, var(--text-primary) 28%, transparent);
    --ratio-sheen-stroke: color-mix(in srgb, var(--text-primary) 30%, transparent);
  }

  &[data-ambient-full-page='true'] .owner-row .like-pill .like:hover,
  &[data-ambient-full-page='true'] .owner-row .like-pill .dislike:hover {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .owner-row .like-pill .like:active,
  &[data-ambient-full-page='true'] .owner-row .like-pill .dislike:active,
  &[data-ambient-full-page='true'] .owner-row .like-pill .like[aria-pressed='true'],
  &[data-ambient-full-page='true'] .owner-row .like-pill .dislike[aria-pressed='true'] {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .owner-row .like-pill .like[aria-pressed='true']:hover,
  &[data-ambient-full-page='true'] .owner-row .like-pill .dislike[aria-pressed='true']:hover {
    background: color-mix(in srgb, var(--text-primary) 22%, transparent);
  }

  &[data-ambient-full-page='true'] .owner-row .like-pill .like:focus-visible,
  &[data-ambient-full-page='true'] .owner-row .like-pill .dislike:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  &[data-ambient-full-page='true'] .round {
    background: transparent;
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .round:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .round:active:not(:disabled),
  &[data-ambient-full-page='true'] .round[aria-expanded='true'] {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .round:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  &[data-ambient-full-page='true'] .owner-row .watch-later {
    background: transparent;
    color: var(--text-primary);
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
  }

  &[data-ambient-full-page='true'] .owner-row .watch-later:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .owner-row .watch-later:active:not(:disabled) {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .owner-row .watch-later:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  &[data-ambient-full-page='true'] .owner-row .watch-later[aria-pressed='true'] {
    background: transparent;
    color: var(--text-primary);
    border: 2px solid var(--text-primary);
    font-weight: 600;
  }

  &[data-ambient-full-page='true'] .owner-row .watch-later[aria-pressed='true']:hover:not(:disabled) {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .owner-row .watch-later[aria-pressed='true']:active:not(:disabled) {
    background: color-mix(in srgb, var(--text-primary) 22%, transparent);
  }

  &[data-ambient-full-page='true'] .owner-row .comment-trigger {
    background: transparent;
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .owner-row .comment-trigger:hover {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .owner-row .comment-trigger:active,
  &[data-ambient-full-page='true'] .owner-row .comment-trigger[aria-expanded='true'] {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .owner-row .comment-trigger:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  &[data-ambient-full-page='true'] .dearrow-toggle,
  &[data-ambient-full-page='true'] [data-dearrow-card-toggle] {
    background: transparent;
    border-color: var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    color: var(--text-primary);
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .dearrow-toggle:hover,
  &[data-ambient-full-page='true'] [data-dearrow-card-toggle]:hover {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .dearrow-toggle:active,
  &[data-ambient-full-page='true'] .dearrow-toggle[aria-pressed='true'],
  &[data-ambient-full-page='true'] [data-dearrow-card-toggle]:active,
  &[data-ambient-full-page='true'] [data-dearrow-card-toggle][aria-pressed='true'] {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .comments-slot .comment-find {
    background: transparent;
    border-color: var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .comments-slot .comment-find:focus-within {
    border-color: var(--accent-focus);
  }

  &[data-ambient-full-page='true'] .comments-slot .comment-find input::placeholder {
    color: color-mix(in srgb, var(--text-primary) 72%, transparent);
  }

  &[data-ambient-full-page='true'] .comments-slot .comment-find button {
    color: color-mix(in srgb, var(--text-primary) 82%, transparent);
  }

  &[data-ambient-full-page='true'] .comments-slot .comment-find button:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice {
    background: transparent;
    color: var(--text-primary);
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice:hover {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice:active {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice[aria-selected='true'],
  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice[aria-pressed='true'] {
    background: transparent;
    color: var(--text-primary);
    border: 2px solid var(--text-primary);
    font-weight: 600;
  }

  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice[aria-selected='true']:hover,
  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice[aria-pressed='true']:hover {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice[aria-selected='true']:active,
  &[data-ambient-full-page='true'] .comments-slot :is(.comment-tabs, .hashtag-options) .view-choice[aria-pressed='true']:active {
    background: color-mix(in srgb, var(--text-primary) 22%, transparent);
  }

  &[data-ambient-full-page='true'] .comments-slot .replies.branch-count {
    background: transparent;
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .comments-slot .replies.branch-count:is(:hover, :focus-visible) {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .comments-slot .show-more {
    background: transparent;
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .comments-slot .show-more:hover:not(:disabled) {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .comments-slot .composer-send {
    background: transparent;
    color: var(--text-primary);
    border: 2px solid var(--text-primary);
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .comments-slot .composer-send:hover:not(:disabled) {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .comments-slot .collapse-mark {
    background: color-mix(in srgb, var(--bg-base) 45%, transparent);
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
  }

  &[data-ambient-full-page='true'] .comments-slot .thread-line:is(:hover, :focus-visible) .collapse-mark {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .comments-end-suggestions {
    border-top-color: var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
  }

  &[data-ambient-full-page='true'] .comments-end-heading {
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .related-retry,
  &[data-ambient-full-page='true'] .show-more-related {
    border-color: var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .related-chip {
    background: transparent;
    color: var(--text-primary);
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
    text-shadow: var(--ambient-glass-text-shadow, 0 1px 2px rgba(0, 0, 0, 0.55));
  }

  &[data-ambient-full-page='true'] .related-chip:hover {
    background: var(--bg-hover);
  }

  &[data-ambient-full-page='true'] .related-chip:active {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .related-chip:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  &[data-ambient-full-page='true'] .related-chip.active {
    background: transparent;
    color: var(--text-primary);
    border: 2px solid var(--text-primary);
    font-weight: 600;
  }

  &[data-ambient-full-page='true'] .related-chip.active:hover {
    background: var(--bg-hover-strong);
  }

  &[data-ambient-full-page='true'] .related-chip.active:active {
    background: color-mix(in srgb, var(--text-primary) 22%, transparent);
  }

  &[data-ambient-full-page='true'] .related-chip.active:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -3px;
  }

  &[data-ambient-full-page='true'] .related-chips [data-variant='edge'] .arrow.left,
  &[data-ambient-full-page='true'] .related-chips [data-variant='edge'] .arrow.right {
    background: transparent;
  }

  &[data-ambient-full-page='true'] .related-chips [data-variant='edge'] .arrow-circle {
    background: color-mix(in srgb, var(--bg-base) 45%, transparent);
    border: 1px solid var(--ambient-glass-border, rgba(255, 255, 255, 0.24));
  }

  &[data-ambient-full-page='true'] .related-chips [data-variant='edge'] .arrow:hover .arrow-circle {
    background: var(--bg-hover-strong);
  }

  /* youtube.com's one column in the default view, measured 2026-11-11 from 999 to 360 px
     wide: the player runs edge to edge right under the header with square corners, at most the window height less
     169 px and never under 240 px. In theater mode it fills the viewport under the header. */
  @media ${ONE_COLUMN} {
    --margin: 1.6rem;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto;

    &,
    &.theater,
    &.theater.theater-chat {
      padding: 0 var(--margin) 2.4rem;
    }

    .stage,
    .primary,
    &.theater .primary,
    aside.secondary,
    &.theater aside.secondary,
    .comments-slot,
    &.theater .comments-slot {
      grid-column: 1;
      grid-row: auto;
    }

    &.theater .columns {
      display: contents;
    }

    aside.secondary,
    &.theater aside.secondary {
      margin-top: 2.4rem;
      padding-top: 0;
    }

    .stage {
      margin: 0 calc(-1 * var(--margin));
    }

    .stage :is([data-player-root]:not(:fullscreen), .player-place),
    &.theater .stage :is([data-player-root]:not(:fullscreen), .player-place) {
      max-height: calc(100svh - var(--below-player, 113px) - var(--header-bottom));
      min-height: min(240px, 56.25vw);
      border-radius: 0;
    }

    &.theater-fullscreen .stage :is([data-player-root]:not(:fullscreen), .player-place) {
      width: 100%;
      height: calc(100vh - var(--header-bottom, 5.6rem));
      height: calc(100dvh - var(--header-bottom, 5.6rem));
      max-height: none;
      min-height: 24rem;
      aspect-ratio: auto;
      border-radius: 0;
    }
  }

  /* The video has the whole window there, without the header (components/header.tsx). */
  @media ${PHONE_SIDEWAYS} {
    html:has(&) {
      --header-height: 0px;
      --below-player: 0px;
    }

    /* black beside it too, where the phone has its camera and the page keeps clear */
    html:has(&)::before {
      content: '';
      position: absolute;
      z-index: -1;
      inset: 0 0 auto;
      height: 100svh;
      background: #000000;
    }
  }

  /* youtube.com's title column never goes under 426.667 px, a 240 px tall
     16:9 player, so below 459 px its margins shrink and its page scrolls
     sideways. A phone keeps 12 px margins here and no sideways scroll. */
  @media (max-width: 458px) {
    --margin: 1.2rem;
  }
  ${stickyPlayerStyle}
`

const RELATED_MORE_QUERY = gql(`
  query RelatedVideos($cursor: String!) {
    relatedVideos(cursor: $cursor) {
      items {
        id
        title
        thumbnail
        thumbnailSrcset
        animatedThumbnail
        inlinePlayerParams
        thumbnailBadge
        durationSeconds
        isMusic
        viewCount
        viewCountIcon
        publishedText
        metaDelimiter
        isLive
        isUpcoming
        isMembersOnly
        isShort
        channel { id name isVerified isVerifiedArtist }
        byline { text isVerified isVerifiedArtist }
        collaborators { id name avatar handle subscriberCountText isVerified isVerifiedArtist }
        notInterestedToken
        dontRecommendToken
      }
      cursor
    }
  }
`)

type RelatedPage = RelatedVideosQuery['relatedVideos']

/** youtube.com has a list at about the fourth place of its suggestions (measured 2026-12-25). Here they stand there together. */
const VIDEOS_BEFORE_LISTS = 3

/* youtube.com's page for a video that no longer exists, measured at 1280 px on 2026-11-10: its heading sits 32.5rem
   under the masthead at any height, below a 16.1rem picture this page leaves out, since www.youtube.com serves it */
const unavailableStyle = css`
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 32.5rem 2.4rem 2.4rem;
  text-align: center;

  h1 {
    font-size: 2.4rem;
    font-weight: 700;
    line-height: 3.2rem;
    color: var(--text-primary);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: center;
    gap: 1.2rem;
    margin-top: 3.2rem;
  }

  .home {
    display: flex;
    align-items: center;
    height: 3.6rem;
    padding: 0 1.5rem;
    border: 1px solid var(--border-strong);
    border-radius: 2rem;
    color: var(--accent);
    font-size: 1.4rem;
    font-weight: 500;
    text-decoration: none;
  }

  .home:hover {
    background: var(--accent-hover);
  }
`

const RELATED_SKELETON_KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
const MAX_OWNER_TEXT_RESERVE = 112
const OWNER_ROW_GAP = 12
const ACTION_ROW_GAP = 8

const WatchPage = () => {
  const [, navigate] = useLocation()
  const search = useSearch()
  const params = new URLSearchParams(search)
  const videoId = params.get('v') ?? ''
  // each video's page mounts anew, and a card's link carries its params in the history entry it opens
  const [playerParams] = useState(() => cardParamsIn(history.state))
  prefetchPlayback(videoId, playerParams)
  // `index` is 1-BASED in the URL, matching youtube.com, while the schema takes a 0-based `playlistIndex`
  const listId = params.get('list') ?? undefined
  // app.tsx keeps `t`, `start`, and `end` out of the route identity, so changing them does NOT remount the player
  const [startAt] = useState(() => startIn(params))
  useEffect(() => { if (startAt !== undefined) markStarted() }, [search])
  const clipParam = useMemo(() => parseClipParams(search), [search])
  const indexParam = Number(params.get('index'))
  const playlistIndex = Number.isInteger(indexParam) && indexParam > 0 ? indexParam - 1 : undefined
  const [{ data: watchData, error: watchError, fetching: watchFetching, stale: watchStale }, reexecuteWatch] = useQuery({
    query: WATCH_META_QUERY,
    variables: { id: videoId, playlistId: listId, playlistIndex },
    // load-bearing: WatchMeta is keyed by video id and WatchPlaylist is embedded in it, so every argument set for one video shares a single `playlist` slot (a plain ?v= read writes null over it, a read from another queue writes that queue's panel), and cache-first would serve the stale slot straight back
    requestPolicy: 'cache-and-network',
    pause: videoId === ''
  })
  // YouTube's page takes the place of the one stored with a kept video as soon as it can. Asking again leaves `fetching`
  // as it is, and only says that what is shown is stale
  const standsIn = !watchFetching && !watchStale && watchData?.watch?.isStored === true
  const askAgain = () => reexecuteWatch({ requestPolicy: 'network-only' })
  useRetryWhenOnline(askAgain, standsIn)
  const askedAgain = useRef(false)
  useEffect(() => {
    if (!standsIn || askedAgain.current || !navigator.onLine) return
    askedAgain.current = true
    askAgain()
  }, [standsIn])
  const playerSession = usePlayerSession()
  const theater = playerSession.theater
  const inTheater = isTheaterActive(theater)
  const ambientFullPage = useFullPageAmbientActive(undefined, { respectWatchScroll: true })
  const pageBackground = useSetting('pageBackground')
  const ambientMode = useSetting('ambientMode')
  const ambientArea = useSetting('ambientArea')
  const bgImage = useBackgroundImage(pageBackground.kind === 'image' ? pageBackground.imageId : undefined)
  const watchBackdropLayers = resolveWatchBackdropLayers({
    background: pageBackground,
    imageStatus: bgImage.status,
    ambientMode,
    ambientArea,
    fullscreen: theater === 'fullscreen',
    inDocumentPip: Boolean(playerSession.videoId === videoId && playerSession.inDocumentPip),
    scrollSuppressed: ambientArea === 'full-page' && !ambientFullPage,
  })

  const client = useClient()
  const relatedRequestRef = useRef({ seq: 0, videoId })
  const [activeChipId, setActiveChipId] = useState('')
  const [relatedPages, setRelatedPages] = useState<RelatedPage[]>([])
  const [filteredPages, setFilteredPages] = useState<RelatedPage[]>()
  const [chipLoading, setChipLoading] = useState(false)
  const [chipError, setChipError] = useState<string>()
  const [moreLoading, setMoreLoading] = useState(false)
  const [moreFailedCursor, setMoreFailedCursor] = useState<string>()
  const [commentsEnded, setCommentsEnded] = useState(false)
  const [frozenSidebarCount, setFrozenSidebarCount] = useState<number>()
  const commentsSlotRef = useRef<HTMLDivElement>(null)
  const secondaryRef = useRef<HTMLElement>(null)
  const suggestionsListRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    relatedRequestRef.current.seq += 1
    relatedRequestRef.current.videoId = videoId
    setActiveChipId('')
    setRelatedPages([])
    setFilteredPages(undefined)
    setChipLoading(false)
    setChipError(undefined)
    setMoreLoading(false)
    setMoreFailedCursor(undefined)
    setCommentsEnded(false)
    setFrozenSidebarCount(undefined)
    return () => {
      relatedRequestRef.current.seq += 1
    }
  }, [videoId])
  useEffect(() => {
    setSharing(false)
    setSaving(false)
    setGrouping(false)
    setHyping(false)
    setHypeUpdate(undefined)
  }, [videoId])

  const watch = watchData?.watch
  const oneColumn = useMediaQuery(ONE_COLUMN)
  useEffect(() => {
    setFrozenSidebarCount(undefined)
  }, [activeChipId, oneColumn, commentsEnded])
  const [commentsFor, setCommentsFor] = useState<string>()
  const closeComments = useCallback(() => setCommentsFor(undefined), [])
  const canDiscuss = Boolean(watch && !watch.commentsHidden)
  const reading = canDiscuss && commentsFor === videoId
  const sheetOpen = oneColumn && reading
  // a tablet that turns with the comments open has them on the page, and in their window again after the way back
  useLayoutEffect(() => {
    if (reading && !oneColumn) commentsSlotRef.current?.scrollIntoView()
  }, [oneColumn])
  const commentCount = watch?.commentCountText?.replace(/\s*comments?$/i, '').trim()
  const compactCount = commentCount && /^\d{1,3}(,\d{3})+$/.test(commentCount)
    ? formatCompact(Number(commentCount.replaceAll(',', '')))
    : commentCount
  const hasVisibleComments = !watchFetching && Boolean(watch && !watch.commentsHidden)
  const [commentsReady, setCommentsReady] = useState(() => startupTiming('first-frame') !== undefined)
  useEffect(() => {
    if (commentsReady) return
    let done = false
    const ready = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      unsubscribe()
      setCommentsReady(true)
    }
    const timer = hasVisibleComments ? setTimeout(ready, 600) : undefined
    const unsubscribe = onStartupMilestone('first-frame', ready)
    return () => {
      done = true
      clearTimeout(timer)
      unsubscribe()
    }
  }, [commentsReady, hasVisibleComments])
  const deArrow = useDeArrow(videoId || undefined, {
    title: watch?.title ?? '',
    eager: true,
    allowThumbnail: false,
  })
  const displayTitle = watch?.title ? deArrow.title : undefined
  useDocumentTitle(displayTitle)
  const channel = watch?.channel
  const follows = useFollows()
  const queue = useQueue()
  // in a list the player says it, with the list beside it, and goes on to the next video
  const inList = Boolean(watch?.playlist) || queue.currentIndex >= 0
  const unavailable = inList ? undefined : watch?.unavailableText ?? undefined
  const appliedClipRef = useRef<{ videoId: string, clip: ClipRange | undefined } | undefined>(undefined)

  useLayoutEffect(() => {
    if (videoId === '') return
    if (unavailable) {
      if (getPlayerSession().videoId === videoId) closePlayer()
      return
    }
    const nextUrlClip = watch?.isLive ? undefined : clipParam
    const openedHere = getPlayerSession().videoId !== videoId
    openPlayer({
      videoId,
      startAt,
      clip: nextUrlClip,
      title: watch?.title ?? undefined,
      list: listId,
      index: playlistIndex,
      playerParams,
    })
    if (openedHere) {
      appliedClipRef.current = { videoId, clip: nextUrlClip }
      return
    }
    if (appliedClipRef.current?.videoId !== videoId) {
      appliedClipRef.current = { videoId, clip: nextUrlClip }
      if (!sameClipRange(getPlayerSession().clip, nextUrlClip)) {
        setPlayerClip(nextUrlClip, videoId)
      }
      return
    }
    // Same video already open: propagate clip changes only when the URL's clip params themselves change.
    if (!sameClipRange(appliedClipRef.current.clip, nextUrlClip)) {
      appliedClipRef.current = { videoId, clip: nextUrlClip }
      setPlayerClip(nextUrlClip, videoId)
    }
  }, [videoId, startAt, clipParam, watch?.title, watch?.isLive, listId, playlistIndex, unavailable, playerParams])

  useEffect(() => {
    const live = getPlayerSession()
    if (live.videoId !== videoId || live.clip) return
    if (appliedClipRef.current?.videoId === videoId && appliedClipRef.current.clip !== undefined) {
      appliedClipRef.current = { videoId, clip: undefined }
      const next = new URLSearchParams(search)
      if (next.has('start') || next.has('end')) {
        setClipParams(next, undefined)
        const qs = next.toString()
        navigate(qs ? `/watch?${qs}` : '/watch', { replace: true })
      }
    }
  }, [playerSession.videoId, playerSession.clip, videoId, search, navigate])
  // the sidebar pages from its own cursor: re-running /next would restart the whole watch
  const relatedChips = watch?.relatedChips ?? []
  const relatedCursor = activeChipId !== ''
    ? filteredPages?.[filteredPages.length - 1]?.cursor
    : (relatedPages[relatedPages.length - 1]?.cursor ?? watch?.relatedCursor)
  const hideShorts = useSetting('hideShorts')
  const feedSettings = useFeedViewSettings()
  const dismissed = useDismissed()
  const rawRelated = activeChipId !== ''
    ? (chipLoading ? undefined : (filteredPages ?? []).flatMap(entry => entry.items))
    : (watch?.related ? [...watch.related, ...relatedPages.flatMap(entry => entry.items)] : undefined)
  const related: VideoCardData[] | undefined = rawRelated
    ? rawRelated
      .filter((video, index, all) => all.findIndex(other => other.id === video.id) === index)
      .filter(video => matchesGlobalFeedRules(video, feedSettings, hideShorts, { ignoreWatched: true }) && !isDismissedVideo(dismissed, video))
    : undefined

  const suggestionCards = (videos: readonly VideoCardData[], card: (video: VideoCardData) => ComponentChildren, compact?: boolean) => [
    ...videos.slice(0, VIDEOS_BEFORE_LISTS).map(card),
    ...(activeChipId === '' ? watch?.relatedPlaylists ?? [] : [])
      .map(({ id, maker, ...list }) => <PlaylistCard key={id} id={id} {...list} channelName={maker} compact={compact} />),
    ...videos.slice(VIDEOS_BEFORE_LISTS).map(card),
  ]

  const selectChip = useCallback(async (chipId: string) => {
    if (chipId === activeChipId && !chipError) return
    const retryError = chipId === activeChipId && Boolean(chipError)
    const seq = ++relatedRequestRef.current.seq
    const targetVideo = videoId
    setActiveChipId(chipId)
    setChipError(undefined)
    setMoreLoading(false)
    setMoreFailedCursor(undefined)
    setFrozenSidebarCount(undefined)
    if (chipId === '') {
      setFilteredPages(undefined)
      setChipLoading(false)
      return
    }
    setFilteredPages([])
    setChipLoading(true)
    const result = await client.query(
      RELATED_MORE_QUERY,
      { cursor: chipId },
      { requestPolicy: retryError ? 'network-only' : 'cache-first' },
    ).toPromise()
    if (relatedRequestRef.current.seq !== seq || relatedRequestRef.current.videoId !== targetVideo) return
    setChipLoading(false)
    if (result.error || !result.data?.relatedVideos) {
      setChipError(result.error?.message ?? 'Could not load related videos.')
      return
    }
    setFilteredPages([result.data.relatedVideos])
  }, [activeChipId, chipError, client, videoId])

  const loadMoreRelated = useCallback(async () => {
    if (!relatedCursor || moreLoading || chipLoading) return
    const seq = relatedRequestRef.current.seq
    const targetVideo = videoId
    const targetChip = activeChipId
    const cursor = relatedCursor
    const retryError = moreFailedCursor === cursor
    setMoreLoading(true)
    setMoreFailedCursor(undefined)
    const result = await client.query(
      RELATED_MORE_QUERY,
      { cursor },
      { requestPolicy: retryError ? 'network-only' : 'cache-first' },
    ).toPromise()
    if (relatedRequestRef.current.seq !== seq || relatedRequestRef.current.videoId !== targetVideo) return
    setMoreLoading(false)
    if (result.error || !result.data?.relatedVideos) {
      setMoreFailedCursor(cursor)
      return
    }
    const page = result.data.relatedVideos
    if (targetChip === '') {
      setRelatedPages(pages => pages[pages.length - 1] === page ? pages : [...pages, page])
    } else {
      setFilteredPages(pages => {
        const existing = pages ?? []
        return existing[existing.length - 1] === page ? existing : [...existing, page]
      })
    }
  }, [activeChipId, chipLoading, client, moreFailedCursor, moreLoading, relatedCursor, videoId])
  // gated on the URL: WatchMeta is keyed by video id, so its one `playlist` slot can hold another queue's panel
  const playlist: PlaylistPanelData | undefined =
    listId === undefined || watch?.playlist?.id !== listId ? undefined : watch.playlist

  const [sharing, setSharing] = useState(false)
  const quickShare = useQuickShare(watchLink(FTUBE_ORIGIN, videoId, { list: listId }))
  const [saving, setSaving] = useState(false)
  const [grouping, setGrouping] = useState(false)
  const [hyping, setHyping] = useState(false)
  const [hypeUpdate, setHypeUpdate] = useState<{ videoId: string, result: HypeAwardResult } | undefined>()
  const effectiveHype = useMemo(() => {
    const base = watch?.hype
    if (!base) return undefined
    const patch = hypeUpdate?.videoId === videoId ? hypeUpdate.result : undefined
    if (!patch) return base
    return {
      ...base,
      ...(patch.pointsText !== undefined ? { pointsText: patch.pointsText } : {}),
      ...(patch.exactPointsText !== undefined ? { exactPointsText: patch.exactPointsText } : {}),
      ...(patch.infoPanel ? { infoPanel: patch.infoPanel } : {}),
    }
  }, [watch?.hype, hypeUpdate, videoId])
  const hasHype = Boolean(
    effectiveHype && (effectiveHype.canHype || effectiveHype.pointsText || effectiveHype.rankText || effectiveHype.infoPanel),
  )
  const broadcaster = useMemo(
    () => (channel ? { id: channel.id, name: channel.name, handle: channel.handle } : undefined),
    [channel?.id, channel?.name, channel?.handle],
  )
  const isLiveWatch = watch?.isLive === true
  const enabledActions = useMemo<readonly WatchActionId[]>(
    () => {
      const base: WatchActionId[] = hasHype ? ['share', 'save', 'hype'] : ['share', 'save']
      if (!isLiveWatch) base.push('download')
      return base
    },
    [hasHype, isLiveWatch],
  )
  const [actionsLayout, setActionsLayout] = useState<{ inline: WatchActionId[], overflow: WatchActionId[] }>(
    () => ({ inline: ['share', 'save', 'download'], overflow: [] }),
  )
  const ownerRowRef = useRef<HTMLDivElement>(null)
  const ownerInfoRef = useRef<HTMLDivElement>(null)
  const likeWrapRef = useRef<HTMLDivElement>(null)
  const watchLaterRef = useRef<HTMLDivElement>(null)
  const commentRef = useRef<HTMLButtonElement>(null)
  const [inlineFacts, setInlineFacts] = useState(false)
  const moreWrapRef = useRef<HTMLDivElement>(null)
  const actionElsRef = useRef<Partial<Record<WatchActionId, HTMLElement | null>>>({})
  const cachedActionWidths = useRef<Partial<Record<WatchActionId, number>>>({})
  const setActionRef = useCallback((id: WatchActionId) => (el: HTMLElement | null) => {
    actionElsRef.current[id] = el
  }, [])

  useLayoutEffect(() => {
    const ownerRow = ownerRowRef.current
    if (!ownerRow) return

    const measure = () => {
      for (const id of enabledActions) {
        const el = actionElsRef.current[id]
        if (el && el.offsetWidth > 0) cachedActionWidths.current[id] = el.offsetWidth
      }
      const rowWidth = ownerRow.clientWidth
      const stacked = typeof window !== 'undefined' && window.matchMedia('(max-width: 600px)').matches
      const wide = rowWidth >= 960 && !oneColumn
      setInlineFacts(wide)
      let availableWidth = rowWidth - (wide ? 242 : 0)
      if (!stacked) {
        const ownerInfo = ownerInfoRef.current
        const children = ownerInfo ? [...ownerInfo.children] as HTMLElement[] : []
        const ownerReserve = children.reduce((sum, child, index) => {
          const w = child.classList.contains('owner-text')
            ? Math.min(child.scrollWidth, MAX_OWNER_TEXT_RESERVE)
            : child.offsetWidth
          return sum + w + (index > 0 ? OWNER_ROW_GAP : 0)
        }, 0)
        availableWidth = Math.max(0, availableWidth - ownerReserve - (ownerInfo ? OWNER_ROW_GAP : 0))
      }
      if (watchLaterRef.current) availableWidth -= watchLaterRef.current.offsetWidth + ACTION_ROW_GAP
      if (commentRef.current) availableWidth -= commentRef.current.offsetWidth + ACTION_ROW_GAP
      const next = computeVisibleWatchActions({
        availableWidth,
        likeWidth: likeWrapRef.current?.offsetWidth || 150,
        moreWidth: moreWrapRef.current?.offsetWidth || 40,
        actionWidths: cachedActionWidths.current,
        enabled: enabledActions,
        gap: ACTION_ROW_GAP,
      })
      setActionsLayout(prev =>
        prev.inline.join(',') === next.inline.join(',') && prev.overflow.join(',') === next.overflow.join(',')
          ? prev
          : next,
      )
    }

    let pending = 0
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      cancelAnimationFrame(pending)
      pending = requestAnimationFrame(measure)
    }) : undefined
    observer?.observe(ownerRow)
    if (ownerInfoRef.current) observer?.observe(ownerInfoRef.current)
    if (likeWrapRef.current) observer?.observe(likeWrapRef.current)
    if (watchLaterRef.current) observer?.observe(watchLaterRef.current)
    if (commentRef.current) observer?.observe(commentRef.current)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      observer?.disconnect()
      cancelAnimationFrame(pending)
      window.removeEventListener('resize', measure)
    }
  }, [watch?.id, enabledActions, channel?.isSubscribed, watch?.likeCountText, canDiscuss, oneColumn])
  const [chatHiddenFor, setChatHiddenFor] = useState<string | undefined>(undefined)
  const [chatEmojis, setChatEmojis] = useState<{ videoId: string, items: readonly LiveChatEmoji[] }>({
    videoId: '',
    items: [],
  })
  const handleChatEmojis = useCallback(
    (items: readonly LiveChatEmoji[]) => setChatEmojis({ videoId, items }),
    [videoId],
  )
  // held as the video it was opened on, so the next video starts with the panel closed
  const [replayFor, setReplayFor] = useState<string | undefined>(undefined)
  const replayOpen = watch?.hasChatReplay === true && replayFor === videoId
  const fullChat = useFullscreenChat(videoId)
  const [sideChoice, setSideChoice] = useState<WatchTab>()
  const sideId = useId()
  const [replaySlot, setReplaySlot] = useState<HTMLDivElement | null>(null)
  const [chatSlot, setChatSlot] = useState<HTMLDivElement | null>(null)
  const keepConnectedSlot = (el: HTMLDivElement | null) => (current: HTMLDivElement | null) =>
    el ?? (current && !current.isConnected ? null : current)
  const bindReplaySlot = useCallback((el: HTMLDivElement | null) => setReplaySlot(keepConnectedSlot(el)), [])
  const replaySlotNode = replayOpen
    ? <div className='live-chat-slot' ref={bindReplaySlot} />
    : undefined
  const overScreen = useOverScreenSettings()
  const chatHidden = chatHiddenFor === videoId
  const keepChatMounted = !chatHidden || overScreen.enabled || !!fullChat
  const conversation = conversationOf(watch)
  const theaterChatDocked = inTheater && !oneColumn && ((conversation === 'live' && !chatHidden) || replayOpen)
  const bindChatSlot = useCallback((el: HTMLDivElement | null) => setChatSlot(keepConnectedSlot(el)), [])
  const liveChatSlot = conversation === 'live'
    ? keepChatMounted
      ? <div className='live-chat-slot' ref={bindChatSlot} />
      : <LiveChatTeaser onShow={() => selectSide('chat')} />
    : undefined

  const transcript = watch?.transcriptPanel ?? undefined
  const chapters = useEffectiveChapters({
    channelChapters: watch?.chapters,
    transcriptPanel: transcript,
    disabled: watch?.isLive === true,
  })
  const useTabs = !oneColumn && !inTheater && Boolean(conversation || transcript)
  const playingHere = playerSession.videoId === videoId
  const chapter = playingHere ? playerSession.chapter : -1
  const stageRef = useRef<HTMLDivElement>(null)
  useStickyPlayer(stageRef, playingHere && !unavailable && !oneColumn && !playerSession.inDocumentPip && theater !== 'fullscreen')
  const openList = playingHere ? playerSession.panel : undefined
  useBackCloses(oneColumn && Boolean(openList), () => setPanel(undefined))
  // Preserve the transcript's search and scroll position only when switching tabs. Closing a
  // list or leaving fullscreen should not keep a hidden panel listening to playback updates.
  const [retainedTranscriptFor, retainTranscript] = useState<string>()
  useLayoutEffect(() => {
    if (openList) retainTranscript(undefined)
  }, [openList, videoId])
  const currentTab: WatchTab = openList ? 'transcript'
    : (conversation === 'live' && !chatHidden || replayOpen) && sideChoice !== 'suggestions' ? 'chat'
      : 'suggestions'

  const selectSide = (tab: WatchTab) => {
    if (tab !== 'transcript' && openList === 'transcript') retainTranscript(videoId)
    setPanel(tab === 'transcript' ? openList ?? 'transcript' : undefined)
    if (tab === 'transcript') return
    setSideChoice(tab)
    if (tab === 'chat') {
      if (conversation === 'live') setChatHiddenFor(undefined)
      else setReplayFor(videoId)
    }
  }
  const videoPanel = playingHere
    ? watchPanel({
      videoId,
      open: openList ?? (useTabs && retainedTranscriptFor === videoId ? 'transcript' : undefined),
      chapters,
      chapter,
      transcript,
      fit: oneColumn || inTheater ? undefined : stageRef,
    })
    : undefined

  useLayoutEffect(() => {
    if (unavailable) return
    return registerWatchAmbientStage(stageRef.current)
  }, [unavailable, videoId])

  useLayoutEffect(() => {
    if (!commentsEnded || oneColumn || frozenSidebarCount !== undefined || !related) return
    const commentsBottom = commentsSlotRef.current?.getBoundingClientRect().bottom ?? 0
    const listEl = suggestionsListRef.current ?? secondaryRef.current
    const suggestionsTop = listEl?.getBoundingClientRect().top ?? commentsBottom
    const firstCard = suggestionsListRef.current?.querySelector('article')
    const cardPitch = firstCard ? Math.max(48, Math.round(firstCard.getBoundingClientRect().height + 8)) : COMPACT_CARD_PITCH_PX
    const fit = Math.max(MIN_SIDEBAR_FIT_COUNT, Math.ceil(Math.max(0, commentsBottom - suggestionsTop) / cardPitch))
    setFrozenSidebarCount(Math.min(related.length, fit))
  }, [commentsEnded, oneColumn, frozenSidebarCount, related])

  const showingSuggestionsTab = !useTabs || currentTab === 'suggestions'
  const endSplit = computeEndOfCommentsSplit({
    totalRelated: related?.length ?? 0,
    hasMoreRelated: Boolean(relatedCursor),
    commentsEnded,
    oneColumn,
    showingSuggestionsTab,
    sidebarFitCount: frozenSidebarCount ?? DEFAULT_SIDEBAR_FIT_COUNT,
    frozenSidebarCount,
  })
  const sidebarRelated = related && !oneColumn ? related.slice(0, endSplit.sidebarCount) : related
  const endGridVideos = related && endSplit.showEndGrid ? related.slice(endSplit.gridStartIndex) : []

  useEffect(() => {
    if (!endSplit.autoLoadForGrid || !relatedCursor || moreLoading || chipLoading || chipError || moreFailedCursor === relatedCursor) return
    void loadMoreRelated()
  }, [endSplit.autoLoadForGrid, relatedCursor, moreLoading, chipLoading, chipError, moreFailedCursor, loadMoreRelated])

  if (unavailable) {
    return (
      <main css={unavailableStyle}>
        <h1>{unavailable}</h1>
        <div className='actions'>
          <Link href='/' className='home'>GO TO HOME</Link>
          <OpenOriginalOnceButton />
        </div>
      </main>
    )
  }

  return (
    <main
      css={style}
      data-ambient-full-page={ambientFullPage ? 'true' : undefined}
      data-watch-layer-order={watchBackdropLayers.layerOrder.join(',')}
      className={inTheater
        ? ['theater', theater === 'fullscreen' ? 'theater-fullscreen' : '', theaterChatDocked ? 'theater-chat' : ''].filter(Boolean).join(' ')
        : undefined}
    >
      {/* what stands beside the video, for the window of a party's chat (components/party-chat.tsx) */}
      <div className='stage' ref={stageRef} data-watch-player-stage={theater === 'fullscreen' ? 'full' : inTheater || oneColumn ? 'wide' : 'beside'}>
        {/* The player is NOT mounted here: it lives above the router, so leaving the page docks it rather than destroying its SABR session */}
        <div className='player-slot'>
          <div className='player-mount' ref={claimPlayer} />
          {playingHere && playerSession.inDocumentPip
            ? (
              <div className='pip-placeholder' data-pip-placeholder='true'>
                <p>Playing in Picture-in-Picture</p>
                <button type='button' onClick={() => exitDocumentPip()}>Return to video</button>
              </div>
            )
            : undefined}
        </div>
      </div>
      {oneColumn && videoPanel ? <div className='panel-slot'>{videoPanel}</div> : undefined}
      <div className='columns'>
        <div className='primary'>
          {oneColumn ? (replaySlotNode ?? liveChatSlot) : undefined}
          {displayTitle
            ? (
              <div className='title-row'>
                <h1 className='title' dir='auto'>{watch?.titleRuns && displayTitle === watch.title ? <RichText runs={watch.titleRuns} /> : displayTitle}</h1>
                {deArrow.hasDeArrow
                  ? (
                    <button
                      type='button'
                      className='dearrow-toggle'
                      data-dearrow-toggle='true'
                      aria-pressed={deArrow.showingOriginal}
                      onClick={deArrow.toggleOriginal}
                    >
                      {deArrow.showingOriginal ? 'Show DeArrow' : 'Show original'}
                    </button>
                  )
                  : undefined}
              </div>
            )
            : undefined}
          {watch && !inlineFacts && <WatchFacts watch={watch} />}
          {watch?.isMembersOnly ? <MembersOnly /> : undefined}
          {watch?.badges?.length ? <div className='labels'>{watch.badges.map(label => <span key={label}>{label}</span>)}</div> : undefined}
          {watchError && !watch && !watchFetching ? <DataFailure error={watchError} reexecute={reexecuteWatch} /> : undefined}
          {watch?.title
            ? (
              <div className='owner-row' ref={ownerRowRef}>
                {/* youtube.com opens the choice of a collaboration's channels from its avatars, its names and its Subscribe */}
                {watch.byline?.length && watch.collaborators?.length
                  ? (
                    <div className='owner-info' ref={ownerInfoRef}>
                      <CollaboratorsButton channels={watch.collaborators} subscribe className='avatars' label='Collaboration channels'>
                        <AvatarStack channels={watch.collaborators} />
                      </CollaboratorsButton>
                      <div className='owner-text'>
                        <CollaboratorsButton channels={watch.collaborators} subscribe className='channel-name'>
                          <span className='name'><BylineNames parts={watch.byline} /></span>
                        </CollaboratorsButton>
                      </div>
                      <div css={subscribeStyle}>
                        <CollaboratorsButton channels={watch.collaborators} subscribe className='subscribe'>{follows ? 'Follow' : 'Subscribe'}</CollaboratorsButton>
                      </div>
                    </div>
                  )
                  : channel
                  ? (
                    <div className='owner-info' ref={ownerInfoRef}>
                      <Link
                        href={`/channel/${channel.id}`}
                        className={channel.avatar ? 'avatar' : 'avatar fallback'}
                        aria-label={channel.name}
                      >
                        {channel.avatar
                          ? <img loading='lazy' src={channel.avatar} alt='' />
                          : channel.name.slice(0, 1).toUpperCase()}
                      </Link>
                      <div className='owner-text'>
                        <CreatorLink channel={channel} className='channel-name'>
                          <span className='name'>{channel.name}</span>
                          <VerifiedBadge channel={channel} />
                        </CreatorLink>
                        {channel.subscriberCountText
                          ? <div className='sub-count'>{channel.subscriberCountText}</div>
                          : undefined}
                      </div>
                      <SubscribeButton
                        channel={channel}
                        subscribed={channel.isSubscribed}
                        notificationLevel={channel.notificationLevel}
                        compact
                      />
                    </div>
                  )
                  : undefined}
                {inlineFacts && <WatchFacts watch={watch} />}
                <div className='actions'>
                  <div className='action-slot' ref={likeWrapRef}>
                    <LikePill videoId={videoId} likeStatus={watch?.likeStatus} likeCount={watch?.likeCount} likeCountText={watch?.likeCountText} />
                  </div>
                  {oneColumn && canDiscuss && (
                    <button
                      type='button'
                      className='comment-trigger'
                      ref={commentRef}
                      aria-label='Comments'
                      aria-description={commentCount ? `${commentCount} comments` : undefined}
                      aria-expanded={sheetOpen}
                      aria-haspopup='dialog'
                      onClick={() => {
                        commentRef.current?.focus({ preventScroll: true })
                        setCommentsFor(videoId)
                      }}
                    >
                      <CommentsIcon size={20} filled={sheetOpen} />
                      {compactCount && <span>{compactCount}</span>}
                    </button>
                  )}
                  <div key='share' className='action-slot' ref={setActionRef('share')}>
                    <button
                      type='button'
                      className='round'
                      data-quick-share={quickShare.quickShareButton ? 'true' : undefined}
                      aria-label='Share'
                      onClick={(event: MouseEvent) => quickShare.onShareClick(event, () => setSharing(true))}
                    >
                      {quickShare.copied
                        ? <Check size={20} aria-hidden='true' />
                        : <Share2 size={20} aria-hidden='true' />}
                    </button>
                    <span className='action-tooltip' role='tooltip'>{quickShare.title}</span>
                  </div>
                  <div ref={watchLaterRef} className='action-slot'>
                    <WatchLaterButton videoId={videoId} compact={!inlineFacts} />
                  </div>
                  {actionsLayout.inline.filter(id => id !== 'share').map((id) => {
                    if (id === 'save') {
                      return (
                        <div key='save' className='action-slot' ref={setActionRef('save')}>
                          <SaveMenu
                            includeWatchLater={false}
                            videoId={videoId}
                            trigger={(
                              <button type='button' className='round' aria-label='Save'>
                                <Save size={20} aria-hidden='true' />
                              </button>
                            )}
                          />
                          <span className='action-tooltip' role='tooltip'>Save</span>
                        </div>
                      )
                    }
                    if (id === 'hype') {
                      return (
                        <div key='hype' className='action-slot' ref={setActionRef('hype')}>
                          <button
                            type='button'
                            className='round'
                            aria-label='Hype'
                            onClick={() => setHyping(true)}
                          >
                            <Sparkles size={20} strokeWidth={1.5} aria-hidden='true' />
                          </button>
                          <span className='action-tooltip' role='tooltip'>Hype</span>
                        </div>
                      )
                    }
                    return (
                      <div key='download' className='action-slot' ref={setActionRef('download')}>
                        <button
                          type='button'
                          className='round'
                          aria-label='Download'
                          onClick={() => openDownloadDialog({
                            videoId,
                            title: watch.title ?? 'Video',
                            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
                            channelName: channel?.name ?? watch.byline?.map(part => part.text).join(' '),
                          })}
                        >
                          <Downloads size={20} aria-hidden='true' />
                        </button>
                        <span className='action-tooltip' role='tooltip'>Download</span>
                      </div>
                    )
                  })}
                  <div className='action-slot action-slot-end' ref={moreWrapRef}>
                    <Menu
                      label='More actions'
                      trigger={
                        <button type='button' className='round' aria-label='More actions'>
                          <More size={20} />
                        </button>
                      }
                    >
                      {actionsLayout.overflow.includes('save')
                        ? <MenuItem icon={Save} label='Save' onSelect={() => setSaving(true)} />
                        : undefined}
                      {actionsLayout.overflow.includes('hype')
                        ? <MenuItem icon={Sparkles} label='Hype' onSelect={() => setHyping(true)} />
                        : undefined}
                      {actionsLayout.overflow.includes('download')
                        ? (
                          <MenuItem
                            icon={Downloads}
                            label='Download'
                            onSelect={() => openDownloadDialog({
                              videoId,
                              title: watch.title ?? 'Video',
                              thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
                              channelName: channel?.name ?? watch.byline?.map(part => part.text).join(' '),
                            })}
                          />
                        )
                        : undefined}
                      {channel
                        ? <MenuItem icon={FolderPlus} label='Groups' onSelect={() => setGrouping(true)} />
                        : undefined}
                      <MenuItem
                        icon={Flag}
                        label='Report'
                        onSelect={() => {
                          window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, '_blank', 'noopener,noreferrer')
                        }}
                      />
                    </Menu>
                    <span className='action-tooltip' role='tooltip'>More actions</span>
                  </div>
                </div>
              </div>
            )
            : undefined}
          {watch?.publisherNote ? <div className='publisher-note'><RichText runs={watch.publisherNote} /></div> : undefined}
          <div className='about'>
            {watch && (watch.description || watch.viewCountText || watch.publishedDateText || watch.summary || watch.howThisWasMade || effectiveHype?.pointsText || effectiveHype?.rankText)
              ? (
                <DescriptionBox
                  key={`description:${videoId}`}
                  {...descriptionOf(watch)}
                  onWatch
                  ownerId={channel?.id}
                  hypePointsText={effectiveHype?.pointsText}
                  hypeExactPointsText={effectiveHype?.exactPointsText}
                  hypeRankText={effectiveHype?.rankText}
                  hypeLeaderboardUrl={effectiveHype?.leaderboardUrl}
                  onOpenHype={hasHype ? () => setHyping(true) : undefined}
                  videoId={videoId}
                  thumbnail={videoId ? `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg` : undefined}
                  chapters={chapters}
                  currentChapter={chapter}
                  onViewChapters={() => setPanel('chapters')}
                  onShowTranscript={transcript ? () => setPanel('transcript') : undefined}
                />
              )
              : undefined}
            {watch?.hasChatReplay ? <ChatReplayTeaser open={replayOpen} onOpen={() => selectSide('chat')} /> : undefined}
          </div>
        </div>
        {useTabs || watchFetching || playlist || queue.items.length > 0 || (conversation === 'live' && !oneColumn && !theaterChatDocked) || (replayOpen && !theaterChatDocked) || (related && related.length > 0) || relatedChips.length > 0 || chipLoading || Boolean(chipError) || (!oneColumn && videoPanel)
          ? (
            <aside className='secondary' ref={secondaryRef}>
              {useTabs && (
                <WatchSideTabs
                  panel={sideId}
                  active={currentTab}
                  transcript={Boolean(transcript)}
                  chapters={openList === 'chapters'}
                  conversation={conversation}
                  onChange={selectSide}
                />
              )}
              <div className='watch-side-content' id={useTabs ? sideId : undefined} role={useTabs ? 'tabpanel' : undefined}
                aria-labelledby={useTabs ? `${sideId}-${currentTab}` : undefined}>
                <div className='watch-side-content' hidden={useTabs && currentTab !== 'chat' && !chatHidden}>
                  {oneColumn || theaterChatDocked ? undefined : replaySlotNode}
                  {oneColumn || theaterChatDocked ? undefined : liveChatSlot}
                </div>
                <div className='watch-side-content' hidden={useTabs && currentTab !== 'transcript'}>
                  {oneColumn ? undefined : videoPanel}
                </div>
                <div className='watch-side-content' hidden={useTabs && currentTab !== 'suggestions'}>
                  {playlist ? <PlaylistPanel playlist={playlist} /> : queue.items.length > 0 ? <QueuePanel /> : undefined}
                  {relatedChips.length > 0
                    ? (
                      <div className='related-chips' role='region' aria-label='Related video filters'>
                        <Rail label='filters' count={relatedChips.length} variant='edge' resetKey={videoId}>
                          {relatedChips.map(chip => {
                            const active = chip.id === activeChipId
                            return (
                              <button
                                key={`${chip.id}:${chip.label}`}
                                type='button'
                                className={active ? 'related-chip active' : 'related-chip'}
                                aria-pressed={active}
                                onClick={() => void selectChip(chip.id)}
                              >
                                {chip.label}
                              </button>
                            )
                          })}
                        </Rail>
                      </div>
                    )
                    : undefined}
                  {chipError
                    ? (
                      <p className='related-notice'>
                        <span>{chipError}</span>
                        <button type='button' className='related-retry' onClick={() => void selectChip(activeChipId)}>
                          Retry
                        </button>
                      </p>
                    )
                    : !chipLoading && activeChipId !== '' && related?.length === 0
                    ? <p className='related-notice'>No videos under this filter.</p>
                    : oneColumn
                    ? (
                      <div className='related-grid'>
                        {related
                          ? suggestionCards(related, item => (
                            <VideoCard
                              key={item.id}
                              video={item.isShort ? { ...item, isShort: undefined } : item}
                              variant='shelf'
                              recommendable
                            />
                          ))
                          : RELATED_SKELETON_KEYS.map(key => <VideoCardSkeleton key={key} />)}
                      </div>
                    )
                    : (
                      <div className='watch-side-content' ref={suggestionsListRef}>
                        {sidebarRelated
                          ? suggestionCards(sidebarRelated, item => <VideoCardCompact key={item.id} video={item} recommendable />, true)
                          : RELATED_SKELETON_KEYS.map(key => <VideoCardCompactSkeleton key={key} />)}
                      </div>
                    )}
                  {relatedCursor && !chipError
                    ? oneColumn
                      ? (
                        <button
                          type='button'
                          className='show-more-related'
                          disabled={moreLoading || chipLoading}
                          onClick={() => void loadMoreRelated()}
                        >
                          {moreLoading ? 'Loading…' : moreFailedCursor === relatedCursor ? 'Retry' : 'Show more'}
                        </button>
                      )
                      : !endSplit.sidebarInfiniteScroll
                      ? undefined
                      : moreFailedCursor === relatedCursor
                      ? (
                        <button
                          type='button'
                          className='show-more-related'
                          disabled={moreLoading || chipLoading}
                          onClick={() => void loadMoreRelated()}
                        >
                          Retry
                        </button>
                      )
                      : (
                        <FeedSentinel
                          onVisible={() => void loadMoreRelated()}
                          disabled={moreLoading || chipLoading}
                        />
                      )
                    : undefined}
                </div>
              </div>
            </aside>
          )
          : undefined}
        <div className='comments-slot' ref={commentsSlotRef}>
          {!oneColumn && commentsReady && !watchFetching && watch && !watch.commentsHidden
            ? (
              <ErrorBoundary key={`comments:${videoId}`}>
                <Suspense fallback={null}>
                  <Comments
                    videoId={videoId}
                    commentCountText={watch.commentCountText}
                    extraCustomEmojis={chatEmojis.videoId === videoId ? chatEmojis.items : undefined}
                    onEndReached={setCommentsEnded}
                  />
                </Suspense>
              </ErrorBoundary>
            )
            : undefined}
        </div>
        {endSplit.showEndGrid && !chipError
          ? (
            <section className='comments-end-suggestions' data-comments-end-grid='true' aria-label='Suggested videos'>
              <h2 className='comments-end-heading'>Suggested videos</h2>
              <div className='comments-end-grid'>
                {endGridVideos.length > 0
                  ? endGridVideos.map(item => (
                    <VideoCard
                      key={item.id}
                      video={item.isShort ? { ...item, isShort: undefined } : item}
                      variant='shelf'
                      recommendable
                    />
                  ))
                  : moreLoading
                  ? RELATED_SKELETON_KEYS.slice(0, 4).map(key => <VideoCardSkeleton key={key} />)
                  : undefined}
              </div>
              {moreFailedCursor === relatedCursor && relatedCursor
                ? (
                  <button
                    type='button'
                    className='show-more-related'
                    disabled={moreLoading || chipLoading}
                    onClick={() => void loadMoreRelated()}
                  >
                    Retry
                  </button>
                )
                : moreLoading && endGridVideos.length > 0
                ? <p className='related-notice' role='status'>Loading more videos…</p>
                : undefined}
              <FeedSentinel
                onVisible={() => void loadMoreRelated()}
                disabled={moreLoading || chipLoading || !relatedCursor || moreFailedCursor === relatedCursor}
              />
            </section>
          )
          : undefined}
      </div>
      {theaterChatDocked
        ? <aside className='theater-chat-rail' aria-label='Live chat rail'>{replaySlotNode ?? liveChatSlot}</aside>
        : undefined}
      {replayOpen || (conversation === 'replay' && fullChat)
        ? (
          <ChatReplay
            key={`replay:${videoId}`}
            videoId={videoId}
            onClose={fullChat?.close ?? (() => setReplayFor(undefined))}
            panelContainer={fullChat?.node ?? replaySlot}
          />
        )
        : undefined}
      {conversation === 'live' && keepChatMounted
        ? (
          <LiveChat
            key={`chat:${videoId}`}
            videoId={videoId}
            subscribed={channel?.isSubscribed ?? undefined}
            broadcaster={broadcaster}
            hidden={chatHidden && !fullChat}
            paused={playingHere && playerSession.paused}
            panelContainer={fullChat?.node ?? chatSlot}
            onHide={fullChat?.close ?? (() => setChatHiddenFor(videoId))}
            onShow={() => selectSide('chat')}
            onCustomEmojis={handleChatEmojis}
          />
        )
        : undefined}
      {sharing ? <ShareDialog videoId={videoId} title={watch?.title ?? undefined} list={listId} isLive={watch?.isLive === true} onClose={() => setSharing(false)} /> : undefined}
      {sheetOpen && watch && (
        <Dialog title='Comments' onClose={closeComments} bottomSheet>
          <ErrorBoundary>
            <Suspense fallback={<p role='status'>Loading comments…</p>}>
              <Comments
                variant='compact'
                videoId={videoId}
                commentCountText={watch.commentCountText}
                extraCustomEmojis={chatEmojis.videoId === videoId ? chatEmojis.items : undefined}
                onClose={closeComments}
              />
            </Suspense>
          </ErrorBoundary>
        </Dialog>
      )}
      {saving ? <SaveDialog includeWatchLater={false} videoId={videoId} onClose={() => setSaving(false)} /> : undefined}
      {hyping && effectiveHype
        ? (
          <HypeDialog
            videoId={videoId}
            hype={effectiveHype}
            onAwarded={(result: HypeAwardResult) => setHypeUpdate({ videoId, result })}
            onClose={() => setHyping(false)}
          />
        )
        : undefined}
      {grouping && channel
        ? (
          <GroupsDialog
            channel={{ id: channel.id, name: channel.name, avatar: channel.avatar ?? undefined }}
            hints={{ handle: channel.handle, isVerifiedArtist: channel.isVerifiedArtist }}
            onClose={() => setGrouping(false)}
          />
        )
        : undefined}
    </main>
  )
}

export default WatchPage
