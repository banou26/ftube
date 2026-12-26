light(); clean()
POOL = '''(() => { const make = document.createElement, makeNS = document.createElementNS, pool = []; globalThis.__given = 0
  const take = () => { const one = pool.pop(); if (one) globalThis.__given++; return one }
  document.createElement = function (name, ...rest) { return String(name).toLowerCase() === 'video' && take() || make.call(this, name, ...rest) }
  document.createElementNS = function (space, name, ...rest) { return String(name).toLowerCase() === 'video' && take() || makeNS.call(this, space, name, ...rest) }
  addEventListener('click', () => { while (pool.length < 4) { const one = make.call(document, 'video'); one.load(); pool.push(one) }
    for (const one of document.querySelectorAll('video')) if (one.paused) { globalThis.__freed = (globalThis.__freed ?? 0) + 1; if (one.currentSrc) { one.muted = !one.muted; one.muted = !one.muted } else one.load() } }, true); return 1 })()'''
def swipe(name): hand('drag 0.5 0.7 0.5 0.25 0.02 0', quiet=True); time.sleep(4); plays(40); v = state(); say('SOUND', name, v['path'], 'silent' if v['video']['muted'] else 'WITH SOUND', 'paused' if v['video']['paused'] else 'plays', js('[__given, globalThis.__freed]'), 'pill' if place('Tap for sound') else 'no pill')
@step('Shorts, repair in place')
def _():
    enter(HOME + '/shorts/H2V1Ytswce8'); app(); say(ask(POOL)); plays(90); tap('Tap for sound'); time.sleep(1); see('sound'); swipe('second'); swipe('third'); swipe('fourth')
@step('the next video, repair in place')
def _():
    clean(); enter(HOME + '/watch?v=aqz-KE-bpKQ'); app(); say(ask(POOL)); plays(90); tap('Tap for sound'); time.sleep(1); see('sound')
    ask('(() => { const v = [...document.querySelectorAll("video")].sort((a, b) => b.clientWidth - a.clientWidth)[0]; v.currentTime = v.duration - 8; return 1 })()')
    for n in range(24):
        time.sleep(2.5); s = state(); say(n, s['path'], s['video'], js('__given'))
        if 'aqz' not in s['path'] and s['video'] and s['video']['t'] > 3: break
    see('the next video')
