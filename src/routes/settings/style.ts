import { css } from '@emotion/react'

import { PAGE_BACKDROP_CHROME_BG } from '../../components/page-backdrop'

/** Page-level layout and the shared row styles used by local and YouTube preferences. */
export const settingsStyle = css`
  --space: clamp(2.4rem, 5vw, 7.6rem);
  display: grid;
  grid-template-columns: minmax(21rem, 24.8rem) minmax(0, 1fr);
  gap: var(--space);
  align-items: start;
  margin: 0 auto;
  max-width: 121rem;
  padding: 3.2rem clamp(2.2rem, 4vw, 5.2rem) calc(6rem + var(--phone-bottom-inset, 0px));
  color: var(--text-primary);
  font-size: 1.45rem;
  line-height: 1.45;

  .settings-sidebar, .settings-panel { min-width: 0; }
  .settings-panel { container: settings / inline-size; }
  .settings-panel #custom-appearance { padding-top: 0; }
  .settings-sidebar {
    position: sticky;
    top: calc(var(--header-bottom) + 2.4rem);
    max-height: calc(100dvh - var(--header-bottom) - 4rem);
    overflow-y: auto;
    scrollbar-width: thin;
    padding: 0.3rem;
    margin: -0.3rem;
  }

  .settings-tools h1, .headline {
    margin: 0;
    font-size: 2.5rem;
    line-height: 3.4rem;
    letter-spacing: -0.055rem;
    font-weight: 700;
  }
  .headline { margin-bottom: 2.2rem; outline: none; }
  .settings-tools { display: grid; gap: 1.8rem; }
  .settings-search {
    display: flex;
    align-items: center;
    height: 4.2rem;
    border-radius: 1.1rem;
    padding-inline: 1.3rem 0.5rem;
    gap: 1rem;
    background: var(--bg-chip);
    color: var(--text-secondary);
  }
  .settings-search:focus-within { box-shadow: 0 0 0 2px var(--accent-focus); }
  .settings-search input {
    flex: 1;
    min-width: 0;
    width: 100%;
    height: 100%;
    outline: none;
    font: inherit;
    background: transparent;
    color: var(--text-primary);
    border: 0;
    padding: 0;
    text-overflow: ellipsis;
  }
  .settings-search input::placeholder { opacity: 1; color: var(--text-secondary); }
  .settings-search input::-webkit-search-cancel-button { display: none; }
  .settings-search button, .settings-back {
    flex: none;
    background: none;
    border: none;
    color: var(--text-primary);
    border-radius: 50%;
    display: grid;
    width: 3.4rem;
    height: 3.4rem;
    place-items: center;
    padding: 0;
    cursor: pointer;
  }
  .settings-search button:hover, .settings-back:hover { background: var(--bg-hover); }
  .nav-group { margin-top: 2.3rem; }
  @media(min-width: 841px) and (max-height: 815px) {
    padding-top: 2.2rem;
    .settings-sidebar { top: calc(var(--header-bottom) + 1.6rem); max-height: calc(100dvh - var(--header-bottom) - 3rem); }
    .settings-sidebar .nav-group { margin-top: 1.6rem; }
    .settings-sidebar .settings-nav a { min-height: 4rem; padding-block: 0.7rem; }
    .settings-tools { gap: 1.2rem; }
  }
  .nav-group h2 {
    font-weight: 500;
    font-size: 1.3rem;
    color: var(--text-secondary);
    margin: 0 1.3rem 0.7rem;
  }
  .settings-nav a, .settings-results a {
    display: flex;
    align-items: center;
    gap: 1.4rem;
    min-height: 4.4rem;
    padding: 1rem 1.3rem;
    border-radius: 1rem;
    color: var(--text-primary);
    text-decoration: none;
  }
  & :is(.settings-nav, .settings-results) a svg { flex: none; }
  & :is(.settings-nav, .settings-results) a span { min-width: 0; flex: 1; }
  & :is(.settings-nav, .settings-results) a small {
    display: block;
    color: var(--text-secondary);
    font-size: 1.3rem;
    line-height: 1.4;
    margin-top: 0.2rem;
    font-weight: 400;
  }
  .settings-nav a[aria-current], .settings-results a[aria-selected=true] {
    font-weight: 600;
    background: var(--bg-chip);
  }
  .settings-nav a:hover, .settings-results a:hover { background-color: var(--bg-hover); }
  .settings-results { list-style: none; padding: 0; margin: 0; }
  .settings-results li + li { margin-top: 0.35rem; }
  .settings-results a { padding-block: 1.2rem; font-weight: 500; }
  .settings-results a svg:last-child { color: var(--text-secondary); }
  .search-empty { padding: 2rem 0; color: var(--text-secondary); }
  .search-highlight { outline: 2px solid var(--accent-focus); outline-offset: 3px; border-radius: 0.8rem; }
  .settings-panel :is(button, input, select, summary, a, [tabindex]) {
    scroll-margin-block: calc(var(--header-bottom) + 3rem) calc(var(--phone-bottom-inset, 0px) + 8rem);
  }
  & :is(a, button, summary, select, input:not([type=search])):focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }
  .settings-nav a:focus-visible, .settings-results a:focus-visible { outline-offset: -2px; }

  .setting-row { padding-bottom: 2.3rem; min-width: 0; }
  .setting-row + .setting-row { padding-top: 2.3rem; border-top: 1px solid var(--border-subtle); }
  .group-heading { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 0.8rem; }
  .group-heading, .setting-row > .group-label { margin: 0 0 0.85rem; }
  .group-label { font-size: 1.7rem; line-height: 2.4rem; font-weight: 600; margin: 0; overflow-wrap: anywhere; }
  .group-controls { min-width: 0; }
  .group-controls .row, .settings-disclosure > summary, .settings-action {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.8rem;
    min-height: 4.8rem;
    padding-block: 0.6rem;
  }
  .row-label { min-width: 0; overflow-wrap: anywhere; }
  .row > .choice, .row > .action-pill { overflow-wrap: anywhere; }
  .group-controls .row > .select, .row > .choices { margin-inline-start: auto; }
  .row:has(> .choices.segmented) { flex-wrap: wrap; }
  .sub-note {
    display: block;
    font-size: 1.3rem;
    line-height: 1.45;
    color: var(--text-secondary);
    margin: 0.3rem 0;
    max-width: 64ch;
  }
  .group-controls label.row { cursor: pointer; }
  .group-controls label.row:has(input:disabled) { cursor: default; color: var(--text-secondary); }
  .group-controls input.toggle[type=checkbox] {
    appearance: none;
    flex: none;
    width: 3.8rem;
    height: 2.2rem;
    margin: 0;
    background: var(--bg-chip-hover);
    border: 1px solid var(--border-strong);
    border-radius: 2rem;
    display: grid;
    align-items: center;
    cursor: pointer;
    padding-inline: 0.2rem;
    color: var(--text-primary);
  }
  .group-controls input.toggle::before {
    content: '';
    border-radius: 50%;
    width: 1.6rem;
    height: 1.6rem;
    background: currentColor;
  }
  .group-controls input.toggle[type=checkbox]:checked {
    background: var(--accent);
    border-color: transparent;
    color: var(--text-inverse);
  }
  .group-controls input.toggle:checked::before { transform: translateX(1.6rem); }
  .group-controls input.toggle:disabled { cursor: default; opacity: 0.5; }
  @media (prefers-reduced-motion: no-preference) {
    .group-controls input.toggle::before { transition: transform 140ms ease; }
  }
  @media (forced-colors: active) {
    .group-controls input.toggle[type=checkbox] { appearance: auto; }
    .group-controls input.toggle::before { content: none; }
  }

  .group-controls .select, .group-controls .language-form input[type=text] {
    min-width: 0;
    max-width: 100%;
    height: 3.7rem;
    border-radius: 0.9rem;
    border: 1px solid var(--border-strong);
    padding: 0 1.1rem;
    font: inherit;
    font-size: 1.4rem;
    color: var(--text-primary);
    background: var(--bg-input);
  }
  .group-controls .select { cursor: pointer; max-width: min(100%, 25rem); }
  .group-controls .row > .select { max-width: min(52%, 25rem); flex-shrink: 0; }
  .group-controls .select:disabled { opacity: 0.6; cursor: default; }
  .link, .text-action { color: var(--accent); text-decoration: none; }
  button.text-action { font: inherit; font-size: 1.4rem; cursor: pointer; padding: 0; border: none; background: none; }
  .link:hover, .text-action:hover { text-decoration: underline; }
  .inline-fields, .choices { display: flex; align-items: center; gap: 0.8rem; flex-wrap: wrap; min-width: 0; }
  .action-pill, .choice {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0.85rem 1.5rem;
    gap: 0.7rem;
    border-radius: 2.4rem;
    text-decoration: none;
    border: none;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-weight: 500;
    font-size: 1.4rem;
    line-height: 1.4;
    min-height: 3.6rem;
    max-width: 100%;
    cursor: pointer;
    text-align: center;
  }
  .action-pill:hover, .choice:enabled:hover { background: var(--bg-chip-hover); }
  .choice:disabled, .text-action:disabled { cursor: default; opacity: 0.5; }
  .choice.active, .choice.active:hover { background: var(--bg-inverse); color: var(--text-inverse); }
  .settings-action { color: inherit; text-decoration: none; font-weight: 500; }
  button.settings-action { width: 100%; padding-inline: 0; border: none; background: none; font-size: inherit; text-align: start; cursor: pointer; }
  .settings-action svg { color: var(--text-secondary); flex: none; }
  .settings-action:hover { color: var(--accent); }
  .row .choices { justify-content: flex-end; }
  .choices.segmented { gap: 0.3rem; flex-wrap: nowrap; border-radius: 1rem; background: var(--bg-chip); padding: 0.3rem; }
  .segmented .choice { min-height: 3.1rem; border-radius: 0.8rem; font-size: 1.35rem; padding: 0.55rem 1.35rem; background: transparent; }
  .segmented .choice.active { background: var(--bg-inverse); }
  .settings-disclosure > summary, .hidden-topics summary {
    cursor: pointer;
    list-style: none;
    min-height: 4.6rem;
  }
  .settings-disclosure > summary::-webkit-details-marker { display: none; }
  .settings-disclosure > summary { gap: 0.8rem; }
  .settings-disclosure > summary > span:first-of-type { margin-right: auto; }
  .settings-disclosure > summary svg { flex: none; color: var(--text-secondary); }
  .settings-disclosure[open] > summary svg { transform: rotate(180deg); }
  .settings-disclosure > summary .detail-value { color: var(--text-secondary); text-align: right; font-size: 1.35rem; }
  .settings-disclosure[open] > summary .detail-value { display: none; }
  .settings-disclosure > summary:hover { color: var(--accent); }
  .disclosure-content { padding: 0.6rem 0 1.2rem; }
  .hidden-topics summary { padding-block: 1rem; list-style: revert; }
  .hidden-topics .row { padding-left: 1.6rem; }
  .group-controls .sub-row { padding-inline-start: 1.8rem; }
  .group-controls .row:has(> .choice), .group-controls .row:has(> .action-pill) { flex-wrap: wrap; gap: 0.8rem; }
  .group-controls .row + .inline-fields { margin: 0.6rem 0 1.4rem; }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  html[data-page-backdrop=true] & {
    background: ${PAGE_BACKDROP_CHROME_BG};
    border-radius: 1.6rem;
    backdrop-filter: blur(12px);
  }
  @media(max-width: 1020px) {
    grid-template-columns: 21.5rem minmax(0, 1fr);
    gap: 3.2rem;
    padding-inline: 2.4rem;
  }
  @media(max-width: 840px) {
    display: block;
    max-width: 68rem;
    padding: 1.8rem 1.8rem calc(5rem + var(--phone-bar-height, 0px));
    .settings-sidebar { position: static; overflow: visible; max-height: none; }
    .settings-tools { grid-template-columns: minmax(0, 1fr); gap: 1.4rem; }
    .settings-tools:has(.settings-back) { grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 0.8rem; }
    .settings-back { width: 4.2rem; height: 4.2rem; margin-left: -0.8rem; }
    .settings-panel { margin-top: 2rem; }
    .settings-tools h1, .headline { font-size: 2.35rem; }
    .nav-group { margin-top: 2.4rem; }
    .nav-group h2 { margin: 0 0 0.4rem; }
    .settings-nav a { min-height: 6.2rem; margin-inline: -0.8rem; padding: 1rem 0.8rem; font-size: 1.6rem; font-weight: 500; }
    .settings-nav a svg:last-child { color: var(--text-secondary); }
    .settings-nav a { scroll-margin-block: var(--header-bottom) calc(1rem + var(--phone-bar-height, 0px)); }
    .settings-search input, .group-controls .language-form input[type=text], .group-controls .select { font-size: 1.6rem; }
    .settings-panel :is(button, input, select, summary, a, [tabindex]) { scroll-margin-top: calc(var(--header-bottom) + 1rem); }
  }
  @media(max-width: 500px) {
    .group-controls .row { gap: 1rem; min-height: 5rem; }
    .group-controls .row:has(> .select) { flex-wrap: wrap; gap: 0.6rem 1rem; padding-block: 0.8rem; }
    .group-controls .row > .select { max-width: 100%; height: 4.2rem; }

    .group-controls .row:has(> .choices.segmented) { gap: 0.6rem; }
    .settings-results a { padding-inline: 0.7rem; }
    .segmented .choice { padding-inline: 1.1rem; min-height: 3.4rem; }
    .settings-disclosure > summary .detail-value { max-width: 50%; }
    .settings-action { min-height: 5rem; }
  }
`
