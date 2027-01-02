// Compiled from an isolated project with only the packed SDK and its peer installed.
import type { InterfaceClient, InterfaceSurface, InterfaceView } from '@banou/ftube-ui'
import { registerInterface, UI_PROTOCOL } from '@banou/ftube-ui'
import { UI_PROTOCOL as protocol } from '@banou/ftube-ui/protocol'

const version: 'ftube-ui@1' = protocol
const surface: InterfaceSurface = {
  describe: () => ({ protocol: UI_PROTOCOL, access: ['playback'] }),
  display: async ({ revision }) => revision,
  event() {},
  ping: () => true,
}

registerInterface(['playback', 'browse', 'watch', 'home', 'playerOptions'], ({ host, signal }) => {
  const client: InterfaceClient = host
  return {
    display(view: InterfaceView, retired) {
      if (view.mode === 'player') {
        const seek: Promise<'ok' | 'denied' | 'unavailable'> = client.command({ player: view.player.ref, action: 'seek', seconds: 0 })
        // @ts-expect-error a remote call is asynchronous
        const result: string = client.command({ player: view.player.ref, action: 'pause' })
      }
      return { height: 180, video: null }
    },
    playback({ ref: player, options }) {
      if (!options) return
      void client.command({ player, action: 'rate', rate: options.maxRate })
      const [track] = options.captions.tracks
      void client.command({ player, action: 'caption', track: track?.ref ?? null })
      if (options.quality) void client.command({ player, action: 'quality', height: options.quality.selected })
      // @ts-expect-error caption source addresses stay in the host
      track?.url
      // @ts-expect-error this grant cannot change future videos
      void client.command({ player, action: 'rate', rate: 2, save: true })
    },
    browseReady(view, retired) {
      if (view.home) void host.read({ kind: 'home.v1' }).then(answer => {
        if (retired.aborted || signal.aborted || answer.kind !== 'videos') return
        for (const video of answer.items) {
          void host.open({ video: video.ref, seconds: 0 })
          // @ts-expect-error the package does not receive watch progress
          video.progressPercent
        }
      })
      // @ts-expect-error no raw GraphQL or generic account reads
      void host.read({ kind: 'account.v1' })
      // @ts-expect-error opening a URL needs an issued reference
      void host.openLink({ revision: view.revision, url: 'https://example.org/', disposition: 'new-tab' })
    },
  }
})
