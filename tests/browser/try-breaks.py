"""try-breaks.py <part> <parts>: makes each break of breaks.json once and tells which tests turn red: the one that is to go, and those that are to hold its rule."""
import json, pathlib, re, subprocess, sys
part, parts = int(sys.argv[1]), int(sys.argv[2])
rows = json.load(open('tests/browser/breaks.json'))[part - 1::parts]
units = {path.name: str(path) for path in pathlib.Path('tests/unit').rglob('*.test.ts*')}
def run(*command):
    try: done = subprocess.run(['npx', *command], capture_output=True, text=True, timeout=420)
    except subprocess.TimeoutExpired: return 'TIME', ''
    text = re.sub(r'\x1b\[[0-9;]*m', '', done.stdout + done.stderr)
    return ('RED' if done.returncode else 'green'), text
def browser(*places):
    state, text = run('playwright', 'test', '--project=chromium', '--workers=2', '--retries=0', '--reporter=list', *places)
    if 'No tests found' in text: return 'NONE'
    return state if state != 'green' or ' passed' in text else 'SKIP'
def unit(place):
    file = place if pathlib.Path(place).is_file() else units.get(place.split('/')[-1], place)
    state, text = run('vp', 'test', 'run', file)
    names = [row.strip()[2:80] for row in text.splitlines() if row.strip().startswith('×')]
    return state + (f" ({'; '.join(names[:2])})" if names else '')
for row in rows:
    file = pathlib.Path(row['breakFile']); text = file.read_text()
    if text.count(row['breakOld']) != 1: print('ODD  ', row['file'], row['line']); continue
    file.write_text(text.replace(row['breakOld'], row['breakNew']))
    try:
        own = browser(f"tests/browser/{row['file']}:{row['line']}")
        covers = []
        for name, line in re.findall(r'([\w./-]+\.(?:spec|test)\.tsx?):(\d+)', row.get('coveredBy', ''))[:4]:
            short = name.split('/')[-1]
            covers.append(f"{short}:{line} " + (browser(f'tests/browser/{short}:{line}') if '.spec.' in short else unit(name)))
        holds = own == 'RED' and any(' RED' in cover for cover in covers)
        print('GO  ' if holds else 'LOOK', f"{row['file']}:{row['line']} {own} | {' | '.join(covers)}", flush=True)
    finally: file.write_text(text)
