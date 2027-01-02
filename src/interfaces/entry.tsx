import type { ComponentChildren } from 'preact'
import type { InterfacePin } from './packages'
import type { PlayerOptionSource } from './player-options'

import { createContext } from 'preact'
import { Suspense } from 'preact/compat'
import { useCallback, useContext, useErrorBoundary, useState } from 'preact/hooks'

import { lazyRoute } from '../components/lazy-route'
import { showToast } from '../components/ui/toast'

export const interfacesEnabled = import.meta.env.DEV || import.meta.env.VITE_FTUBE_UI === '1'

type Trial = {
  pin: InterfacePin
  opener: HTMLElement | null
  address: string
}

type PlaybackControls = PlayerOptionSource & { videoId: string, video: HTMLVideoElement, live: boolean, toggle: () => void, pip: () => void }
type Player = { current: PlaybackControls | null, ready?: () => void, changed?: () => void }

type Interfaces = {
  pin?: InterfacePin
  select: (pin?: InterfacePin) => void
  preview: (opener: HTMLElement | null) => void
  close: () => void
  active: boolean
  previewing: boolean
  player: Player
}

const Context = createContext<Interfaces | undefined>(undefined)
export const useInterfaces = interfacesEnabled ? () => useContext(Context) : () => undefined

// Keep both entry points behind the build flag so the release bundler can drop the entire experiment.
export const InterfaceSetting = interfacesEnabled ? lazyRoute(() => import('./setting')) : undefined
const Stage = interfacesEnabled ? lazyRoute(() => import('./stage')) : undefined

const Attempt = (props: Parameters<NonNullable<typeof Stage>>[0]) => {
  const [error] = useErrorBoundary(() => props.close(true))
  return error || !Stage ? null : <Suspense fallback={null}><Stage {...props} /></Suspense>
}

/** The choice lives in this document only. A new tab, reload or embed always starts with the built-in UI. */
export const InterfaceProvider = ({ children }: { children: ComponentChildren }) => {
  const [pin, select] = useState<InterfacePin>()
  const [trial, setTrial] = useState<Trial>()
  const [active, setActive] = useState(false)
  const [player] = useState<Player>(() => ({ current: null }))
  const close = useCallback((failed = false) => {
    setActive(false)
    setTrial(undefined)
    if (failed) showToast('Interface unavailable. Try again.')
  }, [])
  const preview = (opener: HTMLElement | null) => {
    if (pin && !trial) setTrial({ pin, opener, address: location.href })
  }
  return (
    <Context.Provider value={{ pin, select, preview, close, active, player, previewing: !!trial }}>
      {children}
      {trial && <Attempt {...trial} activate={setActive} close={close} />}
    </Context.Provider>
  )
}
