import bundle from '../../build-agent/botguard-agent.js?raw'

import { AGENT_GLOBAL } from './agent-protocol'

/**
 * The agent bundle and the call that installs it for `appOrigin`, as one classic script for
 * `addScriptTag`, inside a function so the bundle's top-level `var` never lands on the window
 * BotGuard runs in. 7 KB, and part of the app's own code: Firefox and Safari never ask again for a file of code that failed
 * once, and without the agent a video ends after a minute.
 */
export const agentSource = (appOrigin: string) => `(() => {\n${bundle}\n${AGENT_GLOBAL}.install(${JSON.stringify(appOrigin)})\n})()\n`
