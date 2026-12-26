light(); clean()
def kinds(n): return js(f'__touches.slice({n}).map(o => o.kind + "(" + o.type + ") " + (o.at % 100000)).join(" | ")')
def try_(what, gap, x):
    b, off = video()['box'], offset()[0]; until(lambda: controls() == 0, 9)
    a = video(); n = js('__touches.length'); at = time.time(); hand(line(b[0] + b[2] * x + off[0], b[1] + b[3] * .45 + off[1], 'taps', f' {gap} 2'), quiet=True); c = video(); say('TWO TAPS', what, gap, x, a['t'], '->', c['t'], 'in', round(time.time() - at, 1), 'WAS', 'paused' if a['paused'] else 'playing', 'IS', 'paused' if c['paused'] else 'playing', kinds(n)); time.sleep(1.5)
@step('a video')
def _():
    enter(HOME + '/watch?v=aqz-KE-bpKQ'); app(); plays(120); tap('Tap for sound'); b = video()['box']; touch(b[2] / 2, b[1] + b[3] * .6); time.sleep(1); see('plays')
def again():
    if video().get('paused'): ask('([...document.querySelectorAll("video")].sort((a, b) => b.clientWidth - a.clientWidth)[0].play(), 1)', gesture=False); time.sleep(1)
@step('as it is')
def _():
    ask('([...document.querySelectorAll("video")].sort((a, b) => b.clientWidth - a.clientWidth)[0].currentTime = 120, 1)'); time.sleep(4)
    for gap, x in ((.2, .85), (.2, .15), (.25, .85), (.15, .15), (.2, .85)): try_('AS IT IS', gap, x); again()
@step('with the repair')
def _():
    ask('''(() => { let last = 0; addEventListener('touchstart', () => { last = Date.now() }, { capture: true, passive: true }); addEventListener('pointerdown', event => { last = event.pointerType === 'mouse' ? 0 : Date.now() }, true); addEventListener('click', event => { if (event.pointerType === 'mouse' && Date.now() - last < 700) Object.defineProperty(event, 'pointerType', { value: 'touch' }) }, true); return 1 })()''')
    for gap, x in ((.2, .85), (.2, .15), (.25, .85), (.15, .15), (.2, .85), (.2, .85)): try_('REPAIRED', gap, x); again()
