import type { MagniPlugin } from '@banou/magni'
import type { AppConnectOptions, InstallOptions } from '@fkn/lib/packages'

const state = {
  installed: false,
  cancelled: 0,
  installs: [] as { uri: string, noConfirm?: boolean, fullscreen: boolean }[],
  connections: [] as { uri: string, protocol?: string }[],
  clips: [] as { length: number, audible: boolean, provider: string, source?: string }[],
}
export type SongPackages = typeof state
Object.assign(window, { songPackages: state })

export const install = async (uri: string, { noConfirm, signal }: InstallOptions) => {
  state.installs.push({ uri, noConfirm, fullscreen: Boolean(document.fullscreenElement) })
  // Hold the first installation until the viewer closes the panel.
  if (state.installs.length === 1) {
    await new Promise<void>((_, reject) => {
      signal!.addEventListener('abort', () => {
        state.cancelled++
        reject(signal!.reason)
      }, { once: true })
    })
  }
  state.installed = true
  return { uri }
}

export const connect = async (uri: string, { signal, protocol }: AppConnectOptions) => {
  state.connections.push({ uri, protocol })
  if (!state.installed) throw Object.assign(new Error('Not installed'), { code: 'not-installed' })
  const identify: MagniPlugin['identify'] = async (samples, provider, source) => {
    state.clips.push({ length: samples.length, audible: samples.some(value => Math.abs(value) > 0.001), provider, source })
    return { status: 'match', track: { provider, artist: 'Fixture', title: 'Tone ' + state.clips.length } }
  }
  return {
    remote: { identify },
    closed: new Promise<void>(resolve => signal!.addEventListener('abort', () => resolve(), { once: true })),
  }
}
