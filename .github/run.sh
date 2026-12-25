mkdir -p look
cat > live.config.ts <<'C'
import base from './playwright.config'

export default {
  ...base, webServer: undefined, use: { ...base.use },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' as const, launchOptions: { args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-blink-features=AutomationControlled'] } } }],
}
C
. tests/browser/zz-start-env.txt
npx playwright test -c live.config.ts --workers=6 --retries=0 --reporter=list tests/browser/zz-embed-start.spec.ts 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "START|END|passed|failed|Error" | cut -c1-500
