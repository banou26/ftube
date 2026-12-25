run() { npm run build > build.log 2>&1; echo "build $?"; npx playwright test --project=chromium --workers=1 --retries=0 --reporter=list -g "a kept video plays without a connection" tests/browser/kept-videos.spec.ts 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "passed|failed|Expected|Received|Error:" | head -6; }
echo "== broken"
python3 - <<'P'
import pathlib
p=pathlib.Path('src/offline/playback.ts'); t=p.read_text(); old='    durationMs,\n    lengthSeconds,\n'
assert t.count(old)==1
p.write_text(t.replace(old,'    durationMs,\n'))
P
run
echo "== whole"
git checkout src/offline/playback.ts
run
