import { parseArgs } from 'node:util'
import { DEFAULT_SITE } from './release/platform.mjs'
import { describePart, greenAdvice, readState, repositoryRoot, rollbackLine } from './release/state.mjs'

export const summary = 'Show the commit the site and the backend run, how far behind origin/main each is, whether either was rolled back, and the ci state. Read-only.'
const USAGE = 'Usage: node ci/ops.mjs status [--site-url <origin>] [--json]'

export async function run(argv, io) {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { 'site-url': { type: 'string', default: DEFAULT_SITE }, json: { type: 'boolean' } } }))
  } catch {
    io.err(USAGE)
    return 2
  }
  const root = repositoryRoot(io.cwd)
  if (!root) {
    io.err('Run this inside a checkout of rickvu309/legan.')
    return 2
  }
  let state
  try {
    state = await readState({ root, env: io.env, site: values['site-url'] })
  } catch (error) {
    io.err(`Could not read origin/main: ${error.stderr?.trim() || error.message}`)
    return 2
  }
  const due = ['site', 'backend'].filter(part => state[part].needs)
  const green = greenAdvice(root, state)
  if (values.json) {
    io.out(JSON.stringify({ ...state, due, newestGreen: green }))
  } else {
    io.out(`origin/main  ${state.main.slice(0, 7)}, ${state.ci.text}`)
    io.out(`site         ${describePart(state.site)}`)
    io.out(`backend      ${describePart(state.backend)}`)
    if (state.task.line) io.out(`new address  ${state.task.line}`)
    if (state.factory.line) io.out(`factory      ${state.factory.line}`)
    io.out(`newest green ${green.line}`)
    for (const part of ['site', 'backend']) {
      const line = rollbackLine(part, state[part])
      if (line) io.out(`rolled back  ${line}. A deploy puts ${state[part].rolledBackFrom.slice(0, 7)} or newer live again: fix it on main first.`)
    }
    if (state.railway.problem && !state.railway.missing) io.out(`note         whether the backend was rolled back is unknown: ${state.railway.problem}`)
    io.out(due.length ? `To deploy: ${due.join(' and ')}. Preview with node ci/ops.mjs deploy --dry-run.` : 'Nothing to deploy: the site and the backend serve everything on origin/main that they run.')
  }
  if (state.ci.setup) return 2
  return due.length || state.task.wrong || state.factory.wrong ? 1 : 0
}
