import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'

/** One line for each check that failed twice. GitHub also keeps it beside the run, where a script finds it by its title. */
export default class WatchdogReporter implements Reporter {
  onTestEnd({ title }: Pick<TestCase, 'title'>, { error }: Pick<TestResult, 'error'>) {
    // the list beside it leaves its last line open, and GitHub reads only what starts a line
    if (error) console.log(`\n::error title=watchdog::${title}: ${error.message?.split('\n')[0]?.replace(/^Error: /, '')}`)
  }
}
