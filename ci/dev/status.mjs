import { parseArgs } from 'node:util'
import { current, urls } from './core/home.mjs'

export const summary = 'say whether this worktree\'s dev stack is up, and its URLs'

const USAGE = `Usage: node ci/dev.mjs status [--json]

Prints the URLs of the stack node ci/dev.mjs up started in this worktree, or says nothing is up.`

export async function run(argv, io) {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { json: { type: 'boolean' }, help: { type: 'boolean' } } }))
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  const state = current()
  const report = state ? { up: true, since: state.startedAt, ...urls(state) } : { up: false }
  if (values.json) io.out(JSON.stringify(report))
  else if (!state) io.out('nothing is up for this worktree; start it with node ci/dev.mjs up')
  else io.out([`up since ${report.since}`, `  open    ${report.login}`, `  server  ${report.server}`, `  vite    ${report.vite}`, `  mail    ${report.mail}`, 'stop: node ci/dev.mjs down'].join('\n'))
  return 0
}
