import config from './playwright.config'

/** What watchdog.yml runs every few hours: the tests tagged @watchdog, on the site that people use. */
export default {
  ...config,
  grep: /@watchdog/,
  // the workflow looks again by itself, some minutes later
  retries: 0,
  reporter: 'list',
  webServer: undefined,
  use: { ...config.use, baseURL: 'https://ftube.fkn.app' },
}
