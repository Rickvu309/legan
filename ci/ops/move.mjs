import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { smoke, smokeLine } from '../smoke.mjs'
import { MOVE, VALUES, addressesAt, hostOf, isSettled, moveLine, readMove, settleMove, siteCanMove, siteCanSplit } from './release/address.mjs'
import { DEFAULT_SITE, MINUTE, logFolder, readLive, signedIn, siteConfig } from './release/platform.mjs'
import { SETTLE } from './release/settle.mjs'
import { gitIn, repositoryRoot } from './release/state.mjs'
import { releaseSteps, smokeLive } from './release/steps.mjs'

export const summary = 'Say what legan.app, task.legan.app and factory.legan.app serve, or change it in seconds and wait until every answer agrees: on moves people to task.legan.app, split gives the Factory its own address, off goes back.'
const USAGE = 'Usage: node ci/ops.mjs move [on|split|off] [--dry-run] [--site-url <origin>] [--wait <seconds>] [--settle-answers <n>] [--settle-gap <seconds>]'
const BACK = { on: ' Go back with node ci/ops.mjs move off', split: ' Go back with node ci/ops.mjs move on', off: '' }

async function show({ io, root, siteUrl, config, live }) {
  const { task, factory } = addressesAt(root, live.site.commit)
  if (!task) {
    io.out(live.site.commit ? `the move was never on: the live site ${live.site.commit.slice(0, 7)} has no second address` : `the state of the move is unknown: ${live.site.problem}`)
    return live.site.commit ? 0 : 1
  }
  const move = await readMove(siteUrl, task, { factory, samples: 10, gapMs: 300 })
  io.out(moveLine(move))
  const results = await smoke({ site: siteUrl, task, factory, backend: config.backend, version: live.backend.commit, siteVersion: live.site.commit })
  for (const result of results) io.out(smokeLine(result))
  return isSettled(move.state) && results.every(result => result.ok) ? 0 : 1
}

export async function run(argv, io) {
  let values, positionals
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean' }, 'site-url': { type: 'string', default: DEFAULT_SITE }, wait: { type: 'string', default: '600' },
        'settle-answers': { type: 'string', default: String(SETTLE.answers) }, 'settle-gap': { type: 'string', default: String(SETTLE.gapSeconds) },
      },
    }))
  } catch {
    io.err(USAGE)
    return 2
  }
  const [want, ...extra] = positionals
  const waitMs = Number(values.wait) * 1000
  const answers = Number(values['settle-answers'])
  const gapMs = Number(values['settle-gap']) * 1000
  if (extra.length || (want !== undefined && !Object.hasOwn(VALUES, want)) || !(waitMs > 0) || !Number.isInteger(answers) || answers < 1 || !(gapMs >= 0)) {
    io.err(USAGE)
    return 2
  }
  const root = repositoryRoot(io.cwd)
  if (!root) {
    io.err('Run this inside a checkout of rickvu309/legan.')
    return 2
  }
  const siteUrl = values['site-url']
  const config = siteConfig(root)
  try {
    gitIn(root)('fetch', '--quiet', 'origin', 'main')
  } catch {
    io.out('note    git fetch failed, so this uses the commits this checkout already has')
  }
  const live = await readLive(siteUrl)
  if (!want) return show({ io, root, siteUrl, config, live })

  const { task, factory } = addressesAt(root, live.site.commit)
  const refusals = []
  const { state } = task ? await readMove(siteUrl, task, { factory }) : { state: 'never' }
  const forward = want === 'split' || (want === 'on' && state !== 'split')
  if (forward) {
    if (!task) refusals.push(live.site.commit ? `the live site ${live.site.commit.slice(0, 7)} has no second address: deploy the site first` : `the live site's commit is unknown: ${live.site.problem}`)
    else if (!siteCanMove(root, live.site.commit)) refusals.push(`the Worker at the live commit ${live.site.commit.slice(0, 7)} does not know ${MOVE}: deploy the site first`)
    else if (want === 'split' && !siteCanSplit(root, live.site.commit)) refusals.push(`the Worker at the live commit ${live.site.commit.slice(0, 7)} does not know the split: deploy the site first`)
    else if (want === 'split' && !factory) refusals.push(`the live site ${live.site.commit.slice(0, 7)} has no address for the Factory: deploy the site first`)
    else if (want === 'split' && ['never', 'back'].includes(state)) refusals.push(`the split comes after the move, and ${moveLine({ state })}: run node ci/ops.mjs move on first`)
    else for (const result of await smoke({ site: siteUrl, task, factory, needTask: true, needFactory: want === 'split', backend: config.backend, version: live.backend.commit, siteVersion: live.site.commit })) if (!result.ok && result.name !== 'move') refusals.push(`${result.name}: ${result.detail}`)
  }
  const signed = await signedIn('wrangler', { root, env: io.env, wrangler: config.wrangler })
  const value = VALUES[want]
  const shown = `printf ${value} | npx --yes ${config.wrangler} secret put ${MOVE}, in site/`
  io.out(`Plan: ${shown}. Same code and files, no build. Then wait for ${answers} answers in a row ${gapMs / 1000}s apart and run the smoke check.`)
  for (const line of [...(signed ? [signed] : []), ...refusals]) io.out(`refuse  ${line}`)
  if (signed || refusals.length) {
    io.out('Not changed.')
    return signed ? 2 : 1
  }
  if (values['dry-run']) {
    io.out('Dry run: nothing was changed.')
    return 0
  }

  const start = Date.now()
  const took = () => `${Math.round((Date.now() - start) / 1000)}s`
  const logs = logFolder()
  const { step } = releaseSteps({ io, env: io.env, root, logs, waitMs, pollMs: gapMs })
  if (!(await step('move', 'npx', ['--yes', config.wrangler, 'secret', 'put', MOVE], { cwd: join(root, 'site'), timeout: 5 * MINUTE, input: value, shown }))) {
    io.out(`Not changed, as far as Wrangler says. See the state with node ci/ops.mjs move`)
    return 1
  }
  io.out(`ok      Cloudflare took ${MOVE}=${value} after ${took()}`)
  const settled = await settleMove({ io, site: siteUrl, task, factory, want: value, waitMs, answers, gapMs })
  if (!settled) {
    io.out(`The move was set to ${want}, but ${hostOf(siteUrl)} does not agree with itself after ${took()}. See the state with node ci/ops.mjs move.${BACK[want]}`)
    return 1
  }
  const { failed } = await smokeLive({ io, root, siteUrl, backend: config.backend, fallback: live.site.commit, move: task && value, needTask: want !== 'off', needFactory: want === 'split' })
  io.out(failed ? `The move is ${want} after ${took()}, but the smoke check failed.${BACK[want]}` : `The move is ${want}. It took ${took()}.`)
  return failed ? 1 : 0
}
