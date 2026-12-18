import { parseArgs } from 'node:util'
import { machineChecks, runChecks } from './core/doctor.mjs'

export const summary = 'say whether this machine can run a stack, and whether a run is worth driving'

const USAGE = `Usage: node ci/verify.mjs doctor [<run>] [--json]

Without a run it checks Node, the pinned Chrome and the installed packages.
With a run it also checks the run's processes, the server, the Worker, the stand-ins and the saved session.
Exit 0 when everything passed, 1 when a check failed. It never prints a cookie or a code.`

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [runId] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  const checks = machineChecks()
  let extra = {}
  if (runId) {
    try {
      const found = await runChecks(runId)
      checks.push(...found.checks)
      extra = { run: runId, site: found.state.site, evidence: found.state.evidence, stale: found.stale ?? null }
    } catch (error) {
      io.err(error.message)
      return 2
    }
  }
  const ok = checks.every(c => c.ok)
  if (values.json) io.out(JSON.stringify({ ok, ...extra, checks }))
  else {
    for (const c of checks) io.out(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail && !c.ok ? ` (${c.detail})` : ''}`)
    if (extra.stale) io.out(`note ${extra.stale}`)
    io.out(ok ? `worth driving${extra.site ? `: ${extra.site}` : ''}` : 'not worth driving; fix the failed checks first')
  }
  return ok ? 0 : 1
}
