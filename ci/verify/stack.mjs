import { parseArgs } from 'node:util'
import { repo } from './core/runs.mjs'
import { resolveRef } from './core/source.mjs'
import { stackDown, stackList, stackUp } from './core/stack-control.mjs'

export const summary = 'start a whole local Legan (server, Postgres, the built app behind the Worker, mail and Telegram stand-ins), list runs, stop one'

const USAGE = `Usage:
  node ci/verify.mjs stack up [--ref <commit>] [--port <n>] [--no-build] [--claude <path>] [--json]
  node ci/verify.mjs stack down <run> [--json]
  node ci/verify.mjs stack list [--json]

up builds site/ and the app from this checkout, starts everything from an empty data folder and prints the run id
once a person could sign in. Each run takes free ports, so two runs live side by side. --port fixes the site port.
--claude <path> lets the runner use a real Claude Code; without it a stand-in agent answers prompts that carry a
[stand-in:<marker>] tag (ci/acceptance/agent.mjs). --ref <commit> serves that commit instead of this checkout: it
unpacks the commit into the run's scratch folder, links each package's node_modules from this checkout when its
package-lock.json is the same and runs npm ci when it is not, then builds it. The tooling stays this checkout's, so
any commit works as a base for drive --base. down stops only what that run started and keeps its evidence folder.`

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { port: { type: 'string' }, 'no-build': { type: 'boolean' }, ref: { type: 'string' }, claude: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [action, runId] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  const show = (value, line) => io.out(values.json ? JSON.stringify(value) : line)
  try {
    if (action === 'up') {
      if (values.port !== undefined && !/^\d+$/.test(values.port)) throw new Error('--port takes a number')
      if (values.ref && values['no-build']) throw new Error('--ref builds the commit it serves; leave out --no-build')
      const ref = values.ref ? resolveRef(repo, values.ref) : null
      const up = await stackUp({ port: values.port ? Number(values.port) : undefined, build: !values['no-build'], claude: values.claude ?? null, ref })
      show(up, `run ${up.run}${ref ? ` (${up.commit})` : ''} is ready at ${up.site} after ${up.seconds} s (agent: ${up.agent})\nevidence: ${up.evidence}\nnext: node ci/verify.mjs doctor ${up.run}`)
      return 0
    }
    if (action === 'down') {
      const down = await stackDown(runId)
      show(down, `run ${down.run} is down${down.killed ? ` after killing ${down.killed} leftover processes` : ''}; evidence kept in ${down.evidence} (${down.kept.join(', ') || 'empty'})`)
      return 0
    }
    if (action === 'list') {
      const runs = stackList()
      show(runs, runs.length ? runs.map(r => `${r.run}  ${r.up ? 'up  ' : 'down'}  ${r.site ?? ''}  ${r.commit ?? ''}`).join('\n') : 'no runs from this checkout')
      return 0
    }
  } catch (error) {
    io.err(error.message)
    return error.code === 2 ? 2 : 1
  }
  io.err(USAGE)
  return 2
}
