mkdir -p look
cat > live.config.ts <<'C'
import base from './playwright.config'

export default {
  ...base, webServer: undefined, use: { ...base.use },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' as const, launchOptions: { args: ['--mute-audio', '--disable-blink-features=AutomationControlled'] } } }],
}
C
. tests/browser/zz-cost-env.txt
npx playwright test -c live.config.ts --workers=1 --retries=0 --reporter=list tests/browser/zz-embed-cost.spec.ts 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "COST|ROW|passed|failed|Error" > look/cost.txt
grep -E "COST|passed|failed|Error" look/cost.txt | cut -c1-600
