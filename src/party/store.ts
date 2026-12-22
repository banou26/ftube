// Party lifecycle and room state store. Pure over an injected lazy Rooms loader for unit testing.

import type * as rooms from '@fkn/lib/rooms'

import type { Person, Presence, PresenceWire } from '../social'
import type { ClockSample } from '@banou/watch-together/clock'
import type { PartyMessage, PlaybackState } from './protocol'

import { bestSample, clockSample, MAX_USABLE_RTT_MS } from '@banou/watch-together/clock'
import { advance } from '@banou/watch-together/playback'
import { videoIdOfPath } from './path'
import { decodePartyMessage, displayName, encodePartyMessage, isHostOnly } from './protocol'

export type RoomsApi = Pick<typeof rooms, 'create' | 'join'>
/**
 * Loads the slice of `@banou/social` the party store uses, injectable for tests: who Social proves in a room, from the
 * room itself, its frames carried in the party's own messages by `wire`.
 */
export type SocialPresenceApi = () => Promise<{ presence: (room: rooms.Room, wire: PresenceWire) => Presence }>
export type PartyRole = 'host' | 'guest'
export type PartyEndReason = 'left' | 'host-left' | 'removed' | 'blocked' | 'closed'

export type PartyState =
  | { status: 'idle' }
  | { status: 'joining', invite: string }
  | { status: 'active', role: PartyRole, invite: string, roomId: string, self: string, owner: string, members: number }
  | { status: 'ended', reason: PartyEndReason }
  | { status: 'failed', code: rooms.RoomsErrorCode | 'unknown' }

export type PartyMessageMeta = {
  from: string
  self: boolean
  replayed: boolean
}

export type PartyChatLine = {
  id: number
  from: string
  self: boolean
  name?: string
  text: string
  at: number
}

/** Who is in the party, with the name known; who Social proves they are is read at each draw (`personOf`). */
export type PartyRosterMember = {
  id: string
  name?: string
  host: boolean
  self: boolean
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type PartyStore = {
  getState: () => PartyState
  subscribe: (listener: (state: PartyState) => void) => () => void
  onMessage: (listener: (message: PartyMessage, meta: PartyMessageMeta) => void) => () => void
  /** Subscribes to Social room presence changes (names, pictures, friend marks). */
  onPresence: (listener: () => void) => () => void
  create: () => Promise<void>
  join: (invite: string) => Promise<void>
  resume: () => Promise<void>
  leave: () => Promise<void>
  dismiss: () => void
  send: (message: PartyMessage) => void
  setLocation: (path: string) => void
  setPlayback: (playback: PlaybackState | undefined) => void
  hostPath: () => string | undefined
  /** Video ID of the current shared watch session, persisting when navigated away to host or dock in miniplayer. */
  sharedVideoId: () => string | undefined
  hostPlayback: () => { path: string, state: PlaybackState } | undefined
  hostClock: () => ClockSample | undefined
  following: () => boolean
  setFollowing: (on: boolean) => void
  replay: () => void
  chat: () => readonly PartyChatLine[]
  name: () => string | undefined
  setName: (name: string | undefined) => void
  /**
   * What a member is called: what Social calls them once it proves who they are (a friend's nickname, else their
   * display name, else their Social name), else the name they gave the party, else undefined.
   */
  nameOf: (id: string) => string | undefined
  /**
   * Who Social proves a member is, or undefined until it does. Its `picture` is a `blob:` address a later change may
   * revoke: read it at each draw and never keep it.
   */
  personOf: (id: string) => Person | undefined
  roster: () => Promise<PartyRosterMember[]>
  kick: (id: string) => Promise<void>
  ban: (id: string) => Promise<void>
}

export const PARTY_SESSION_KEY = 'yt-client:party-invite'
export const PARTY_NAME_KEY = 'yt-client:party-name'
export const CHAT_KEEP = 200
export const STATE_HEARTBEAT_MS = 10_000
export const NAME_HEARTBEAT_MS = 30_000
export const CLOCK_SAMPLES = 5
export const CLOCK_SPACING_MS = 400
export const CLOCK_INTERVAL_MS = 60_000

const SOCIAL_WIRE: PresenceWire = {
  wrap: (frame) => encodePartyMessage({ t: 'social', p: frame }),
  unwrap: (text) => {
    const message = decodePartyMessage(text)
    return message?.t === 'social' ? message.p : null
  },
}

const defaultStorage = (): StorageLike | undefined => {
  try {
    return globalThis.sessionStorage
  } catch {
    return undefined
  }
}

const isRoomsError = (error: unknown): error is rooms.RoomsError =>
  error instanceof Error && typeof (error as { code?: unknown }).code === 'string'

export const createPartyStore = (
  loadRooms: () => Promise<RoomsApi>,
  storage: StorageLike | undefined = defaultStorage(),
  social?: SocialPresenceApi,
): PartyStore => {
  let state: PartyState = { status: 'idle' }
  let room: rooms.Room | undefined
  let unlisten: (() => void) | undefined
  let presence: Presence | undefined
  let openGeneration = 0
  let hostLocation = '/'
  let sharedVideo: string | undefined
  let hostPlayback: PlaybackState | undefined
  let hostPlaybackAt: number | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let introductions: ReturnType<typeof setInterval> | undefined
  let clockTimer: ReturnType<typeof setInterval> | undefined
  const stateListeners = new Set<(state: PartyState) => void>()
  const messageListeners = new Set<(message: PartyMessage, meta: PartyMessageMeta) => void>()
  const presenceListeners = new Set<() => void>()
  const heard = new Map<PartyMessage['t'], PartyMessage>()
  let heardPlayback: { path: string, state: PlaybackState } | undefined
  const names = new Map<string, string>()
  const lines: PartyChatLine[] = []
  let nextLineId = 1
  let following = true
  let clock: ClockSample | undefined
  let collecting: ClockSample[] | undefined
  const pings = new Map<number, number>()
  let nonce = 1
  let ownName: string | undefined = (() => {
    try {
      return displayName(storage?.getItem(PARTY_NAME_KEY) ?? undefined)
    } catch {
      return undefined
    }
  })()

  const emitState = (next: PartyState) => {
    state = next
    for (const listener of Array.from(stateListeners)) listener(state)
  }

  const bumpState = () => {
    if (state.status === 'active') emitState({ ...state })
  }

  const notifyPresence = () => {
    for (const listener of Array.from(presenceListeners)) listener()
  }

  const personOf = (id: string): Person | undefined => presence?.of(id).person ?? undefined
  const resolvedNameOf = (id: string): string | undefined => personOf(id)?.displayName || names.get(id)

  const remember = (invite: string) => {
    try {
      storage?.setItem(PARTY_SESSION_KEY, invite)
    } catch {}
  }

  const forget = () => {
    try {
      storage?.removeItem(PARTY_SESSION_KEY)
    } catch {}
  }

  const remembered = (): string | undefined => {
    try {
      return storage?.getItem(PARTY_SESSION_KEY) ?? undefined
    } catch {
      return undefined
    }
  }

  const tell = (message: PartyMessage, meta: PartyMessageMeta) => {
    for (const listener of Array.from(messageListeners)) listener(message, meta)
  }

  const send = (message: PartyMessage) => {
    if (!room || state.status !== 'active') return
    if (isHostOnly(message) && state.role !== 'host') return
    void room.send(encodePartyMessage(message)).catch(() => {})
  }

  const whereWeAre = (): Extract<PartyMessage, { t: 'state' }> => ({
    t: 'state',
    path: hostLocation,
    ...(hostPlayback ? { s: advance(hostPlayback, hostPlaybackAt ?? Date.now(), Date.now()) } : {}),
  })

  const refreshMembers = async (joined: rooms.Room) => {
    const members = await joined.members().catch(() => undefined)
    if (room !== joined || state.status !== 'active' || !members) return
    emitState({ ...state, members: members.length })
  }

  const measureClock = () => {
    if (!room || state.status !== 'active' || state.role !== 'guest') return
    const joined = room
    const round: ClockSample[] = []
    collecting = round
    for (let index = 0; index < CLOCK_SAMPLES; index++) {
      setTimeout(() => {
        if (collecting !== round || room !== joined) return
        const at = Date.now()
        const n = nonce++
        pings.set(n, at)
        setTimeout(() => pings.delete(n), MAX_USABLE_RTT_MS)
        send({ t: 'ping', n, at })
      }, index * CLOCK_SPACING_MS)
    }
    setTimeout(() => {
      if (collecting !== round || room !== joined) return
      collecting = undefined
      const best = bestSample(round)
      if (best) clock = best
    }, CLOCK_SAMPLES * CLOCK_SPACING_MS + MAX_USABLE_RTT_MS)
  }

  const detach = () => {
    clearInterval(heartbeat)
    clearInterval(introductions)
    clearInterval(clockTimer)
    heartbeat = undefined
    introductions = undefined
    clockTimer = undefined
    collecting = undefined
    clock = undefined
    pings.clear()
    heard.clear()
    heardPlayback = undefined
    sharedVideo = undefined
    names.clear()
    lines.length = 0
    following = true
    const off = unlisten
    unlisten = undefined
    room = undefined
    off?.()
    const ending = presence
    presence = undefined
    if (ending) {
      ending.end()
      notifyPresence()
    }
  }

  const end = async (reason: PartyEndReason) => {
    const leaving = room
    detach()
    forget()
    emitState({ status: 'ended', reason })
    await leaving?.leave().catch(() => {})
  }

  const attach = async (joined: rooms.Room, generation: number) => {
    if (generation !== openGeneration) {
      await joined.leave().catch(() => {})
      return
    }
    room = joined
    const role: PartyRole = joined.owner === joined.self.id ? 'host' : 'guest'
    sharedVideo = role === 'host' ? videoIdOfPath(hostLocation) : undefined
    remember(joined.invite)
    emitState({
      status: 'active',
      role,
      invite: joined.invite,
      roomId: joined.id,
      self: joined.self.id,
      owner: joined.owner,
      members: 1,
    })

    const off = await joined.on((event) => {
      if (room !== joined || state.status !== 'active') return
      if (event.type === 'joined') {
        void refreshMembers(joined)
        if (role === 'host') send(whereWeAre())
        if (ownName) send({ t: 'name', name: ownName })
        return
      }
      if (event.type === 'left') {
        if (role === 'guest' && event.id === joined.owner) {
          void end('host-left')
          return
        }
        names.delete(event.id)
        void refreshMembers(joined)
        return
      }
      if (event.type !== 'message') return
      const { from, text } = event.message
      const message = decodePartyMessage(text)
      if (!message) return
      if (isHostOnly(message) && from !== joined.owner) return

      const self = from === joined.self.id
      // Social's presence hears its own frames from the room itself
      if (message.t === 'social') return
      if (message.t === 'name') {
        names.set(from, message.name)
        bumpState()
        return
      }
      if (message.t === 'ping') {
        if (role === 'host' && !self) send({ t: 'pong', n: message.n, at: message.at, host: Date.now() })
        return
      }
      if (message.t === 'pong') {
        const sent = pings.get(message.n)
        if (sent === undefined) return
        pings.delete(message.n)
        const sample = clockSample(sent, message.host, Date.now())
        if (sample.rtt >= 0 && sample.rtt < MAX_USABLE_RTT_MS) {
          collecting?.push(sample)
          if (!clock || sample.rtt < clock.rtt) clock = sample
        }
        return
      }
      if (message.t === 'chat') {
        lines.push({
          id: nextLineId++,
          from,
          self,
          name: self ? ownName : names.get(from),
          text: message.text,
          at: Date.now(),
        })
        if (lines.length > CHAT_KEEP) lines.splice(0, lines.length - CHAT_KEEP)
        bumpState()
      }
      if (message.t === 'nav') {
        heard.set('nav', message)
        heard.delete('playback')
        if (heardPlayback?.path !== message.path) heardPlayback = undefined
        syncSharedVideo(message.path)
      } else if (message.t === 'state') {
        heard.set('state', message)
        heardPlayback = message.s ? { path: message.path, state: message.s } : undefined
        syncSharedVideo(message.path)
      } else if (message.t === 'playback') {
        heard.set('playback', message)
        const currentPath = hostPath()
        if (currentPath) heardPlayback = { path: currentPath, state: message.s }
      }
      tell(message, { from, self, replayed: event.replayed })
    })

    if (generation !== openGeneration || room !== joined) {
      off()
      await joined.leave().catch(() => {})
      return
    }
    unlisten = off
    void refreshMembers(joined)

    void joined.closed.then((closed) => {
      if (room !== joined) return
      detach()
      forget()
      const reason: PartyEndReason = closed.reason === 'removed' || closed.reason === 'blocked' || closed.reason === 'left'
        ? closed.reason
        : 'closed'
      emitState({ status: 'ended', reason })
    })

    if (ownName) {
      names.set(joined.self.id, ownName)
      send({ t: 'name', name: ownName })
    }
    introductions = setInterval(() => {
      if (ownName) send({ t: 'name', name: ownName })
    }, NAME_HEARTBEAT_MS)

    if (role === 'host') {
      send(whereWeAre())
      heartbeat = setInterval(() => send(whereWeAre()), STATE_HEARTBEAT_MS)
    } else {
      measureClock()
      clockTimer = setInterval(measureClock, CLOCK_INTERVAL_MS)
    }

    if (social) {
      void social().then((api) => {
        if (room !== joined) return
        presence = api.presence(joined, SOCIAL_WIRE)
        presence.on(notifyPresence)
        notifyPresence()
      }, () => {})
    }
  }

  const open = async (invite: string | undefined, start: (api: RoomsApi) => Promise<rooms.Room>, resuming = false) => {
    const generation = ++openGeneration
    if (room) {
      const previous = room
      detach()
      forget()
      await previous.leave().catch(() => {})
    }
    if (generation !== openGeneration) return
    emitState({ status: 'joining', invite: invite ?? '' })
    try {
      const api = await loadRooms()
      if (generation !== openGeneration) return
      const joined = await start(api)
      await attach(joined, generation)
    } catch (error) {
      if (generation !== openGeneration) return
      forget()
      if (resuming) {
        emitState({ status: 'idle' })
        return
      }
      emitState({ status: 'failed', code: isRoomsError(error) ? error.code : 'unknown' })
    }
  }

  const hostPath = (): string | undefined => {
    if (state.status === 'active' && state.role === 'host') return hostLocation
    const nav = heard.get('nav')
    if (nav?.t === 'nav') return nav.path
    const snapshot = heard.get('state')
    return snapshot?.t === 'state' ? snapshot.path : undefined
  }

  const syncSharedVideo = (path: string) => {
    const nextVideo = videoIdOfPath(path)
    const pathname = path.split(/[?#]/, 1)[0] ?? ''
    if (nextVideo) {
      if (nextVideo !== sharedVideo) {
        sharedVideo = nextVideo
        bumpState()
      }
      return
    }
    if ((pathname === '/shorts' || pathname.startsWith('/shorts/')) && sharedVideo !== undefined) {
      sharedVideo = undefined
      bumpState()
    }
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      stateListeners.add(listener)
      return () => {
        stateListeners.delete(listener)
      }
    },
    onMessage: (listener) => {
      messageListeners.add(listener)
      return () => {
        messageListeners.delete(listener)
      }
    },
    onPresence: (listener) => {
      presenceListeners.add(listener)
      return () => {
        presenceListeners.delete(listener)
      }
    },
    create: () => open(undefined, (api) => api.create()),
    join: (invite) => open(invite, (api) => api.join(invite)),
    resume: async () => {
      const invite = remembered()
      if (!invite || room || state.status === 'joining') return
      await open(invite, (api) => api.join(invite), true)
    },
    leave: async () => {
      openGeneration += 1
      if (room) await end('left')
      else if (state.status === 'joining') {
        forget()
        emitState({ status: 'idle' })
      }
    },
    dismiss: () => {
      if (state.status === 'ended' || state.status === 'failed') emitState({ status: 'idle' })
    },
    send,
    setLocation: (path) => {
      hostLocation = path
      if (state.status === 'active' && state.role === 'host') {
        syncSharedVideo(path)
      }
    },
    setPlayback: (playback) => {
      hostPlayback = playback
      hostPlaybackAt = playback ? Date.now() : undefined
    },
    hostPath,
    sharedVideoId: () => (state.status === 'active' ? sharedVideo : undefined),
    hostPlayback: () => heardPlayback,
    hostClock: () => clock,
    following: () => following,
    setFollowing: (on) => {
      if (following === on) return
      following = on
      bumpState()
    },
    replay: () => {
      if (!room) return
      if (!following) {
        following = true
        bumpState()
      }
      for (const kind of ['state', 'nav', 'playback'] as const) {
        const message = heard.get(kind)
        if (message) tell(message, { from: room.owner, self: false, replayed: true })
      }
    },
    chat: () => lines.map((line) => ({
      ...line,
      name: line.self ? (resolvedNameOf(line.from) ?? ownName ?? line.name) : (resolvedNameOf(line.from) ?? line.name),
    })),
    name: () => ownName,
    setName: (raw) => {
      ownName = displayName(raw)
      try {
        if (ownName) storage?.setItem(PARTY_NAME_KEY, ownName)
        else storage?.removeItem(PARTY_NAME_KEY)
      } catch {}
      if (room && state.status === 'active') {
        if (ownName) {
          names.set(room.self.id, ownName)
          send({ t: 'name', name: ownName })
        } else {
          names.delete(room.self.id)
        }
        bumpState()
      }
    },
    nameOf: (id) => resolvedNameOf(id),
    personOf,
    roster: async () => {
      if (!room) return []
      const current = room
      const members = await current.members().catch(() => [])
      return members.map((member) => ({
        id: member.id,
        name: resolvedNameOf(member.id),
        host: member.id === current.owner,
        self: member.id === current.self.id,
      }))
    },
    kick: async (id) => {
      if (room && state.status === 'active' && state.role === 'host') await room.remove(id)
    },
    ban: async (id) => {
      if (room && state.status === 'active' && state.role === 'host') await room.block(id)
    },
  }
}
