# specs-gh.sh: runs on GitHub's machine, for check.sh
mkdir -p look
echo "== types"; npm run type-check > types.log 2>&1; echo "exit $?"; grep -E "error" types.log | head -20
echo "== lint"; npm run lint > lint.log 2>&1; echo "exit $?"; grep -E " error|✖" lint.log | head -12
units=$(cat tests/browser/run-units.txt)
if [ -n "$units" ]; then echo "== small tests"; npx vp test run $units > units.log 2>&1; echo "exit $?"; grep -E "×|Error:|Tests |Test Files" units.log | cut -c1-240 | head -40; fi
specs=$(cat tests/browser/run-list.txt)
if [ -n "$specs" ]; then
  files=$(echo "$specs" | tr ' ' '\n' | grep -v '^--' | sed 's/:.*//' | sort -u)
  # some open the finished app or the package, some need the FKN extension from Chrome's store, one Firefox
  if grep -qE "built-server|npm-sandbox" $files; then npm run build > build.log 2>&1; npm run build:npm >> build.log 2>&1; fi
  if grep -qE "YT_EXTENSION_BUILD|extension-build" $files; then
    X=$RUNNER_TEMP/extension; mkdir -p "$X"
    curl -fsSL -o "$X.crx" "https://clients2.google.com/service/update2/crx?response=redirect&prodversion=150.0.0.0&acceptformat=crx2,crx3&x=id%3Dffeddppgmgpnjagcklkfefpdnaoefckf%26uc"
    unzip -q -o "$X.crx" -d "$X" || test -f "$X/manifest.json"
    export YT_EXTENSION_BUILD=$X
  fi
  if grep -q firefox $files; then npx playwright install --with-deps firefox > /dev/null 2>&1; fi
  echo "== browser"; npx playwright test --project=chromium --workers=3 --retries=0 --reporter=list $specs > browser.log 2>&1; echo "exit $?"
  sed 's/\x1b\[[0-9;]*m//g' browser.log > look/browser.log
  grep -E "✓|✘|^ +- | passed| failed| skipped| did not run" look/browser.log | cut -c1-200
fi
if [ -s tests/browser/breaks.json ]; then echo "== breaks"; python3 tests/browser/try-breaks.py 1 1; fi
