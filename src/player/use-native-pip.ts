import type { CompositePipController } from './pip-composite'

import { useCallback, useEffect, useRef, useState } from 'preact/hooks'

import {
  canCompositePip,
  createCompositePipController,
  exitCompositePip,
  isVideoInCompositePip,
} from './pip-composite'
import { exitDirectVideoPip, hasWebKitPip, hasWebKitPresentationMode, isDirectVideoInPip, isVideoInPip, subscribeVideoPip, toggleVideoPip } from './pip'
import { getPlayerSession, registerNativePipController } from './session'

/**
 * Wires browser-native Video Picture-in-Picture for a `<video>` element.
 * Uses WebKit presentation mode synchronously on Safari/iOS, and a canvas-composited
 * mirror elsewhere so WebVTT captions render inside the browser's native PiP window
 * and survive transitions across videos and Shorts.
 */
export const useNativePip = ({
  video,
  enabled,
  isShort = false,
  adopt = true,
  registerGlobal = false,
  onUserPress,
  isolateSettings = false,
}: {
  video: HTMLVideoElement | null
  enabled: boolean
  isShort?: boolean
  adopt?: boolean
  registerGlobal?: boolean
  onUserPress?: (plays: boolean) => void
  isolateSettings?: boolean
}) => {
  const controllerRef = useRef<CompositePipController | null>(null)
  const onUserPressRef = useRef(onUserPress)
  onUserPressRef.current = onUserPress
  const videoRef = useRef(video)
  videoRef.current = video
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const adoptRef = useRef(adopt)
  adoptRef.current = adopt
  const [inCompositePip, setInCompositePip] = useState(false)
  const [inPip, setInPip] = useState(false)

  useEffect(() => {
    if (!video) {
      setInCompositePip(false)
      setInPip(false)
      return
    }
    const sync = () => {
      const doc = video.ownerDocument
      setInCompositePip(isVideoInCompositePip(video))
      setInPip(isVideoInPip(video, doc))
    }
    sync()
    return subscribeVideoPip(video, sync)
  }, [video])

  useEffect(() => {
    if (!video) return
    if (!enabled) {
      if (isVideoInCompositePip(video)) exitCompositePip()
      if (isDirectVideoInPip(video, video.ownerDocument)) exitDirectVideoPip(video.ownerDocument, video)
      return
    }
    if (hasWebKitPresentationMode(video) || !canCompositePip(video.ownerDocument)) return
    const controller = createCompositePipController({
      video,
      isShort,
      adopt,
      shouldHandOver: () => !(videoRef.current === video && (!enabledRef.current || !adoptRef.current)),
      isolateSettings,
      onUserPress: (plays) => onUserPressRef.current?.(plays),
    })
    controllerRef.current = controller
    return () => {
      controller.destroy()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [video, enabled, isShort, adopt, isolateSettings])

  const request = useCallback((): Promise<boolean> => {
    if (!video || !enabled) return Promise.resolve(false)
    const controller = controllerRef.current
    if (controller) return controller.enter()
    if (hasWebKitPip(video) || !isDirectVideoInPip(video, video.ownerDocument)) {
      return toggleVideoPip(video, video.ownerDocument).then(() => isVideoInPip(video, video.ownerDocument))
    }
    return Promise.resolve(true)
  }, [video, enabled])

  const exit = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.exit()
      return
    }
    if (video && isVideoInCompositePip(video)) exitCompositePip()
    if (video) exitDirectVideoPip(video.ownerDocument, video)
  }, [video])

  const toggle = useCallback(() => {
    if (!video || !enabled) return
    const controller = controllerRef.current
    if (controller) {
      void controller.toggle()
      return
    }
    void toggleVideoPip(video, video.ownerDocument)
  }, [video, enabled])

  useEffect(() => {
    if (!registerGlobal || !video) return
    return registerNativePipController({
      request,
      exit,
      isActive: () => isVideoInPip(video, video.ownerDocument),
      hasPicture: () => Boolean(
        enabled
        && !video.disablePictureInPicture
        && (video.videoHeight > 0 || getPlayerSession().playingHeight),
      ),
    })
  }, [registerGlobal, video, enabled, request, exit])

  return { inCompositePip, inPip, toggle, exit, request }
}
