import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const folder = join(import.meta.dirname, 'verify')
const commands = () => readdirSync(folder).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).map(f => f.slice(0, -4)).sort()

export async function main(argv, io) {
  const [command, ...rest] = argv
  const known = commands()
  if (!command || command === '--help' || command === 'help') {
    const lines = []
    for (const name of known) lines.push(`  ${name.padEnd(8)} ${(await import(pathToFileURL(join(folder, `${name}.mjs`)).href)).summary}`)
    io.out(`Usage: node ci/verify.mjs <command> [args]\n\n${lines.join('\n')}\n\nEach command prints its own usage with --help.`)
    return 0
  }
  if (!known.includes(command)) {
    io.err(`unknown command ${command}; node ci/verify.mjs --help lists them`)
    return 2
  }
  const { run } = await import(pathToFileURL(join(folder, `${command}.mjs`)).href)
  return run(rest, io)
}

if (process.argv[1] === import.meta.filename) {
  const io = { out: line => console.log(line), err: line => console.error(line), env: process.env, cwd: process.cwd() }
  process.exitCode = await main(process.argv.slice(2), io).catch(error => {
    console.error(error.message)
    return 2
  })
}
