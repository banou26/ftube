"""live.py <batch.py>: goes through steps on a simulated tablet. Taps are real ones (hand/Home.swift), the page is only asked (inspect_pages.py)."""
import json, os, re, subprocess, sys, time, traceback
from pathlib import Path
work = Path('/tmp/tab'); here = Path(__file__).resolve().parent; batch = Path(sys.argv[1])
out = work / 'out' / batch.name.split('-')[0]; out.mkdir(parents=True, exist_ok=True)
phone = (work / 'phone').read_text().strip(); began = time.time(); HOME = 'https://ftube.fkn.app'
def redact(text): return re.sub(r'#[\w-]{8,}\S*', '#...', str(text))
def say(*words):
    line = f'{time.time() - began:.1f} ' + ' '.join(redact(json.dumps(one, ensure_ascii=False) if isinstance(one, (dict, list)) else one) for one in words)
    print(line, flush=True); open(out / 'log.txt', 'a').write(line + '\n')
def sh(command, limit=90): done = subprocess.run(['bash', '-c', command], capture_output=True, text=True, timeout=limit); return (done.stdout + done.stderr).strip()
class Slow(Exception): pass
def give(kind, answer, text, limit):
    folder = work / 'hand'; number = sum(one.name.isdigit() for one in (folder / kind).iterdir()) + 1
    draft = folder / kind / f'.{number}'; draft.write_text(text + '\n'); draft.rename(folder / kind / str(number)); told, end = folder / answer / str(number), time.time() + limit
    while time.time() < end:
        if told.exists(): time.sleep(0.03); return told.read_text()
        time.sleep(0.05)
    raise Slow(f'no answer in {limit} s: {text[:80]}')
def hand(*lines, limit=90, quiet=False):
    text = give('cmd', 'said', '\n'.join(lines), limit)
    if not quiet: say('hand', text.replace('\n', ' | ')[:500])
    return text
def ask(code, page='ftube.fkn.app', gesture=False, limit=50, frame=None):
    told = json.loads(give('ask', 'told', json.dumps({'page': page, 'code': code, 'gesture': gesture, 'frame': frame}), limit))
    if isinstance(told, dict) and 'error' in told: raise Slow(json.dumps(told)[:300])
    return told
def js(expression, **given): return ask(f'(() => {{ try {{ return ({expression}) ?? null }} catch (error) {{ return String(error) }} }})()', **given)
def until(check, limit=30, every=0.4):
    start = time.time()
    while time.time() - start < limit:
        try:
            if check(): return round(time.time() - start, 1)
        except Slow: pass
        time.sleep(every)
    return None
count = [0]
def shot(name):
    count[0] += 1; file = out / f'{count[0]:02d}-{re.sub("[^a-z0-9]+", "-", name.lower())}'
    sh(f'xcrun simctl io {phone} screenshot --type=jpeg {file}.big.jpg; sips -Z 1180 {file}.big.jpg --out {file}.jpg; rm {file}.big.jpg'); say('PICTURE', file.name)
def frame():
    numbers = re.findall(r'-?[\d.]+', hand('frame', quiet=True).split('\n')[1]); return float(numbers[2]), float(numbers[3])
size = [0, 0]
def app(name='com.apple.mobilesafari'): hand('app ' + name, quiet=True); size[:] = frame(); return size
def xy(x, y): return hand(f'xy {x / size[0]:.4f} {y / size[1]:.4f}', quiet=True)
def drag(x1, y1, x2, y2, before=0.05, after=0.05): return hand(f'drag {x1 / size[0]:.4f} {y1 / size[1]:.4f} {x2 / size[0]:.4f} {y2 / size[1]:.4f} {before} {after}', quiet=True)
offs = {}
def offset():
    """How the page lies on the screen. The bar at the top is the only one a tablet has, checked with every touch."""
    inner = js('[innerWidth, innerHeight, visualViewport.offsetTop, visualViewport.height]'); key = f'{size}{inner[0]}x{inner[1]}'
    return offs.get(key) or offs.get(str(size)) or [(size[0] - inner[0]) / 2, max(0, size[1] - inner[1])], key
FIND = r'''const words = one => (one.getAttribute('aria-label') || one.innerText || one.getAttribute('placeholder') || one.title || '').trim().replace(/\s+/g, ' ')
const good = one => { const r = one.getBoundingClientRect(); return r.width > 3 && r.height > 3 && one.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) }
const find = (name, css, last, within) => { const roots = within ? [...document.querySelectorAll(within)].filter(good) : [document], root = roots.at(-1); if (!root) return
  const all = [...root.querySelectorAll(css || 'button, a[href], [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=tab], [role=option], input, textarea, select, summary, label, [role=slider]')].filter(good).filter(one => !name || new RegExp(name, 'i').test(words(one)))
  const inSight = all.filter(one => { const r = one.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }); const from = inSight.length ? inSight : all
  return last ? from.at(-1) : from[0] }'''
def place(name, css='', last=False, within='', scroll=True):
    code = lambda move: f'''(() => {{ {FIND}
      const one = find({json.dumps(name)}, {json.dumps(css)}, {json.dumps(last)}, {json.dumps(within)}); if (!one) return null
      {move}
      const r = one.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y)
      return {{ x, y, left: r.x, top: r.y, w: r.width, h: r.height, words: words(one).slice(0, 60), free: !!top && (one === top || one.contains(top) || top.contains(one)), over: top && `${{top.tagName}}.${{String(top.className?.baseVal ?? top.className).slice(0, 50)}}`, high: innerHeight }} }})()'''
    at = ask(code(''))
    if at and at.get('x') is None: return None
    if at and scroll and (at['top'] < 0 or at['top'] + at['h'] > at['high'] or not at['free']): ask(code('one.scrollIntoView({ block: "center", inline: "center" })')); time.sleep(0.6); at = ask(code(''))
    return at
def touch(x, y, how='xy', extra=''):
    """A finger at a place of the page."""
    off, key = offset(); before = js('__touches.length'); X, Y = x + off[0], y + off[1]
    hand(f'{how} {X / size[0]:.4f} {Y / size[1]:.4f}{extra}', quiet=True)
    came = js(f'__touches.slice({before})') or []
    first = came[0] if isinstance(came, list) and came and 'x' in came[0] else None
    if first and abs(first['x'] - x) + abs(first['y'] - y) > 3: offs[key] = [off[0] + x - first['x'], off[1] + y - first['y']]; say('  the page lies at', offs[key]); first['far'] = True
    return came
def tap(name, wait=8, after=0.9, how='xy', extra='', **given):
    at = None; end = time.time() + wait
    while not at and time.time() < end:
        try: at = place(name, **given)
        except Slow as error: say('  slow', error)
        if not at: time.sleep(0.3)
    if not at: say('  NO', name); return None
    came = touch(at['x'], at['y'], how, extra)
    if isinstance(came, list) and came and came[0].get('far'): came = touch(at['x'], at['y'], how, extra)
    say('tap', name, '->', at['words'], '' if at['free'] else f"COVERED BY {at['over']}", ' '.join(f"{one['kind']}@{one.get('on', '')}" for one in came)[:200] if isinstance(came, list) else came); time.sleep(after); return at
def spot(name):
    """A button of the player, also while its bar is hidden. In points of the screen."""
    at = ask(f'''(() => {{ const o = [...document.querySelectorAll('[data-player-root] button, [data-player-root] [role=slider], [data-player-root] input')].filter(o => o.getBoundingClientRect().width > 3).find(o => new RegExp({json.dumps(name)}, 'i').test(o.getAttribute('aria-label') || o.title || o.innerText)); const r = o?.getBoundingClientRect(); return r ? [r.x, r.y, r.width, r.height] : null }})()''')
    if not at or not isinstance(at, list): say('  NO', name); return None
    off = offset()[0]; return [at[0] + off[0], at[1] + off[1], at[2], at[3]]
def line(x, y, how='xy', extra=''): return f'{how} {x / size[0]:.4f} {y / size[1]:.4f}{extra}'
def bar(name, sleep=1.2, more=()):
    """A tap on the picture and at once one on a button of its bar, in one go: the bar goes away again before a slow machine is ready for the next word."""
    at = spot(name)
    if not at: return None
    off, b = offset()[0], video()['box']; stands = video().get('paused')
    if not stands: until(lambda: controls() == 0, 9)
    before = js('__touches.length'); lines = [] if stands and controls() else [line(b[0] + b[2] * .4 + off[0], b[1] + b[3] * .35 + off[1])]
    hand(*lines, line(at[0] + at[2] / 2, at[1] + at[3] / 2), *more, quiet=True); came = js(f'__touches.slice({before})'); say('bar', name, ' '.join(f"{one['kind']}@{one.get('on', '')}" for one in came)[:260] if isinstance(came, list) else came); time.sleep(sleep); return at
STATE = r'''(() => { const seen = one => { const b = one.getBoundingClientRect(); return Math.max(0, Math.min(b.right, innerWidth) - Math.max(b.left, 0)) * Math.max(0, Math.min(b.bottom, innerHeight) - Math.max(b.top, 0)) }
  const v = [...document.querySelectorAll('video')].sort((a, b) => seen(b) - seen(a))[0], b = v?.getBoundingClientRect(), dialogs = [...document.querySelectorAll('[role=dialog], [role=alertdialog], [role=menu], [role=listbox], dialog[open]')].filter(o => o.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) && o.getBoundingClientRect().width > 30)
  return { path: location.pathname + location.search.slice(0, 40), win: innerWidth + 'x' + innerHeight, view: Math.round(visualViewport.height) + '@' + Math.round(visualViewport.offsetTop) + 'x' + visualViewport.scale.toFixed(2), wide: document.documentElement.scrollWidth, y: Math.round(scrollY), full: !!(document.fullscreenElement || document.webkitFullscreenElement), over: dialogs.map(o => (o.getAttribute('aria-label') || o.innerText).trim().replace(/\s+/g, ' ').slice(0, 30)),
    video: v ? { t: +v.currentTime.toFixed(1), paused: v.paused, muted: v.muted, ready: v.readyState, px: v.videoWidth + 'x' + v.videoHeight, box: [b.x, b.y, b.width, b.height].map(Math.round), mode: v.webkitPresentationMode } : null, focus: document.activeElement?.tagName + ':' + (document.activeElement?.getAttribute('aria-label') || document.activeElement?.getAttribute('placeholder') || '') } })()'''
def state(): return ask(STATE)
def see(what): say('SEE', what, state())
def video(): return (state() or {}).get('video') or {}
def plays(limit=45): came = until(lambda: video().get('t', 0) > 0.4 and not video().get('paused'), limit); say('PLAYS after' if came is not None else 'NEVER PLAYS in', came if came is not None else limit, video()); return came
def controls(): return js('''(() => { const o = [...document.querySelectorAll('button')].find(o => /^(Pause|Play)\\b/.test(o.getAttribute('aria-label') || o.title || '') && o.closest('[data-player-root]')); let n = o, a = 1; while (n && n !== document.body) { a = Math.min(a, +getComputedStyle(n).opacity); n = n.parentElement } return o ? a : 'none' })()''')
def buttons(within='', limit=60): return ask(f'''(() => {{ {FIND}; const root = {json.dumps(within)} ? [...document.querySelectorAll({json.dumps(within)})].filter(good).at(-1) : document; return [...root.querySelectorAll('button, a[href], [role^=menuitem], [role=tab], [role=option], input, textarea, [role=slider]')].filter(good).filter(o => {{ const r = o.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight }}).slice(0, {limit}).map(o => {{ const r = o.getBoundingClientRect(); return words(o).slice(0, 30) + ' ' + [r.x, r.y, r.width, r.height].map(Math.round).join(',') }}) }})()''')
def fresh():
    """The inspector anew, once the machine has calmed down."""
    load = lambda: float(re.findall(r'averages?: ([\d.]+)', sh('uptime'))[0])
    say('calm after', until(lambda: load() < 14, 700, 5), sh('uptime')); sh('pkill -f inspect_pages.py'); subprocess.Popen(['bash', '-c', f'while true; do python3 -u {here}/inspect_pages.py {work}/hand {phone}; sleep 3; done'], stdout=open(work / 'logs/inspect.log', 'a'), stderr=subprocess.STDOUT, start_new_session=True); time.sleep(6)
def clean():
    """No old tab that plays on behind. Safari's first page is often deaf to the inspector, so it only opens the way."""
    hand('terminate com.apple.mobilesafari', quiet=True); time.sleep(3); visit(HOME + '/feed/you'); app(); offs.clear(); time.sleep(14)
def enter(address):
    """An address with the early script in place: that comes only once the inspector knows the tab."""
    for n in range(3):
        try:
            if n or 'you' in js('location.pathname', limit=12): visit(HOME + '/feed/history'); time.sleep(7)
        except Slow: visit(HOME + '/feed/history'); time.sleep(7)
        try:
            ask(f'(setTimeout(() => {{ location.href = {json.dumps(address)} }}, 50), 1)', limit=20); time.sleep(4)
            if js('typeof globalThis.__touches', limit=20) == 'object': return say('entered', n)
        except Slow as error: say('  again', str(error)[:80])
    say('NOT ENTERED')
def still(): ask('(document.querySelectorAll("video").forEach(v => v.pause()), 1)')
def light(): sh(f'cp {here}/early.js {work}/hand/early.js')
def goto(address):
    """The address in the tab that is open."""
    try: ask(f'(setTimeout(() => {{ location.href = {json.dumps(address)} }}, 50), 1)')
    except Slow: visit(address)
    time.sleep(2)
def visit(address):
    """Opened from outside, as from a message."""
    for _ in range(3):
        try: sh(f"xcrun simctl openurl {phone} '{address}'", 90); break
        except subprocess.TimeoutExpired: say('deaf')
    time.sleep(3)
def console(lines=25): say('CONSOLE', '\n' + '\n'.join(line[:260] for line in sh(f"tail -n 400 {work}/hand/console.log | tr -cd '[:print:]\\n' | grep -v 'at PID' | tail -n {lines}").split('\n')))
def turn(way): hand('turn ' + way, quiet=True); time.sleep(2.5); app(); say('turned', way, size)
def step(name, picture=True):
    def go(work_):
        say('=====', name)
        try: work_()
        except Exception as error: say('FAILED', type(error).__name__, str(error)[:300], traceback.format_exc().split('\n')[-4][:160])
        if picture:
            try: shot(name)
            except Exception as error: say('no picture', str(error)[:100])
    return go
if __name__ == '__main__':
    try: app()
    except Exception as error: say('no hand', error)
    exec(compile(batch.read_text(), str(batch), 'exec'), globals())
    say('END')
