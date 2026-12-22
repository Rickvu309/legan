import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { localRun } from './core/session.mjs'
import { proof } from './core/stack-control.mjs'
import { SCENARIOS } from './factory/scenarios.mjs'
import { createWorld } from './factory/world.mjs'

export const summary = 'try factory work through the API and real runners with the stand-ins: builds, failures, races, lost computers and access'

const USAGE = `Usage: node ci/verify.mjs factory-try <run> [<scenario>...] [--at-once <n>] [--times <n>] [--keep] [--json]

Each scenario gets a new account, a new bench (ci/verify.mjs factory --help) and its own runners on the stack you started
with stack up. With no names it runs all of them, --at-once (3) at a time. --times runs each of them n times, for a race that shows only sometimes. --keep leaves the bench folder of a failed one.
server-restart stops the server for everyone, so it runs alone, last.

Scenarios:
${Object.entries(SCENARIOS).map(([name, { what }]) => `  ${name.padEnd(26)} ${what}`).join('\n')}`

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { 'at-once': { type: 'string', default: '3' }, times: { type: 'string', default: '1' }, keep: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [runId, ...names] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  const unknown = names.filter(name => !Object.hasOwn(SCENARIOS, name))
  if (!runId || unknown.length || ![values['at-once'], values.times].every(n => /^[1-9]\d?$/.test(n))) {
    io.err(unknown.length ? `no scenario ${unknown.join(', ')}` : USAGE)
    return 2
  }
  let state
  try {
    state = localRun(runId)
  } catch (error) {
    io.err(error.message)
    return 2
  }
  const wanted = names.length ? names : Object.keys(SCENARIOS)
  const results = []
  const one = async name => {
    const root = mkdtempSync(join(state.scratch, `try-${name}-`))
    const at = Date.now()
    let world = null
    let error = null
    let said = ''
    try {
      world = await createWorld({ state, dir: join(root, 'bench'), checks: SCENARIOS[name].checks })
      said = await SCENARIOS[name].run(world) ?? ''
    } catch (caught) {
      error = caught
    } finally {
      await world?.close().catch(caught => { error ??= caught })
    }
    const seconds = Math.round((Date.now() - at) / 1000)
    results.push({ name, ok: !error, seconds, said, error: error?.message ?? null, folder: error ? root : null })
    if (!values.json) io.out(`${error ? 'FAIL' : 'ok  '} ${name} (${seconds} s)${said ? `: ${said}` : ''}${error ? `\n     ${error.message.replaceAll('\n', '\n     ')}\n     ${root}` : ''}`)
    if (!error || !values.keep) rmSync(root, { recursive: true, force: true })
  }
  const queue = Array.from({ length: Number(values.times) }, () => wanted.filter(name => name !== 'server-restart')).flat()
  await Promise.all(Array.from({ length: Number(values['at-once']) }, async () => {
    while (queue.length) await one(queue.shift())
  }))
  for (let n = 0; wanted.includes('server-restart') && n < Number(values.times); n++) await one('server-restart')
  const failed = results.filter(result => !result.ok)
  proof(runId, `- factory-try: ${results.length - failed.length} of ${results.length} scenarios passed${failed.length ? `; failed: ${failed.map(result => result.name).join(', ')}` : ''}`)
  if (values.json) io.out(JSON.stringify(results))
  else io.out(`${results.length - failed.length} of ${results.length} passed`)
  return failed.length ? 1 : 0
}
