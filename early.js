(() => {
  if (globalThis.__early) return; globalThis.__early = 1
  // a small picture for a slow machine: H.264 up to 144p, no glow around it, no blur
  const no = text => { text = String(text); if (/av01|vp0?9/i.test(text)) return true; const level = /avc1\.[0-9a-f]{4}([0-9a-f]{2})/i.exec(text); return !!level && parseInt(level[1], 16) > 13 }
  for (const kind of [globalThis.MediaSource, globalThis.ManagedMediaSource]) if (kind) { const ask = kind.isTypeSupported.bind(kind); kind.isTypeSupported = text => no(text) ? false : ask(text) }
  const can = HTMLMediaElement.prototype.canPlayType; HTMLMediaElement.prototype.canPlayType = function (text) { return no(text) ? '' : can.call(this, text) }
  if (navigator.mediaCapabilities) { const ask = navigator.mediaCapabilities.decodingInfo.bind(navigator.mediaCapabilities); navigator.mediaCapabilities.decodingInfo = async about => no(about?.video?.contentType) ? { supported: false, smooth: false, powerEfficient: false, configuration: about } : ask(about) }
  const draw = CanvasRenderingContext2D.prototype.drawImage; CanvasRenderingContext2D.prototype.drawImage = function (source, ...rest) { if (source instanceof HTMLVideoElement) return; return draw.call(this, source, ...rest) }
  if (self === top) {
    const put = () => { const one = document.createElement('style'); one.textContent = '*, *::before, *::after { backdrop-filter: none !important; -webkit-backdrop-filter: none !important }'; document.documentElement.append(one) }
    document.documentElement ? put() : addEventListener('DOMContentLoaded', put)
    globalThis.__touches = []
    const note = kind => event => { const one = event.target; globalThis.__touches.push({ kind, type: event.pointerType, x: Math.round(event.clientX), y: Math.round(event.clientY), on: `${one.tagName}.${String(one.className?.baseVal ?? one.className).slice(0, 40)}`, at: Date.now() }) }
    for (const kind of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'contextmenu', 'dblclick']) addEventListener(kind, note(kind), true)
    addEventListener('keydown', event => globalThis.__touches.push({ kind: 'key ' + event.key }), true)
  }
})()
