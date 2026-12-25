import { EXTENSION_URL, useExtensionExposed } from '../components/extension-notice'
import { promptExtensionInstall } from '../engine/platform'
import { readSignedIn } from '../engine/signed-in'

/**
 * The way to FKN's extension on a computer without it, which plays a video that YouTube refuses where FKN's server is.
 * There is none for Safari, and an account gains nothing: FKN's page asks for it from that server with the extension too.
 */
export const GetExtension = ({ className, onInstalled }: { className: string, onInstalled?: () => void }) => {
  if (useExtensionExposed() !== false || readSignedIn() || navigator.vendor.startsWith('Apple') || matchMedia('(pointer: coarse)').matches) return null
  const install = () => {
    void promptExtensionInstall('Play this video in FTube').then(
      (installed) => { if (installed) onInstalled?.() },
      () => window.open(EXTENSION_URL, '_blank', 'noreferrer'),
    )
  }
  return <button type='button' className={className} onClick={install}>Get the extension</button>
}
