import type { TargetedEvent, TargetedSubmitEvent } from 'preact'
import type { PartyStore } from '../party'
import type { PartyChatSettingsStore } from '../party/over-screen'

import { css } from '@emotion/react'
import { MessageCircle, Send, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { party } from '../party'
import {
  PARTY_OVERLAY_ALIGNS,
  PARTY_OVERLAY_MOTIONS,
  PARTY_OVERLAY_POSITIONS,
  PARTY_PANEL_DENSITIES,
  partyChatSettings,
  partySenderLabel,
  setPartyChatOpen,
  usePartyChatSettings,
} from '../party/over-screen'
import { chatText, MAX_CHAT_LENGTH } from '../party/protocol'
import { useParty, usePartyMessages, usePartyPresence } from '../party/use-party'
import { useReducedMotion } from '../player/ambient-glow'
import { EmojiButton, insertAtCursor } from './emoji-picker'
import { PartyAvatar } from './party-avatar'

const style = css`
  position: fixed;
  left: 2rem;
  bottom: 2rem;
  z-index: var(--z-popup);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1rem;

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

  .panel {
    position: relative;
    display: flex;
    flex-direction: column;
    width: min(32rem, calc(100vw - 4rem));
    height: min(38rem, calc(100vh - 12rem));
    border: 1px solid var(--border);
    border-radius: 1.2rem;
    background: var(--bg-menu);
    color: var(--text-primary);
    box-shadow: var(--shadow-menu);
    overflow: hidden;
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

  .settings-note {
    margin: 0;
    font-size: 1.15rem;
    line-height: 1.35;
    color: var(--text-secondary);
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

const senderLabel = (line: { from: string, name?: string, self: boolean }, owner: string, store: PartyStore) =>
  partySenderLabel({
    from: line.from,
    self: line.self,
    resolvedName: store.nameOf(line.from),
    name: line.name,
    owner,
  })

/** Floating Watch Together chat drawer pinned bottom-left to stay clear of the bottom-right miniplayer. */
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
  const reducedMotion = useReducedMotion()
  const [open, setOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [unread, setUnread] = useState(0)
  const [draft, setDraft] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const settingsPanelRef = useRef<HTMLDivElement>(null)
  const openRef = useRef(open)
  openRef.current = open

  const active = state.status === 'active'
  const invite = active ? state.invite : undefined
  const lines = active ? store.chat() : []

  useLayoutEffect(() => {
    setPartyChatOpen(active && open)
    return () => setPartyChatOpen(false)
  }, [active, open])

  useEffect(() => {
    setOpen(false)
    setSettingsOpen(false)
    setUnread(0)
    setDraft('')
  }, [invite])

  useEffect(() => {
    if (!active) setSettingsOpen(false)
  }, [active])

  useEffect(() => {
    if (!open || !settingsOpen) return
    settingsPanelRef.current?.focus()
    if (typeof window === 'undefined') return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setSettingsOpen(false)
      settingsBtnRef.current?.focus()
    }
    window.addEventListener('keydown', onEscape, true)
    return () => window.removeEventListener('keydown', onEscape, true)
  }, [open, settingsOpen])

  usePartyMessages((message, { self }) => {
    if (message.t === 'chat' && !self && !openRef.current) {
      setUnread((count) => count + 1)
    }
  }, store)

  useEffect(() => {
    if (!open) return
    setUnread(0)
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [open, lines.length])

  if (!active) return null

  const pickEmoji = (emoji: string) => {
    const input = inputRef.current
    const start = input?.selectionStart ?? draft.length
    const end = input?.selectionEnd ?? draft.length
    const next = insertAtCursor(draft, start, end, emoji)
    const value = next.value.slice(0, MAX_CHAT_LENGTH)
    const cursor = Math.min(next.cursor, value.length)
    setDraft(value)
    requestAnimationFrame(() => {
      const current = inputRef.current
      if (!current) return
      current.focus()
      current.setSelectionRange(cursor, cursor)
    })
  }

  const submit = (event: TargetedSubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = chatText(draft)
    if (!text) return
    store.send({ t: 'chat', text })
    setDraft('')
  }

  const avatarSize = settings.panelDensity === 'compact' ? 14 : 18

  return (
    <div css={style} data-party-chat-root='true' data-party-chat-open={open ? 'true' : 'false'}>
      {open
        ? (
          <section
            className='panel'
            aria-label='Party chat'
            data-party-chat-panel='true'
            data-panel-density={settings.panelDensity}
          >
            <div className='head'>
              <span className='head-title'>Party chat</span>
              <div className='head-actions'>
                <button
                  type='button'
                  className={settings.overScreenEnabled ? 'over-screen-btn active' : 'over-screen-btn'}
                  aria-label='Over-screen messages'
                  aria-pressed={settings.overScreenEnabled}
                  title='Show new Party chat messages over FTube'
                  onClick={() => settingsStore.update({ overScreenEnabled: !settings.overScreenEnabled })}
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
                    setPartyChatOpen(false)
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
                  <div key={line.id} className={line.self ? 'line self' : 'line'}>
                    <span className='who'>
                      <PartyAvatar participant={store.identityOf(line.from)} size={avatarSize} />
                      <span>{senderLabel(line, state.owner, store)}</span>
                    </span>
                    <span className='text'>{line.text}</span>
                  </div>
                ))}
            </div>
            <form onSubmit={submit}>
              <input
                ref={inputRef}
                value={draft}
                maxLength={MAX_CHAT_LENGTH}
                placeholder='Message'
                aria-label='Party message'
                onInput={(event: TargetedEvent<HTMLInputElement>) => setDraft(event.currentTarget.value)}
              />
              <EmojiButton onPick={pickEmoji} />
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
                      <div className='settings-heading'>Over-screen overlay</div>
                      <div className='settings-row'>
                        <span>Position</span>
                        <div className='seg-group' role='group' aria-label='Overlay vertical position'>
                          {PARTY_OVERLAY_POSITIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type='button'
                              className={settings.overlayPosition === opt.value ? 'seg-btn active' : 'seg-btn'}
                              aria-pressed={settings.overlayPosition === opt.value}
                              onClick={() => settingsStore.update({ overlayPosition: opt.value })}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className='settings-row'>
                        <span>Alignment</span>
                        <div className='seg-group' role='group' aria-label='Overlay horizontal alignment'>
                          {PARTY_OVERLAY_ALIGNS.map((opt) => (
                            <button
                              key={opt.value}
                              type='button'
                              className={settings.overlayAlign === opt.value ? 'seg-btn active' : 'seg-btn'}
                              aria-pressed={settings.overlayAlign === opt.value}
                              onClick={() => settingsStore.update({ overlayAlign: opt.value })}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className='settings-row'>
                        <span>Text size</span>
                        <span className='range-wrap'>
                          <input
                            type='range'
                            aria-label='Overlay text size'
                            min={12}
                            max={32}
                            step={1}
                            value={settings.overlayFontSizePx}
                            onInput={(event: TargetedEvent<HTMLInputElement>) =>
                              settingsStore.update({ overlayFontSizePx: Number(event.currentTarget.value) })}
                          />
                          <span>{`${settings.overlayFontSizePx}px`}</span>
                        </span>
                      </label>
                      <label className='settings-row'>
                        <span>Background opacity</span>
                        <span className='range-wrap'>
                          <input
                            type='range'
                            aria-label='Overlay background opacity'
                            min={0}
                            max={1}
                            step={0.05}
                            value={settings.overlayBgOpacity}
                            onInput={(event: TargetedEvent<HTMLInputElement>) =>
                              settingsStore.update({ overlayBgOpacity: Number(event.currentTarget.value) })}
                          />
                          <span>{`${Math.round(settings.overlayBgOpacity * 100)}%`}</span>
                        </span>
                      </label>
                      <label className='settings-row'>
                        <span>Display duration</span>
                        <span className='range-wrap'>
                          <input
                            type='range'
                            aria-label='Overlay display duration'
                            min={2}
                            max={12}
                            step={1}
                            value={settings.overlayDurationSec}
                            onInput={(event: TargetedEvent<HTMLInputElement>) =>
                              settingsStore.update({ overlayDurationSec: Number(event.currentTarget.value) })}
                          />
                          <span>{`${settings.overlayDurationSec}s`}</span>
                        </span>
                      </label>
                      <div className='settings-row'>
                        <span>Motion</span>
                        <div className='seg-group' role='group' aria-label='Overlay motion'>
                          {PARTY_OVERLAY_MOTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type='button'
                              className={settings.overlayMotion === opt.value ? 'seg-btn active' : 'seg-btn'}
                              aria-pressed={settings.overlayMotion === opt.value}
                              onClick={() => settingsStore.update({ overlayMotion: opt.value })}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      {reducedMotion
                        ? <p className='settings-note'>System reduced motion is active, so overlay animations are turned off.</p>
                        : undefined}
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
                      className='settings-action primary'
                      aria-label='Preview sample'
                      onClick={() => settingsStore.requestPreview()}
                    >
                      Preview
                    </button>
                    <button
                      type='button'
                      className='settings-action'
                      aria-label='Reset to defaults'
                      onClick={() => settingsStore.reset()}
                    >
                      Reset to defaults
                    </button>
                  </div>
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
          setPartyChatOpen(active && next)
          if (!next) setSettingsOpen(false)
          return next
        })}
      >
        <MessageCircle size={22} strokeWidth={1.75} />
        {!open && unread > 0 ? <span className='unread'>{unread > 99 ? '99+' : unread}</span> : undefined}
      </button>
    </div>
  )
}

export default PartyChat
