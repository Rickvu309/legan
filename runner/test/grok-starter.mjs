import { createApi } from '../api.mjs'
import { legan } from '../home.mjs'
import { createRunner } from '../runner.mjs'
import { tailnetOf } from '../tailscale.mjs'
import { stands, through } from './open-wall.mjs'

const { LEGAN_HOME, LEGAN_CLAUDE: claude, LEGAN_CODEX: codex, LEGAN_GROK: grok, LEGAN_GH: gh = '/nowhere', LEGAN_TAILSCALE: tailscale } = process.env
const home = legan(LEGAN_HOME)
const runner = createRunner({ home, api: createApi(home.readConfig()), commands: { claude, codex, grok, gh }, network: tailnetOf('https://legan.example', tailscale), wall: through, wallProblem: stands })
process.once('SIGTERM', () => void runner.close().finally(() => process.exit(130)))
await runner.run()
