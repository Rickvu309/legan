import { parseArgs } from 'node:util'
import { stop } from './core/home.mjs'

export const summary = 'stop everything this worktree\'s dev up started, and check its ports are free and no process is left'

const USAGE = `Usage: node ci/dev.mjs down [--json]

Stops the stack node ci/dev.mjs up started in this worktree: Vite, the Worker, the server and Postgres. The data in
.legan stays for the next up. Exits 1 when a port is still taken or a process is still running afterwards.`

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
  const down = await stop()
  const clean = !down.busy.length && !down.survivors?.length
  if (values.json) io.out(JSON.stringify(down))
  else if (!down.stopped) io.out('nothing is up for this worktree')
  else if (clean) io.out(`down: stopped ${down.processes} process${down.processes === 1 ? '' : 'es'}${down.killed ? ` (${down.killed} needed SIGKILL)` : ''}; ports ${down.ports.join(', ')} are free`)
  else io.err(`down left ${down.busy.length ? `ports ${down.busy.join(', ')} taken` : ''}${down.busy.length && down.survivors.length ? ' and ' : ''}${down.survivors.length ? `processes ${down.survivors.join(', ')} running` : ''}`)
  return clean ? 0 : 1
}
