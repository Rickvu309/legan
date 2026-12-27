import { parseArgs } from 'node:util'
import { repo } from './core/runs.mjs'
import { resolveRef } from './core/source.mjs'
import { SWITCHES } from './core/legan.mjs'
import { OPENABLE } from './core/steps.mjs'
import { stackDown, stackList, stackUp } from './core/stack-control.mjs'

export const summary = 'start a whole local Legan (server, Postgres, the built app behind the Worker, mail and Telegram stand-ins), list runs, stop one'

const USAGE = `Usage:
  node ci/verify.mjs stack up [--ref <commit>] [--port <n>] [--no-build] [--two-addresses [--opens router,bot]] [--on bot,hub] [--open-pages] [--claude <path> [--model <model>]] [--json]
  node ci/verify.mjs stack down <run> [--json]
  node ci/verify.mjs stack list [--json]

up builds site/ and the app from this checkout, starts everything from an empty data folder and prints the run id
once a person could sign in. Each run takes free ports, so two runs live side by side. --port fixes the site port.
--two-addresses serves the same Legan at legan.localhost and at every address of the open apps in the product list, such
as task.legan.localhost and office.legan.localhost. Each address keeps its own session cookie and storage, for rehearsing
the move from one to another. The move starts off; the move step turns it on.
--opens builds and serves this checkout with those products open in the product list, which stays as it is here. Their
addresses start closed: the step move opens <product> opens one, and move closes <product> closes it again.
--on turns server switches on for every account of the stack, as Release does for the walk: bot is BOT_THREAD, the one
conversation, and hub is HUB. Both are off without it, as on a new server.
--open-pages serves the public pages that site/scripts/published.mjs still holds, such as the new home page, as they
will be once they are open.
--claude <path> lets the runner use a real Claude Code; without it a stand-in agent answers prompts that carry a
[stand-in:<marker>] tag (ci/acceptance/agent.mjs). With --claude, a prompt with a tag still goes to the stand-in, an
untagged one goes to that Claude Code under your own HOME, so it is signed in as you are, and every real start runs
with --model haiku whatever the app asked for, logged beside the model it asked for; --model sets another. --ref <commit> serves that commit instead of this checkout: it
unpacks the commit into the run's scratch folder, links each package's node_modules from this checkout when its
bun.lock is the same and runs bun install when it is not, then builds it. The tooling stays this checkout's, so
any commit works as a base for drive --base. down stops only what that run started and keeps its evidence folder.`

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { port: { type: 'string' }, 'no-build': { type: 'boolean' }, 'two-addresses': { type: 'boolean' }, on: { type: 'string' }, opens: { type: 'string' }, 'open-pages': { type: 'boolean' }, ref: { type: 'string' }, claude: { type: 'string' }, model: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } } })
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
      if (values.model && !values.claude) throw new Error('--model caps the real Claude Code; pass --claude <path> with it')
      if (values.model && !/^[a-z0-9][a-z0-9._:-]{0,63}$/i.test(values.model)) throw new Error(`--model "${values.model}" is not a model name`)
      if (values.ref && values['no-build']) throw new Error('--ref builds the commit it serves; leave out --no-build')
      const switches = values.on?.split(',') ?? []
      const unknown = switches.find(name => !Object.hasOwn(SWITCHES, name))
      if (unknown !== undefined) throw new Error(`--on takes ${Object.keys(SWITCHES).join(' and ')}, not "${unknown}"`)
      const opens = values.opens?.split(',') ?? []
      const notOwn = opens.find(key => !OPENABLE.includes(key))
      if (notOwn !== undefined) throw new Error(`--opens takes ${OPENABLE.join(' and ')}, not "${notOwn}"`)
      if (opens.length && (!values['two-addresses'] || values.ref || values['no-build'])) throw new Error('--opens builds this checkout and needs --two-addresses; leave out --ref and --no-build')
      const ref = values.ref ? resolveRef(repo, values.ref) : null
      const up = await stackUp({ port: values.port ? Number(values.port) : undefined, build: !values['no-build'], claude: values.claude ?? null, model: values.model ?? null, ref, twoAddresses: Boolean(values['two-addresses']), switches, opens, openPages: Boolean(values['open-pages']) })
      show(up, `run ${up.run}${ref ? ` (${up.commit})` : ''} is ready at ${up.site}${Object.values(up.apps ?? {}).map(address => ` and ${address}`).join('')} after ${up.seconds} s (agent: ${up.agent}${up.model ? `, --model ${up.model}` : ''})\nevidence: ${up.evidence}\nnext: node ci/verify.mjs doctor ${up.run}`)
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
