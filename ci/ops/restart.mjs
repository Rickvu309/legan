import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { DEFAULT_SITE, RAILWAY_TARGET, logFolder, readLive, signedIn, sleep, startProgram } from './release/platform.mjs'
import { repositoryRoot } from './release/state.mjs'

export const summary = 'Restart the backend and report the seconds of downtime, judged by the health answer instead of the hanging railway restart.'
const USAGE = 'Usage: node ci/ops.mjs restart [--site-url <origin>] [--limit <seconds>] [--poll <seconds>]'

export async function run(argv, io) {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { 'site-url': { type: 'string', default: DEFAULT_SITE }, limit: { type: 'string', default: '180' }, poll: { type: 'string', default: '1' } } }))
  } catch {
    io.err(USAGE)
    return 2
  }
  const limitMs = Number(values.limit) * 1000
  const pollMs = Number(values.poll) * 1000
  if (!(limitMs > 0) || !(pollMs > 0)) {
    io.err(USAGE)
    return 2
  }
  const siteUrl = values['site-url']
  const root = repositoryRoot(io.cwd) ?? io.cwd
  const problem = await signedIn('railway', { root, env: io.env })
  if (problem) {
    io.out(`refuse  ${problem}`)
    return 2
  }
  const before = (await readLive(siteUrl)).backend.commit
  io.out(before ? `ok      the backend answers ${before.slice(0, 12)}` : 'note    the backend does not answer now; waiting for it to come back')

  const log = join(logFolder(), 'restart.log')
  io.out(`run     railway restart ${RAILWAY_TARGET.join(' ')} --yes`)
  const start = Date.now()
  const cli = startProgram('railway', ['restart', ...RAILWAY_TARGET, '--yes'], { cwd: root, env: io.env, log })
  let cliResult = null
  cli.exited.then(result => { cliResult = result })
  let downAt = before ? null : start
  try {
    while (Date.now() - start < limitMs) {
      const now = (await readLive(siteUrl)).backend.commit
      const at = Date.now()
      if (!now && downAt === null) {
        downAt = at
        io.out(`ok      the backend went away after ${Math.round((at - start) / 1000)}s`)
      }
      if (now && downAt !== null) {
        const seconds = Math.round((at - downAt) / 100) / 10
        if (before && now !== before) {
          io.out(`Restarted, but the backend came back with ${now.slice(0, 12)} instead of ${before.slice(0, 12)} after ${seconds}s down.`)
          return 1
        }
        io.out(`Restarted: the backend was down for ${seconds}s and is back at ${now.slice(0, 12)}.`)
        return 0
      }
      if (cliResult && cliResult.code !== 0 && downAt === null) {
        io.out(`failed  railway restart ${cliResult.reason ?? `exited ${cliResult.code}`} before the backend went away, its output is in ${log}`)
        return 1
      }
      await sleep(pollMs)
    }
    io.out(`Gave up after ${Math.round(limitMs / 1000)}s: ${downAt === null ? 'the backend never went away' : 'the backend did not come back'}. The railway output is in ${log}.`)
    return 1
  } finally {
    cli.stop()
  }
}
