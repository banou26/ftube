mkdir -p look
cat > live.config.ts <<'C'
import base from './playwright.config'

export default {
  ...base, webServer: undefined, use: { ...base.use, baseURL: 'https://www.youtube.com', deviceScaleFactor: 2 },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' as const, launchOptions: { args: ['--mute-audio', '--disable-blink-features=AutomationControlled'] } } }],
}
C
npx playwright test -c live.config.ts --workers=3 --retries=0 --reporter=list tests/browser/zz-embed-yt.spec.ts 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "SAID|passed|failed|Error|waiting for" | cut -c1-3000
ls -la look
