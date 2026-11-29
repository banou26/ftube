import type { TargetedEvent, TargetedSubmitEvent } from 'preact'
import type { PartyStore } from '../party'

import { css } from '@emotion/react'
import { MessageCircle, Send, Sparkles, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { party } from '../party'
import {
  partySenderLabel,
  setPartyChatOpen,
  setPartyOverScreenEnabled,
  usePartyOverScreenEnabled,
} from '../party/over-screen'
import { chatText, MAX_CHAT_LENGTH } from '../party/protocol'
import { useParty, usePartyMessages, usePartyPresence } from '../party/use-party'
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
    gap: 0.8rem;
    padding: 0.9rem 1.2rem 0.9rem 1.4rem;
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
    gap: 0.6rem;
    margin-left: auto;
    flex-shrink: 0;
  }

  .head .close-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0.3rem;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .head .close-btn:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .head .over-screen-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem 0.85rem;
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

  .line {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    overflow-wrap: anywhere;
  }

  .line .who {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 1.1rem;
    color: var(--text-secondary);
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
export const PartyChat = ({ store = party }: { store?: PartyStore } = {}) => {
  const state = useParty(store)
  usePartyPresence(store)
  const overScreenEnabled = usePartyOverScreenEnabled()
  const [open, setOpen] = useState(false)
  const [unread, setUnread] = useState(0)
  const [draft, setDraft] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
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
    setUnread(0)
    setDraft('')
  }, [invite])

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

  return (
    <div css={style}>
      {open
        ? (
          <section className='panel' aria-label='Party chat'>
            <div className='head'>
              <span className='head-title'>Party chat</span>
              <div className='head-actions'>
                <button
                  type='button'
                  className={overScreenEnabled ? 'over-screen-btn active' : 'over-screen-btn'}
                  aria-label='Over-screen messages'
                  aria-pressed={overScreenEnabled}
                  title='Show new Party chat messages over the shared video when this panel is closed'
                  onClick={() => setPartyOverScreenEnabled(!overScreenEnabled)}
                >
                  <Sparkles size={13} strokeWidth={1.9} aria-hidden='true' />
                  <span>Over-screen</span>
                </button>
                <button type='button' className='close-btn' aria-label='Close chat' onClick={() => {
                  setPartyChatOpen(false)
                  setOpen(false)
                }}>
                  <X size={18} strokeWidth={1.75} />
                </button>
              </div>
            </div>
            <div className='lines' ref={listRef}>
              {lines.length === 0
                ? <span className='empty'>No messages yet.</span>
                : lines.map((line) => (
                  <div key={line.id} className={line.self ? 'line self' : 'line'}>
                    <span className='who'>
                      <PartyAvatar participant={store.identityOf(line.from)} size={18} />
                      <span>{senderLabel(line, state.owner, store)}</span>
                    </span>
                    <span>{line.text}</span>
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
