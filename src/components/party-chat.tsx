import type { TargetedEvent, TargetedSubmitEvent } from 'preact'
import type { PartyStore } from '../party'
import type { PartyChatSettingsStore } from '../party/over-screen'
import type { OverScreenSettings } from './over-screen-messages'

import { css } from '@emotion/react'
import { MessageCircle, Send, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { CHAT_MAX_CHARS } from '@banou/watch-together/chat'

import { party } from '../party'
import {
  PARTY_PANEL_DENSITIES,
  partyChatSettings,
  partySenderLabel,
  usePartyChatSettings,
} from '../party/over-screen'
import { useParty, usePartyChat, usePartyPresence } from '../party/use-party'
import { EmojiButton } from './emoji-button'
import { insertAtCursor } from './insert-at-cursor'
import { overScreenFormStyles, OverScreenSettingsForm } from './over-screen-settings-form'
import { PartyAvatar } from './party-avatar'
import { useBackCloses } from './ui/back-closes'
import { tokenizeCustomEmojis } from './youtube-emojis'

const style = css`
  /* how far its button stands over the foot of the window */
  --foot: 2rem;
  position: fixed;
  left: calc(2rem + env(safe-area-inset-left, 0px));
  bottom: var(--foot);
  z-index: var(--z-popup);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1rem;
  /* beside and below what one sees of it, its box lies over the player's buttons */
  pointer-events: none;

  > * { pointer-events: auto; }

  .toggle {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 4.8rem;
    height: 4.8rem;
    border: 1px solid var(--border-strong);
    border-radius: 50%;
    background: var(--bg-menu);
    color: var(--text-primary);
    cursor: pointer;
    box-shadow: var(--shadow-menu);
    transition: background 0.15s ease;
  }

  .toggle:hover {
    background: var(--bg-chip-hover);
  }

  .bar-label { display: none; }

  .unread {
    position: absolute;
    top: -0.3rem;
    right: -0.3rem;
    min-width: 1.8rem;
    height: 1.8rem;
    padding: 0 0.5rem;
    border-radius: 0.9rem;
    background: var(--membership);
    color: #ffffff;
    font-size: 1.1rem;
    font-weight: 700;
    line-height: 1.8rem;
    text-align: center;
  }

  /* anywhere else on a phone it would cover the bar, or a video's title */
  html:has([data-phone-bar]) & {
    bottom: calc(var(--phone-bar-height) + 1rem);

    .toggle {
      position: fixed;
      right: 0;
      bottom: 0;
      flex-direction: column;
      gap: 0.2rem;
      width: calc(min(5.6rem, 100vw / 6) + env(safe-area-inset-right, 0px));
      height: var(--phone-bar-height);
      padding: 0 env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) 0;
      border: 0;
      border-radius: 0;
      background: none;
      box-shadow: none;
      color: var(--text-secondary);
      font-size: min(1.1rem, 4.6vw);
      font-weight: 500;
      line-height: 1.4rem;
    }

    .toggle:hover, .toggle[aria-expanded='true'] { color: var(--text-primary); }
    .toggle:focus-visible { outline: 2px solid var(--accent-focus); outline-offset: -2px; }
    .toggle svg { height: 2.8rem; }
    .bar-label { display: block; }
    .unread { top: 0.2rem; right: 0.4rem; }
  }

  .panel {
    position: relative;
    display: flex;
    flex-direction: column;
    width: min(32rem, calc(100vw - 4rem));
    height: min(38rem, calc(100dvh - var(--header-bottom) - var(--above, 0px) - var(--foot) - 6.8rem));
    border: 1px solid var(--border);
    border-radius: 1.2rem;
    background: var(--bg-menu);
    color: var(--text-primary);
    box-shadow: var(--shadow-menu);
    overflow: hidden;
  }

  /* from where the video ends down to the bar, with the video as high as routes/watch.tsx makes it in one column */
  html:has([data-phone-bar]):has([data-watch-player-stage]) & .panel {
    height: max(18rem, calc(100dvh - var(--header-bottom) - 56.25vw - var(--phone-bar-height) - 1rem));
  }

  /* over the suggestions beside a video: the small player is never there */
  html:has([data-watch-player-stage='beside']) & {
    right: 2rem;
    left: auto;
    align-items: flex-end;
  }

  /* over the picture where nothing stands beside it, and not on the player's bar, 7.2rem high, which a video of at least 240px has at its foot */
  html:not([data-phone-keyboard]):has([data-watch-player-stage='wide']):not(:has([data-phone-bar])) & {
    --over-bar: calc(min(100dvh - var(--header-bottom) - 240px, max(var(--below-player, 113px), 100dvh - var(--header-bottom) - (100vw - var(--theater-chat-width, 0px)) * 0.5625)) + 7.6rem);
    --foot: var(--over-bar);

    /* under it, where an upright window has the room */
    @media (orientation: portrait) {
      --foot: 2rem;
      --above: 56.25vw;
    }
  }

  html:has([data-watch-player-stage='full']):not(:has([data-phone-bar])) & {
    --foot: 7.6rem;
  }

  /* over a keyboard on the screen, which has emojis of its own, only the last lines and the message, in the room that the video leaves */
  html[data-phone-keyboard] &:focus-within {
    /* on a phone on its side hardly more than the message has room, and it stays on the page */
    inset: auto 0 min(var(--phone-keyboard-height), calc(100dvh - 4.4rem));

    .toggle, .head, form > div { display: none; }
    form { padding-block: 0.3rem; }

    .panel {
      width: 100vw;
      height: clamp(8.8rem, calc(100dvh - var(--header-bottom) - var(--phone-keyboard-height)), 38rem);
      padding: 0 env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px);
      border-radius: 0;
    }
  }

  html[data-phone-keyboard]:has([data-watch-player-stage], [data-short-id]) &:focus-within .panel {
    height: max(8.8rem, calc(100dvh - var(--header-bottom) - 56.25vw - var(--phone-keyboard-height)));
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    min-height: 4.3rem;
    padding: 0.8rem 1rem 0.8rem 1.2rem;
    border-bottom: 1px solid var(--border-subtle);
    font-size: 1.4rem;
    font-weight: 600;
  }

  .head-title {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .head-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
    flex-shrink: 0;
  }

  .head .close-btn,
  .head .settings-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 2.8rem;
    height: 2.8rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .head .close-btn:hover,
  .head .settings-btn:hover,
  .head .settings-btn.active {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .head .settings-btn.active {
    background: var(--accent-tint);
  }

  .head .over-screen-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem 0.8rem;
    border: 1px solid var(--border);
    border-radius: 1.4rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.15rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .head .over-screen-btn.active {
    background: var(--accent-tint);
    border-color: var(--accent);
  }

  .head .over-screen-btn:hover {
    background: var(--bg-hover);
  }

  .head .over-screen-btn.active:hover {
    background: var(--accent-tint);
  }

  .lines {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 1rem 1.4rem;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    font-size: 1.3rem;
    line-height: 1.4;
  }

  .panel[data-panel-density='compact'] .lines {
    padding: 0.65rem 1rem;
    gap: 0.35rem;
    line-height: 1.3;
  }

  .line {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    overflow-wrap: anywhere;

    .inline-emoji {
      width: 1.8rem;
      height: 1.8rem;
      vertical-align: -0.35rem;
      object-fit: contain;
    }
  }

  .panel[data-panel-density='compact'] .line {
    display: block;
  }

  .line .who {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.85em;
    color: var(--text-secondary);
  }

  .panel[data-panel-density='compact'] .line .who {
    gap: 0.35rem;
    margin-right: 0.5rem;
    font-weight: 600;
  }

  .line.self .who {
    color: var(--membership);
  }

  .empty {
    color: var(--text-secondary);
  }

  form {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.8rem;
    border-top: 1px solid var(--border-subtle);
  }

  form input {
    flex: 1;
    min-width: 0;
    height: 3.6rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border);
    border-radius: 1.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-size: 1.3rem;
    outline: none;
  }

  form input:focus {
    border-color: var(--accent-focus);
  }

  form button[type='submit'] {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 3.6rem;
    height: 3.6rem;
    border: none;
    border-radius: 50%;
    background: var(--bg-chip);
    color: var(--text-primary);
    cursor: pointer;
  }

  form button[type='submit']:hover {
    background: var(--bg-chip-hover);
  }

  .settings-drawer {
    position: absolute;
    inset: 4.3rem 0 0;
    z-index: 3;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-subtle);
    outline: none;
  }

  .settings-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 1rem 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
  }

  ${overScreenFormStyles}

  .settings-section {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }

  .settings-heading {
    font-size: 1.15rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-secondary);
  }

  .settings-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.8rem;
    font-size: 1.25rem;
  }

  .seg-group {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .seg-btn {
    padding: 0.3rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: 1.4rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.15rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .seg-btn:hover {
    background: var(--bg-chip-hover);
  }

  .seg-btn.active {
    background: var(--accent-tint);
    border-color: var(--accent);
  }

  .range-wrap {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    margin-left: auto;
  }

  .range-wrap input[type='range'] {
    width: 10.5rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .range-wrap span {
    min-width: 3.8rem;
    text-align: right;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
    font-size: 1.2rem;
  }

  .settings-footer {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 0.8rem 1.2rem;
    border-top: 1px solid var(--border-subtle);
    background: var(--bg-menu);
  }

  .settings-action {
    height: 3.1rem;
    padding: 0 1.1rem;
    border: 1px solid var(--border);
    border-radius: 1.6rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }

  .settings-action:hover {
    background: var(--bg-chip-hover);
  }

  .settings-action.primary {
    background: var(--accent-tint);
    border-color: var(--accent);
    font-weight: 600;
  }

  .settings-action.primary[aria-pressed='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: #ffffff;
  }

  @media (max-width: 360px) {
    .head {
      padding: 0.8rem 0.8rem 0.8rem 1rem;
      gap: 0.4rem;
    }

    .head-actions {
      gap: 0.35rem;
    }

    .head .over-screen-btn {
      padding: 0.3rem 0.65rem;
      font-size: 1.1rem;
    }

    .head .close-btn,
    .head .settings-btn {
      width: 2.5rem;
      height: 2.5rem;
    }
  }
`

const senderLabel = (line: { from: string, name?: string, self: boolean }, store: PartyStore) =>
  partySenderLabel({
    from: line.from,
    self: line.self,
    resolvedName: store.nameOf(line.from),
    name: line.name,
  })

/** Floating Watch Together chat drawer, clear of the miniplayer in the bottom right corner and of a video's buttons, and in a phone's bar. */
export const PartyChat = ({
  store = party,
  settingsStore = partyChatSettings,
}: {
  store?: PartyStore
  settingsStore?: PartyChatSettingsStore
} = {}) => {
  const state = useParty(store)
  usePartyPresence(store)
  const settings = usePartyChatSettings(settingsStore)
  const [open, setOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [previewActive, setPreviewActive] = useState(() => settingsStore.getPreviewActive())
  const [statusAnnouncement, setStatusAnnouncement] = useState('')
  const [draft, setDraft] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const settingsPanelRef = useRef<HTMLDivElement>(null)

  const active = state.status === 'active'
  const invite = active ? state.invite : undefined
  const lines = usePartyChat(store)
  const [unread, setUnread] = useState(() => lines.filter(line => !line.self).length)
  useLayoutEffect(() => {
    if (open) return setUnread(0)
    return store.chat.subscribe(() => {
      // told for each new line, and with none left once the party ends
      const line = store.chat.lines().at(-1)
      setUnread(count => line ? count + Number(!line.self) : 0)
    })
  }, [open, store])
  // the number of lines stops growing once the oldest ones go
  const last = lines.at(-1)?.seq

  useEffect(() => settingsStore.subscribePreviewActive(setPreviewActive), [settingsStore])

  useEffect(() => {
    setOpen(false)
    setSettingsOpen(false)
    settingsStore.setPreviewActive(false)
    setDraft('')
  }, [invite, settingsStore])

  useEffect(() => {
    if (!active) {
      setSettingsOpen(false)
      settingsStore.setPreviewActive(false)
    }
  }, [active, settingsStore])

  useEffect(() => {
    if (!open || !settingsOpen) settingsStore.setPreviewActive(false)
  }, [open, settingsOpen, settingsStore])

  useBackCloses(open, () => setOpen(false))
  useBackCloses(open && settingsOpen, () => setSettingsOpen(false))

  // Bubble-phase listener ensures PreviewSelect's capture-phase Escape closes only its listbox first.
  useEffect(() => {
    if (!open || !settingsOpen) return
    settingsPanelRef.current?.focus()
    if (typeof document === 'undefined') return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setSettingsOpen(false)
      settingsBtnRef.current?.focus()
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [open, settingsOpen])

  useEffect(() => {
    const list = listRef.current
    if (!open || !list) return
    // at each change of its height too, as a phone's keyboard brings
    const observer = new ResizeObserver(() => { list.scrollTop = list.scrollHeight })
    observer.observe(list)
    return () => observer.disconnect()
  }, [open, last])

  if (!active) return null

  const pickEmoji = (emoji: string) => {
    const input = inputRef.current
    const start = input?.selectionStart ?? draft.length
    const end = input?.selectionEnd ?? draft.length
    const next = insertAtCursor(draft, start, end, emoji)
    const value = next.value.slice(0, CHAT_MAX_CHARS)
    const cursor = Math.min(next.cursor, value.length)
    setDraft(value)
    requestAnimationFrame(() => {
      const current = inputRef.current
      if (!current) return
      current.focus({ preventScroll: true })
      current.setSelectionRange(cursor, cursor)
    })
  }

  // iOS scrolls the page to a field that it focuses by itself, and the video out of sight. And a finger on Send would close
  // the keyboard, and Send would no longer be under it as it lifts.
  const press = (event: TargetedEvent<HTMLFormElement, MouseEvent>) => {
    const input = inputRef.current
    const onInput = event.target === input
    if (onInput === (document.activeElement === input)) return
    if (onInput && !matchMedia('(pointer: coarse)').matches) return
    event.preventDefault()
    input?.focus({ preventScroll: true })
  }

  const submit = (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    // kept when the room did not take it
    if (store.chat.send(draft)) setDraft('')
  }

  const avatarSize = settings.panelDensity === 'compact' ? 14 : 18

  return (
    <div css={style} data-party-chat-root='true'>
      {open
        ? (
          <section
            className='panel'
            aria-label='Party chat'
            data-panel-density={settings.panelDensity}
          >
            <div className='head'>
              <span className='head-title'>Party chat</span>
              <div className='head-actions'>
                <button
                  type='button'
                  className={settings.overScreen.enabled ? 'over-screen-btn active' : 'over-screen-btn'}
                  aria-label='Over-screen messages'
                  aria-pressed={settings.overScreen.enabled}
                  title='Show new Party chat messages over FTube'
                  onClick={() => settingsStore.update({ overScreen: { enabled: !settings.overScreen.enabled } })}
                >
                  <Sparkles size={13} strokeWidth={1.9} aria-hidden='true' />
                  <span>Over-screen</span>
                </button>
                <button
                  ref={settingsBtnRef}
                  type='button'
                  className={settingsOpen ? 'settings-btn active' : 'settings-btn'}
                  aria-label='Chat settings'
                  aria-expanded={settingsOpen}
                  title='Chat settings'
                  onClick={() => setSettingsOpen((prev) => !prev)}
                >
                  <SlidersHorizontal size={15} strokeWidth={1.85} aria-hidden='true' />
                </button>
                <button
                  type='button'
                  className='close-btn'
                  aria-label='Close chat'
                  onClick={() => {
                    setSettingsOpen(false)
                    setOpen(false)
                  }}
                >
                  <X size={18} strokeWidth={1.75} />
                </button>
              </div>
            </div>
            <div
              className='lines'
              ref={listRef}
              style={{ fontSize: `${settings.panelFontSizePx}px` }}
            >
              {lines.length === 0
                ? <span className='empty'>No messages yet.</span>
                : lines.map((line) => (
                  <div key={line.seq} className={line.self ? 'line self' : 'line'}>
                    <span className='who'>
                      <PartyAvatar person={store.personOf(line.from)} size={avatarSize} />
                      <span>{senderLabel(line, store)}</span>
                    </span>
                    <span className='text' dir='auto'>
                      {tokenizeCustomEmojis(line.text).map((segment, index) =>
                        segment.emojiUrl
                          ? (
                            <img
                              key={index}
                              className='inline-emoji'
                              loading='lazy'
                              src={segment.emojiUrl}
                              alt={segment.emojiLabel ?? segment.text}
                              title={segment.emojiLabel ?? segment.text}
                              referrerPolicy='no-referrer'
                            />
                          )
                          : segment.text)}
                    </span>
                  </div>
                ))}
            </div>
            <form onSubmit={submit} onMouseDown={press}>
              <input
                ref={inputRef}
                value={draft}
                maxLength={CHAT_MAX_CHARS}
                placeholder='Message'
                aria-label='Party message'
                onInput={(event: TargetedEvent<HTMLInputElement>) => setDraft(event.currentTarget.value)}
              />
              <EmojiButton onPick={pickEmoji} includeYoutubeEmojis />
              <button type='submit' aria-label='Send message'>
                <Send size={16} strokeWidth={1.75} />
              </button>
            </form>
            {settingsOpen
              ? (
                <div
                  ref={settingsPanelRef}
                  className='settings-drawer'
                  role='dialog'
                  aria-modal='true'
                  aria-label='Chat settings'
                  tabIndex={-1}
                >
                  <div className='settings-body'>
                    <div className='settings-section'>
                      <div className='settings-heading'>Over-screen messages</div>
                      <OverScreenSettingsForm
                        settings={settings.overScreen}
                        onUpdate={(patch: Partial<OverScreenSettings>) => settingsStore.update({ overScreen: patch })}
                        showFooter={false}
                        showLiveChatFilters={false}
                      />
                    </div>
                    <div className='settings-section'>
                      <div className='settings-heading'>Chat panel</div>
                      <div className='settings-row'>
                        <span>Spacing</span>
                        <div className='seg-group' role='group' aria-label='Chat panel spacing'>
                          {PARTY_PANEL_DENSITIES.map((opt) => (
                            <button
                              key={opt.value}
                              type='button'
                              className={settings.panelDensity === opt.value ? 'seg-btn active' : 'seg-btn'}
                              aria-pressed={settings.panelDensity === opt.value}
                              onClick={() => settingsStore.update({ panelDensity: opt.value })}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className='settings-row'>
                        <span>Panel text size</span>
                        <span className='range-wrap'>
                          <input
                            type='range'
                            aria-label='Chat panel text size'
                            min={11}
                            max={20}
                            step={1}
                            value={settings.panelFontSizePx}
                            onInput={(event: TargetedEvent<HTMLInputElement>) =>
                              settingsStore.update({ panelFontSizePx: Number(event.currentTarget.value) })}
                          />
                          <span>{`${settings.panelFontSizePx}px`}</span>
                        </span>
                      </label>
                    </div>
                  </div>
                  <div className='settings-footer'>
                    <button
                      type='button'
                      className='settings-action'
                      onClick={() => {
                        settingsStore.reset()
                        setStatusAnnouncement('Over-screen settings reset to defaults.')
                      }}
                    >
                      Reset to defaults
                    </button>
                    <button
                      type='button'
                      className='settings-action primary'
                      aria-pressed={previewActive}
                      onClick={() => {
                        const next = settingsStore.setPreviewActive(!previewActive)
                        setStatusAnnouncement(
                          next
                            ? 'Showing sample messages. Your saved over-screen setting stays unchanged.'
                            : 'Preview stopped.',
                        )
                      }}
                    >
                      {previewActive ? 'Stop preview' : 'Preview messages'}
                    </button>
                  </div>
                  <p className='sr-only' role='status' aria-live='polite'>{statusAnnouncement}</p>
                </div>
              )
              : undefined}
          </section>
        )
        : undefined}
      <button
        type='button'
        className='toggle'
        aria-label='Party chat'
        aria-expanded={open}
        onClick={() => setOpen((value) => {
          const next = !value
          if (!next) setSettingsOpen(false)
          return next
        })}
      >
        <MessageCircle size={22} strokeWidth={1.75} />
        <span className='bar-label'>Chat</span>
        {!open && unread > 0 ? <span className='unread'>{unread > 99 ? '99+' : unread}</span> : undefined}
      </button>
    </div>
  )
}

export default PartyChat
