import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { changesLive, takeLock } from './ops/release/lock.mjs'
import { handOver } from './ops/release/hosted.mjs'
import { withinBudget } from './ops/release/budget.mjs'

const folder = join(import.meta.dirname, 'ops')
const io = { out: line => process.stdout.write(line + '\n'), err: line => process.stderr.write(line + '\n'), env: process.env, cwd: process.cwd() }
const names = readdirSync(folder).filter(name => name.endsWith('.mjs') && !name.endsWith('.test.mjs')).map(name => name.slice(0, -4)).sort()
const load = name => import(pathToFileURL(join(folder, name + '.mjs')))

async function list(print) {
  print('Usage: node ci/ops.mjs <command> [args]')
  for (const name of names) print(`  ${name.padEnd(10)}  ${(await load(name)).summary}`)
}

const [command, ...argv] = process.argv.slice(2)
if (!command || command === '--help' || command === '-h') {
  await list(io.out)
} else if (['deploy', 'rollback'].includes(command) && 'LEGAN_SITE_PREVIEW' in io.env) {
  io.err('Unset LEGAN_SITE_PREVIEW before a deployment or rollback.')
  process.exitCode = 2
} else if (!names.includes(command)) {
  io.err(`No command ${command}.`)
  await list(io.err)
  process.exitCode = 2
} else {
  const isLive = changesLive(command, argv)
  process.exitCode = isLive && !takeLock(command, argv, io) ? 1 : (isLive ? await handOver(command, argv, io) : null) ?? await withinBudget((await load(command)).run)(argv, io)
}
