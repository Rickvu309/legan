import { join } from 'node:path'
import { runCheck } from '../../docs-site/scripts/ask-wrangler.mjs'
import { FREE_FILES } from '../worker/headers.js'

const folder = join(import.meta.dirname, '..')
const builds = process.env.LEGAN_PREBUILT ? ['dist'] : ['dist', 'dist-open', 'dist-former']
const [live, open = 0, former = 0] = await Promise.all(builds.map(name => runCheck({ folder, dist: join(folder, name), free: FREE_FILES })))
if (open && !live) console.error('The build with every page published (dist-open) does not pass. A held page needs its place in run_worker_first before it opens')
if (former && !live) console.error('The build with the former home page (dist-former) does not pass. Its files need their place in run_worker_first, or the home page cannot be closed again')
process.exitCode = live || open || former
