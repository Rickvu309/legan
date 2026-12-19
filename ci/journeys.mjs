import { pathToFileURL } from 'node:url'
import { stackDown, stackUp } from './verify/core/stack-control.mjs'
import { journeyNames } from './verify/core/steps.mjs'
import { run as drive } from './verify/drive.mjs'

export const LANE = ['pages-draw', 'documents', 'hidden-pages', 'due-date', 'project-update', 'inbox', 'view-filters', 'fresh-workspace', 'sign-in', 'display-options', 'live-thread', 'acceptance', 'acceptance-channels']

const seconds = since => `${((Date.now() - since) / 1000).toFixed(0)} s`

export async function runLane({ io, journeys = LANE, up = stackUp, down = stackDown, driveSteps = drive, build = true }) {
  const started = Date.now()
  const unknown = journeys.filter(name => !journeyNames().includes(name))
  if (unknown.length) {
    io.err(`no journey ${unknown.join(', ')} in ci/verify/journeys/`)
    return 2
  }
  let stack
  try {
    stack = await up({ build })
  } catch (error) {
    io.err(error.message)
    return 2
  }
  io.out(`stack ${stack.run} up in ${seconds(started)}`)
  const failed = []
  try {
    for (const name of journeys) {
      const at = Date.now()
      const lines = []
      const code = await driveSteps([stack.run, '--steps', name], { out: line => lines.push(line), err: line => lines.push(line), env: process.env, cwd: process.cwd() })
      if (code !== 0) {
        failed.push(name)
        for (const line of lines.filter(l => !l.startsWith('ok '))) io.out(`  ${line.replaceAll('\n', '\n  ')}`)
      }
      io.out(`${code === 0 ? 'pass' : 'FAIL'} ${name} in ${seconds(at)} (${lines.filter(l => l.startsWith('ok ')).length} steps passed)`)
    }
  } finally {
    await down(stack.run).catch(error => io.err(`stack down ${stack.run} failed: ${error.message}`))
  }
  io.out(`${failed.length ? `${failed.length} of ${journeys.length} journeys failed: ${failed.join(', ')}` : `${journeys.length} journeys passed`} in ${seconds(started)}; evidence in ${stack.evidence}`)
  return failed.length ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const io = { out: line => console.log(line), err: line => console.error(line) }
  const names = process.argv.slice(2).filter(a => !a.startsWith('--'))
  process.exitCode = await runLane({ io, journeys: names.length ? names : LANE, build: !process.argv.includes('--no-build') })
}
