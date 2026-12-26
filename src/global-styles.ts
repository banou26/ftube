import { css } from '@emotion/react'

import { BRAND_BLACK, BRAND_YELLOW, DEFAULT_SEEK_COLOR } from './theme/palette'

export const globalStyles = css`
  /* Dark is the base palette; the light block below overrides only what
     changes. 'Device' is resolved to one of the two in JS rather than by a
     media query, so an explicit choice always wins without a specificity
     fight. Inverse tokens are the pair that swaps between themes (the active
     chip is a light pill in dark mode and a dark pill in light mode), so they
     must stay distinct from --bg-base / --text-primary. */
  :root {
    color-scheme: dark;

    --bg-base: #0f0f0f;
    --bg-subtle: #1f1f1f;
    --bg-elevated: #212121;
    --bg-menu: #282828;
    --bg-chip: #272727;
    --bg-chip-hover: #3f3f3f;
    --bg-selected: #272727;
    --bg-hover: rgba(255, 255, 255, 0.1);
    --bg-hover-strong: rgba(255, 255, 255, 0.15);
    --card-hover-alpha: 0.22;
    --bg-input: #121212;
    --bg-input-button: #222222;
    --bg-inverse: #f1f1f1;
    --bg-inverse-hover: #ffffff;

    --border: #303030;
    --border-strong: #3f3f3f;
    --border-subtle: rgba(255, 255, 255, 0.2);

    --text-primary: #f1f1f1;
    --text-secondary: #aaaaaa;
    --text-tertiary: #717171;
    --text-placeholder: #888888;
    --text-inverse: #0f0f0f;

    --accent: #3ea6ff;
    --accent-hover: rgba(62, 166, 255, 0.15);
    --accent-focus: #1c62b9;
    --accent-inverse: #065fd4;
    /* youtube.com's chapter time pills, opaque so the line joining them stops at each */
    --accent-tint: #263850;
    /* the time of the transcript line playing, from the palette of youtube.com's answer for g6Die8gVFn0 (2026-11-10),
       which varies a little from video to video */
    --transcript-tint: rgba(69, 118, 201, 0.169);
    --transcript-tint-text: #acbedd;
    --danger: #f28b82;
    --membership: #2ba640;

    --shadow-menu: 0 0.4rem 3.2rem rgba(0, 0, 0, 0.4);

    /* Theme-invariant on purpose, so the light block below must NOT override
       them: anything drawn over a thumbnail or the video surface sits on media
       rather than on the page. */
    --live: #e1002d;
    --automatic-seek-color: var(--theme-color, ${DEFAULT_SEEK_COLOR});
    --seek-color: var(--automatic-seek-color);
    /* Black on a light ground and yellow on a dark one, since yellow has a contrast of 1.6 on white. A surface that is
       dark in both themes, such as a video, says color-scheme: dark. A theme color that somebody chose (theme/palette.ts)
       takes the place of all four. */
    --brand: var(--theme-color, light-dark(${BRAND_BLACK}, ${BRAND_YELLOW}));
    --brand-ink: var(--theme-color-ink, light-dark(${BRAND_YELLOW}, ${BRAND_BLACK}));
    --action-fill: light-dark(${BRAND_BLACK}, ${BRAND_YELLOW});
    --action-ink: light-dark(${BRAND_YELLOW}, ${BRAND_BLACK});
    --bg-scrim: rgba(0, 0, 0, 0.5);
    --bg-badge: rgba(0, 0, 0, 0.8);
    --text-on-media: #ffffff;

    --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

    --header-height: 5.6rem;
    /* FKN's bar in its Docked mode pushes the page down: @fkn/lib then sets html's margin-top and --fkn-inset-top on
       the root (40 px, 48 px at 620 px wide or less), and in no other mode. The fixed header starts below it, so
       anything placed under the header uses this rather than --header-height. */
    --header-bottom: calc(var(--fkn-inset-top, 0px) + var(--header-height));
    --phone-bottom-inset: var(--phone-bar-height, 0px);
    --guide-width: 24rem;
    --guide-mini-width: 7.2rem;

    --z-easter-egg: 900;
    --z-guide: 1000;
    --z-header: 2000;
    --z-drawer: 2100;
    --z-popup: 2200;
    --z-dialog: 2300;
    --z-toast: 2400;

    --ambient-theme-scale: 1;
    --ambient-glass-border: rgba(255, 255, 255, 0.24);
    --ambient-glass-text-shadow: 0 1px 2px rgba(0, 0, 0, 0.55);
    --ambient-glass-icon-shadow: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.5));
    --ambient-guide-active-bg: rgba(255, 255, 255, 0.14);
    --ambient-guide-active-hover-bg: rgba(255, 255, 255, 0.2);
  }

  :root:has(aside[data-collapsed='true'][data-miniplayer-aspect]) {
    --phone-player-height: 5.6rem;
    --phone-player-bottom: var(--phone-bar-height, var(--phone-keyboard-height, env(safe-area-inset-bottom, 0px)));
    --phone-bottom-inset: calc(var(--phone-player-bottom) + var(--phone-player-height));
  }

  /* The page is #f9f9f9 rather than white so that raised surfaces (menus,
     dialogs, cards) can be white and still read as raised. Every --bg-* pair
     that meets in one rule (a surface and its hover, a track and its ring)
     must resolve to different values here: dark has eight distinct surface
     greys to separate them, and collapsing them all onto white is what makes
     hover states and card edges silently vanish in light mode. */
  :root[data-theme='light'] {
    color-scheme: light;

    --bg-base: #f9f9f9;
    --bg-subtle: #ffffff;
    --bg-elevated: #f2f2f2;
    --bg-menu: #ffffff;
    --bg-chip: #f2f2f2;
    --bg-chip-hover: #e5e5e5;
    --bg-selected: #e5e5e5;
    --bg-hover: rgba(0, 0, 0, 0.05);
    --bg-hover-strong: rgba(0, 0, 0, 0.1);
    --card-hover-alpha: 0.13;
    --bg-input: #ffffff;
    --bg-input-button: #f8f8f8;
    --bg-inverse: #0f0f0f;
    --bg-inverse-hover: #000000;

    --shadow-menu: 0 0.2rem 1.2rem rgba(0, 0, 0, 0.15);

    --border: #d9d9d9;
    --border-strong: #d9d9d9;
    --border-subtle: rgba(0, 0, 0, 0.1);

    --text-primary: #0f0f0f;
    --text-secondary: #606060;
    --text-tertiary: #909090;
    --text-placeholder: #909090;
    --text-inverse: #ffffff;

    --accent: #065fd4;
    --accent-hover: rgba(6, 95, 212, 0.1);
    --accent-focus: #065fd4;
    --accent-inverse: #3ea6ff;
    --accent-tint: #def1ff;
    --transcript-tint: rgba(69, 118, 201, 0.129);
    --transcript-tint-text: #3a4d6e;
    --danger: #c5221f;
    --membership: #107516;

    --ambient-theme-scale: 0.35;
    --ambient-glass-border: rgba(0, 0, 0, 0.22);
    --ambient-glass-text-shadow: 0 1px 2px rgba(255, 255, 255, 0.72);
    --ambient-glass-icon-shadow: drop-shadow(0 1px 2px rgba(255, 255, 255, 0.65));
    --ambient-guide-active-bg: rgba(0, 0, 0, 0.08);
    --ambient-guide-active-hover-bg: rgba(0, 0, 0, 0.13);
  }

  *,
  *::before,
  *::after {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }

  * {
    scrollbar-width: thin;
    scrollbar-color: var(--text-tertiary) transparent;
  }

  /* less the margin FKN's Docked bar puts above it, or every page would scroll by that much */
  html {
    font-size: 62.5%;
    min-height: calc(100% - var(--fkn-inset-top, 0px));
    /* Safari on an iPhone otherwise enlarges long texts when the phone is turned on its side */
    text-size-adjust: 100%;
  }

  /* Safari on an iPhone enlarges the page for a field with smaller letters, and leaves it so */
  @media (pointer: coarse) {
    input, textarea, select { font-size: 1.6rem !important; }
  }

  body,
  #app {
    min-height: 100%;
  }

  body {
    font-family: 'Roboto', Arial, sans-serif;
    font-size: 1.4rem;
    background-color: var(--bg-base);
    color: var(--text-primary);
  }

  /* Match the weight of the rounded glyphs without changing filled or emphasis marks. */
  :where(svg.lucide[stroke-width^='1.']) { stroke-width: 2; }

  /* A title that is read from the right stands where the others do, beside its picture, rather than at the far end of a wide row. */
  :where([dir='auto']:dir(rtl)) {
    width: fit-content;
    max-width: 100%;
  }

  button,
  input {
    font: inherit;
  }

  a {
    color: inherit;
    text-decoration: none;
  }

  ul {
    list-style: none;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  [data-kb-card='true'] {
    scroll-margin-top: calc(var(--header-bottom) + 6.4rem);
    scroll-margin-bottom: 2.4rem;
    scroll-margin-inline: 2.4rem;
  }

  [data-kb-card='true'][data-kb-nav-focus='true'] {
    border-radius: 1.2rem;
  }

  [data-kb-nav-focus='true'] {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    scroll-margin-top: calc(var(--header-bottom) + 6.4rem);
    scroll-margin-bottom: 2.4rem;
    scroll-margin-inline: 2.4rem;
  }
`
