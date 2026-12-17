type DragState = {
  id: number
  x: number
  y: number
  left: number
}

const DRAG_THRESHOLD_PX = 6
const VERTICAL_CANCEL_PX = 10
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"]'

/** Bind mouse click-and-drag horizontal scrolling on an overflowing Rail track. */
export const bindRailDrag = (track: HTMLElement): () => void => {
  let drag: DragState | undefined
  let moved = false
  let suppressClick = false
  let clearSuppressTimer: ReturnType<typeof setTimeout> | undefined

  const clearTimer = () => {
    if (clearSuppressTimer !== undefined) {
      clearTimeout(clearSuppressTimer)
      clearSuppressTimer = undefined
    }
  }

  const finish = (didMove: boolean) => {
    if (!drag) return
    const pointerId = drag.id
    drag = undefined
    moved = false
    delete track.dataset.dragging
    if (track.hasPointerCapture?.(pointerId)) {
      try {
        track.releasePointerCapture(pointerId)
      } catch {
        // Ignore if capture was already released by the browser.
      }
    }
    if (didMove) {
      suppressClick = true
      clearTimer()
      clearSuppressTimer = setTimeout(() => {
        suppressClick = false
        clearSuppressTimer = undefined
      }, 0)
    }
  }

  const onPointerDown = (event: PointerEvent) => {
    clearTimer()
    suppressClick = false
    if (!event.isPrimary || event.button !== 0 || event.pointerType !== 'mouse') return
    if (track.scrollWidth <= track.clientWidth + 1) return
    if (event.target instanceof Element && event.target.closest(EDITABLE_SELECTOR)) return
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: track.scrollLeft }
    moved = false
  }

  const onPointerMove = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return
    if (!(event.buttons & 1)) {
      finish(moved)
      return
    }
    const dx = drag.x - event.clientX
    const dy = drag.y - event.clientY
    if (!moved) {
      if (Math.abs(dy) >= VERTICAL_CANCEL_PX && Math.abs(dy) > Math.abs(dx)) {
        finish(false)
        return
      }
      if (Math.abs(dx) < DRAG_THRESHOLD_PX) return
      track.setPointerCapture?.(event.pointerId)
      track.dataset.dragging = 'true'
      moved = true
      window.getSelection()?.removeAllRanges()
    }
    track.scrollLeft = drag.left + dx
  }

  const onPointerEnd = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return
    finish(moved)
  }

  const onClickCapture = (event: MouseEvent) => {
    if (!suppressClick || event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
    clearTimer()
    suppressClick = false
  }

  const onDragStart = (event: DragEvent) => {
    if (drag !== undefined || moved || track.dataset.dragging === 'true') {
      event.preventDefault()
    }
  }

  track.addEventListener('pointerdown', onPointerDown)
  track.addEventListener('pointermove', onPointerMove)
  track.addEventListener('pointerup', onPointerEnd)
  track.addEventListener('pointercancel', onPointerEnd)
  track.addEventListener('lostpointercapture', onPointerEnd)
  track.addEventListener('click', onClickCapture, true)
  track.addEventListener('dragstart', onDragStart)

  return () => {
    clearTimer()
    drag = undefined
    moved = false
    suppressClick = false
    delete track.dataset.dragging
    track.removeEventListener('pointerdown', onPointerDown)
    track.removeEventListener('pointermove', onPointerMove)
    track.removeEventListener('pointerup', onPointerEnd)
    track.removeEventListener('pointercancel', onPointerEnd)
    track.removeEventListener('lostpointercapture', onPointerEnd)
    track.removeEventListener('click', onClickCapture, true)
    track.removeEventListener('dragstart', onDragStart)
  }
}
