import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { SWITCHES } from './verify/core/legan.mjs'
import { stackDown, stackUp } from './verify/core/stack-control.mjs'
import { forAgent, journeyNames, journeysDir, parseSteps, readSteps, stackNeeds } from './verify/core/steps.mjs'
import { run as drive } from './verify/drive.mjs'
import { GROUPS, LANE, journeysOf } from './journeys-lane.mjs'

export { GROUPS, LANE }

const seconds = since => `${((Date.now() - since) / 1000).toFixed(0)} s`
const drives = dir => existsSync(dir) ? readdirSync(dir).filter(name => /^\d+-drive$/.test(name)) : []

function nameDrive(evidence, before, name, passed) {
  for (const folder of drives(evidence).filter(folder => !before.includes(folder))) writeFileSync(join(evidence, folder, 'journey.txt'), `${name} ${passed ? 'passed' : 'failed'}\n`)
}

export async function runLane({ io, journeys: asked = LANE, up = stackUp, down = stackDown, driveSteps = drive, build = true, without = null }) {
  const started = Date.now()
  const journeys = journeysOf(asked)
  const linesOf = name => readSteps(join(journeysDir, `${name}.steps`)).filter(line => line !== `${without}-on`)
  const driveOne = async ({ run, evidence }, name) => {
    const at = Date.now()
    const before = drives(evidence)
    const lines = []
    const code = await driveSteps([run, ...(without ? linesOf(name) : ['--steps', name])], { out: line => lines.push(line), err: line => lines.push(line), env: process.env, cwd: process.cwd() })
    if (code !== 0) for (const line of lines.filter(l => !l.startsWith('ok '))) io.out(`  ${line.replaceAll('\n', '\n  ')}`)
    for (const line of lines.filter(l => l.startsWith('ok   woken '))) io.out(`  ${name}: ${line.split(' | ')[1]}`)
    nameDrive(evidence, before, name, code === 0)
    io.out(`${code === 0 ? 'pass' : 'FAIL'} ${name} in ${seconds(at)} (${lines.filter(l => l.startsWith('ok ')).length} steps passed)`)
    return code === 0
  }
  const unknown = journeys.filter(name => !journeyNames().includes(name))
  if (unknown.length) {
    io.err(`no journey or group ${unknown.join(', ')}; the journeys are in ci/verify/journeys/ and the groups are ${Object.keys(GROUPS).join(', ')} in ci/journeys-lane.mjs`)
    return 2
  }
  const together = []
  const groups = []
  for (const name of journeys) {
    const steps = parseSteps(forAgent(linesOf(name), false))
    const needs = stackNeeds(steps)
    if (needs.twoAddresses || needs.invitations || needs.switches || steps.some(step => step.verb === 'pull-requests')) groups.push({ names: [name], ...needs })
    else together.push(name)
  }
  if (together.length) groups.unshift({ names: together, twoAddresses: false, invitations: false })
  const failed = []
  const evidence = []
  for (const { names, twoAddresses, invitations, switches } of groups) {
    const at = Date.now()
    let stack
    try {
      stack = await up({ build: build && !evidence.length, twoAddresses, invitations, ...(switches && { switches }) })
    } catch (error) {
      io.err(`no stack for ${names.join(', ')} after ${seconds(at)}: ${error.message}`)
      return 2
    }
    evidence.push(stack.evidence)
    io.out(`stack ${stack.run}${twoAddresses ? ' with two addresses' : ''}${invitations ? ' with open invitations' : ''}${switches ? ` with ${switches.join(' and ')} on` : ''} up in ${seconds(at)}`)
    try {
      for (const name of names) if (!(await driveOne(stack, name))) failed.push(name)
    } finally {
      await down(stack.run).catch(error => io.err(`stack down ${stack.run} failed: ${error.message}`))
    }
  }
  io.out(`${failed.length ? `${failed.length} of ${journeys.length} journeys failed: ${failed.join(', ')}` : `${journeys.length} journeys passed`} in ${seconds(started)}; evidence in ${evidence.join(', ')}`)
  return failed.length ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const io = { out: line => console.log(line), err: line => console.error(line) }
  const { values: { 'no-build': noBuild, without }, positionals: names } = parseArgs({ options: { 'no-build': { type: 'boolean' }, without: { type: 'string' } }, allowPositionals: true })
  if (without && !SWITCHES[without]) throw new Error(`--without takes one of ${Object.keys(SWITCHES).join(', ')}`)
  process.exitCode = await runLane({ io, journeys: names.length ? names : LANE, build: !noBuild, without })
}
