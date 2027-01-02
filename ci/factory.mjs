import { pathToFileURL } from 'node:url'
import { FACTORY } from './factory-lane.mjs'
import { stackDown, stackUp } from './verify/core/stack-control.mjs'
import { run as tryScenarios } from './verify/factory-try.mjs'

const seconds = since => `${((Date.now() - since) / 1000).toFixed(0)} s`

export async function runFactory({ io, groups = Object.keys(FACTORY), up = stackUp, down = stackDown, attempt = tryScenarios }) {
  const started = Date.now()
  const unknown = groups.filter(group => !Object.hasOwn(FACTORY, group))
  if (unknown.length) {
    io.err(`no group ${unknown.join(', ')} in ci/factory-lane.mjs; there are ${Object.keys(FACTORY).join(', ')}`)
    return 2
  }
  let stack
  try {
    stack = await up({ build: true, invitations: groups.includes('stop') || groups.includes('build'), ...(groups.includes('build') && { switches: ['addresses'] }) })
  } catch (error) {
    io.err(error.message)
    return 2
  }
  io.out(`stack ${stack.run} up in ${seconds(started)}`)
  try {
    const names = groups.flatMap(group => FACTORY[group])
    const code = await attempt([stack.run, ...names, '--at-once', '4'], { out: line => io.out(line.startsWith('ok ') ? line.split('\n')[0] : line), err: io.err, env: process.env, cwd: process.cwd() })
    io.out(`factory ${groups.join(', ')}: ${code ? 'failed' : `${names.length} scenarios passed`} in ${seconds(started)}`)
    return code
  } finally {
    await down(stack.run).catch(error => io.err(`stack down ${stack.run} failed: ${error.message}`))
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const io = { out: line => console.log(line), err: line => console.error(line) }
  process.exitCode = await runFactory({ io, ...(process.argv.length > 2 && { groups: process.argv.slice(2) }) })
}
