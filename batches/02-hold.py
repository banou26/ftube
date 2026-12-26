light(); clean()
SEL = 'getSelection().toString().slice(0, 40)'
def menu(): text = hand('dump', quiet=True); return [re.search(r"'([^']*)'", one).group(1) for one in text.split('\n') if re.search(r"9 '(Open|Open in Background|Copy Link|Copy|Save to Photos|Share…)'", one)]
def hold(what, n=0):
    at = ask(f'(() => {{ const all = [...document.querySelectorAll(\'main a[href^="/watch"]\')].filter(o => {{ const r = o.getBoundingClientRect(); return r.width > 150 && r.height > 80 && r.top > 100 && r.bottom < innerHeight }}); const r = all[{n}]?.getBoundingClientRect(); if (!r) return null; const o = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2), c = getComputedStyle(o); return {{ x: r.x + r.width / 2, y: r.y + r.height / 2, on: o.outerHTML.slice(0, 160), callout: c.webkitTouchCallout, select: c.webkitUserSelect, drag: c.webkitUserDrag, link: o.closest("a")?.getAttribute("href") }} }})()')
    say(what, at)
    if not at or not at.get('x'): return
    touch(at['x'], at['y'], 'press', ' 1.2'); time.sleep(1.3); say('HELD', what, menu() or 'NO MENU', 'selected:', js(SEL)); shot(what); hand('xy 0.97 0.97', quiet=True); time.sleep(1.2); ask('(getSelection().removeAllRanges(), 1)')
@step('as it is')
def _(): enter(HOME + '/results?search_query=piano'); until(lambda: js('document.querySelectorAll("a[href^=\\"/watch\\"]").length > 3'), 60); time.sleep(4); hold('as it is')
@step('again')
def _(): hold('again')
@step('selectable')
def _(): ask('(() => { const s = document.createElement("style"); s.id = "try"; s.textContent = "main a img { user-select: auto !important; -webkit-user-select: auto !important }"; document.head.append(s); return 1 })()'); hold('selectable')
@step('draggable')
def _(): ask('(document.getElementById("try").textContent = "main a img { -webkit-user-drag: auto !important }", document.querySelectorAll("main a img").forEach(o => o.draggable = true), 1)'); hold('draggable')
@step('no cover')
def _(): ask('(document.getElementById("try").textContent = "main a img[aria-hidden=true] { pointer-events: none !important }", 1)'); hold('no cover')
@step('the first page, without the cover')
def _(): enter(HOME + '/'); until(lambda: js('document.querySelectorAll("a[href^=\\"/watch\\"]").length > 3'), 60); time.sleep(4); hold('front as it is'); ask('(() => { const s = document.createElement("style"); s.textContent = "main a img[aria-hidden=true] { pointer-events: none !important }"; document.head.append(s); return 1 })()'); hold('front no cover')
