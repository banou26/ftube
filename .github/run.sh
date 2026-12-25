mkdir -p look; export GREP="^embed|embed "
cat > live.config.ts <<'C'
import base from './playwright.config'

export default {
  ...base, webServer: process.env.LIVE!.includes('localhost') ? base.webServer : undefined, use: { ...base.use, baseURL: process.env.LIVE, deviceScaleFactor: 2 },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' as const, launchOptions: { args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] } } }],
}
C
for pair in $(cat tests/browser/zz-pairs.txt); do
  export NAME=${pair%%=*} LIVE=${pair#*=}
  npx playwright test -c live.config.ts --workers=3 --retries=0 --reporter=list tests/browser/zz-embed-look.spec.ts ${GREP:+-g "$GREP"} 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "SAID|passed|failed|Error|waiting for" | cut -c1-900
done
ls look | wc -l
