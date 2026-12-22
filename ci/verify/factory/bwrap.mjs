import { spawnSync } from 'node:child_process'
import { readTool } from './state.mjs'

const args = process.argv.slice(2)
const { mode } = readTool(process.env.STAND_IN_HOME, 'bwrap')

const quit = (code, line) => {
  console.error(line)
  process.exit(code)
}

if (mode === 'missing') quit(127, 'bwrap: not found')
if (args[0] === '--version' || args[0] === '-V') {
  console.log('bubblewrap 0.9.0 (stand-in)')
  process.exit(0)
}
if (process.env.ACCEPTANCE_REAL_CLAUDE) quit(1, 'stand-in bwrap: it contains nothing, so it never runs beside a real agent')
if (mode === 'blocked') quit(1, 'bwrap: setting up uid map: Operation not permitted')
const command = args.indexOf('/bin/sh')
if (command < 0) process.exit(args.at(-1) === 'true' ? 0 : 1)
const folder = args[args.lastIndexOf('--chdir', command) + 1]
const temp = args.lastIndexOf('/tmp', command)
const done = spawnSync(args[command], args.slice(command + 1), { cwd: folder, stdio: 'inherit', env: { ...process.env, ...(temp > 0 && { TMPDIR: args[temp - 1] }) } })
process.exit(done.status ?? 1)
