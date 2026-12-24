import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CHECKS, COMPUTERS, REMOTE, changeRemote, git, makeBench, pullRequests } from './factory/bench.mjs'
import { TOOLS, readTool, setMode, toolCalls } from './factory/state.mjs'
import { chatHelp } from './factory/chat.mjs'
import { workHelp } from './factory/work.mjs'

export const summary = 'make a bench for factory work: a small repository, its remote, and stand-ins for claude, gh, ssh and tailscale'

const modes = Object.entries(TOOLS).flatMap(([tool, has]) => Object.entries(has).map(([mode, what]) => `  ${tool.padEnd(9)} ${mode.padEnd(11)} ${what}`)).join('\n')
const USAGE = `Usage:
  node ci/verify.mjs factory new <folder> [--json]
  node ci/verify.mjs factory set <folder> <tool> <mode> [--computer ${COMPUTERS.join('|')}]
  node ci/verify.mjs factory remote <folder> <action> [<branch>]
  node ci/verify.mjs factory show <folder> [--json]

new makes <folder>/stock-room, a clone whose origin is git@github.com:acme/stock-room.git and whose fetch and push go to
a bare repository in the folder, never to the network. The owner's clone holds uncommitted work that nothing may touch.
It also makes two computers, build and account, each with its own claude, gh, ssh and tailscale. It prints the variables
that point a runner at them. Each stand-in refuses what it does not know instead of guessing.

Checks for the repository:
${Object.entries(CHECKS).map(([name, command]) => `  ${name.padEnd(8)} ${command}`).join('\n')}

A prompt with [stand-in:work:<step>] makes the agent take that step in the repository. With [stand-in:work:bad,good] the first start of
that work order takes bad, and the second and later take good. Steps:
${workHelp()}

A prompt with [stand-in:chat:<step>] makes the agent answer a Factory chat with the tools the runner gave it. Steps:
${chatHelp()}

Modes:
${modes}

Remote actions:
${Object.entries(REMOTE).map(([name, { what }]) => `  ${name.padEnd(12)} ${what}`).join('\n')}`

const exports = ({ PATH, ...env }) => [`export PATH="${PATH.split(':')[0]}:$PATH"`, ...Object.entries(env).map(([key, value]) => `export ${key}="${value}"`)].join('\n')

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { computer: { type: 'string', default: 'build' }, json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [action, folder, ...rest] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (!['new', 'set', 'remote', 'show'].includes(action) || !folder || !COMPUTERS.includes(values.computer)) {
    io.err(USAGE)
    return 2
  }
  const dir = resolve(io.cwd, folder)
  try {
    if (action === 'new') {
      const bench = makeBench(dir)
      io.out(values.json ? JSON.stringify(bench) : `repository ${bench.key} at ${bench.checkout}\n\n${COMPUTERS.map(name => `${name} computer:\n${exports(bench.computers[name].env)}`).join('\n\n')}`)
      return 0
    }
    if (!existsSync(join(dir, 'stock-room'))) throw new Error(`no bench at ${dir}; node ci/verify.mjs factory new ${folder} makes one`)
    if (action === 'set') {
      setMode(join(dir, values.computer), ...rest)
      io.out(`${rest[0]} on the ${values.computer} computer: ${TOOLS[rest[0]][rest[1]]}`)
      return 0
    }
    if (action === 'remote') {
      const head = changeRemote(dir, ...rest)
      io.out(`${REMOTE[rest[0]].what}${head ? ` (${head.slice(0, 7)})` : ''}`)
      return 0
    }
    const shown = COMPUTERS.map(name => {
      const home = join(dir, name)
      return { computer: name, modes: Object.fromEntries(Object.keys(TOOLS).map(tool => [tool, readTool(home, tool).mode])), calls: toolCalls(home).length, pullRequests: pullRequests(home).map(pull => ({ number: pull.number, title: pull.title, branch: pull.headRefName, head: pull.headRefOid })) }
    })
    const remote = join(dir, 'remotes/acme/stock-room.git')
    const branches = existsSync(remote) ? git(remote, 'for-each-ref', '--format=%(refname:short) %(objectname:short)', 'refs/heads').split('\n') : []
    io.out(JSON.stringify({ computers: shown, branches }, null, values.json ? 0 : 2))
    return 0
  } catch (error) {
    io.err(error.message)
    return 1
  }
}
