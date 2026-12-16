/** Mouse dragging and wheel support for an overflowing topic row. Touch and trackpad panning stay native. */
export const bindTopicScroll = (row: HTMLElement) => {
  let drag: { id: number, x: number, left: number } | undefined
  let moved = false
  const down = (event: PointerEvent) => {
    if (!event.isPrimary || event.button !== 0) return
    moved = false
    if (event.pointerType !== 'mouse' || row.scrollWidth <= row.clientWidth) return
    drag = { id: event.pointerId, x: event.clientX, left: row.scrollLeft }
  }
  const finish = () => {
    drag = undefined
    delete row.dataset.dragging
  }
  const move = (event: PointerEvent) => {
    if (drag?.id !== event.pointerId) return
    if (!(event.buttons & 1)) return finish()
    const distance = drag.x - event.clientX
    if (!moved) {
      if (Math.abs(distance) < 5) return
      row.setPointerCapture(event.pointerId)
      row.dataset.dragging = 'true'
      moved = true
    }
    row.scrollLeft = drag.left + distance
  }
  const up = (event: PointerEvent) => {
    if (event.pointerId === drag?.id) finish()
  }
  const click = (event: MouseEvent) => {
    // Some engines still dispatch the release click to the original chip.
    if (!moved || event.detail === 0) return
    event.preventDefault()
    event.stopPropagation()
    moved = false
  }
  const wheel = (event: WheelEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.deltaX || !event.deltaY) return
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? row.clientWidth : 1
    const before = row.scrollLeft
    row.scrollLeft += event.deltaY * unit
    if (row.scrollLeft !== before) event.preventDefault()
  }

  const controller = new AbortController()
  const { signal } = controller
  row.addEventListener('pointerdown', down, { signal })
  row.addEventListener('pointermove', move, { signal })
  row.addEventListener('lostpointercapture', up, { signal })
  row.addEventListener('pointerup', up, { signal })
  row.addEventListener('pointercancel', up, { signal })
  row.addEventListener('click', click, { signal, capture: true })
  row.addEventListener('wheel', wheel, { signal, passive: false })
  return () => {
    controller.abort()
    finish()
  }
}
