import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stackDown, stackUp } from './verify/core/stack-control.mjs'
import { forAgent, journeyNames, journeysDir, needsTwoAddresses, parseSteps, readSteps } from './verify/core/steps.mjs'
import { run as drive } from './verify/drive.mjs'
import { LANE } from './journeys-lane.mjs'

export { LANE }

const seconds = since => `${((Date.now() - since) / 1000).toFixed(0)} s`

export async function runLane({ io, journeys = LANE, up = stackUp, down = stackDown, driveSteps = drive, build = true }) {
  const started = Date.now()
  const driveOne = async (run, name) => {
    const at = Date.now()
    const lines = []
    const code = await driveSteps([run, '--steps', name], { out: line => lines.push(line), err: line => lines.push(line), env: process.env, cwd: process.cwd() })
    if (code !== 0) for (const line of lines.filter(l => !l.startsWith('ok '))) io.out(`  ${line.replaceAll('\n', '\n  ')}`)
    io.out(`${code === 0 ? 'pass' : 'FAIL'} ${name} in ${seconds(at)} (${lines.filter(l => l.startsWith('ok ')).length} steps passed)`)
    return code === 0
  }
  const unknown = journeys.filter(name => !journeyNames().includes(name))
  if (unknown.length) {
    io.err(`no journey ${unknown.join(', ')} in ci/verify/journeys/`)
    return 2
  }
  const alone = journeys.filter(name => needsTwoAddresses(parseSteps(forAgent(readSteps(join(journeysDir, `${name}.steps`)), false))))
  const groups = [{ names: journeys.filter(name => !alone.includes(name)), twoAddresses: false }, ...alone.map(name => ({ names: [name], twoAddresses: true }))].filter(group => group.names.length)
  const failed = []
  const evidence = []
  for (const { names, twoAddresses } of groups) {
    const at = Date.now()
    let stack
    try {
      stack = await up({ build: build && !evidence.length, twoAddresses })
    } catch (error) {
      io.err(error.message)
      return 2
    }
    evidence.push(stack.evidence)
    io.out(`stack ${stack.run}${twoAddresses ? ' with two addresses' : ''} up in ${seconds(at)}`)
    try {
      for (const name of names) if (!(await driveOne(stack.run, name))) failed.push(name)
    } finally {
      await down(stack.run).catch(error => io.err(`stack down ${stack.run} failed: ${error.message}`))
    }
  }
  io.out(`${failed.length ? `${failed.length} of ${journeys.length} journeys failed: ${failed.join(', ')}` : `${journeys.length} journeys passed`} in ${seconds(started)}; evidence in ${evidence.join(', ')}`)
  return failed.length ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const io = { out: line => console.log(line), err: line => console.error(line) }
  const names = process.argv.slice(2).filter(a => !a.startsWith('--'))
  process.exitCode = await runLane({ io, journeys: names.length ? names : LANE, build: !process.argv.includes('--no-build') })
}
