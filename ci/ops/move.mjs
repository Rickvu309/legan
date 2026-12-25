import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { smoke, smokeLine } from '../smoke.mjs'
import { MOVE, VALUES, hostOf, isNextSettled, isSettled, knowsCommit, moveLine, nextLine, readApps, settleMove, siteCanMove, siteCanSplit, unknownLine } from './release/address.mjs'
import { backendDeployments, withDeployed } from './release/history.mjs'
import { NEXT_VALUES, moveNext } from './release/next.mjs'
import { DailyLimit, goOnPastLimit, leaveOut, limitSeen, storedAtLimit, withinBudget } from './release/budget.mjs'
import { DEFAULT_SITE, MINUTE, logFolder, readLive, signedIn, siteConfig } from './release/platform.mjs'
import { AGREE } from './release/settle.mjs'
import { SINCE, serverKnowsFamily, serverKnowsRule, serverTime, siteKnowsFamily, siteSaysRule, splitSeen } from './release/sign-in.mjs'
import { gitIn, repositoryRoot } from './release/state.mjs'
import { releaseSteps, smokeLive } from './release/steps.mjs'

export const summary = 'Say what legan.app and the address of every app serve, or change it in seconds and wait until every answer agrees: on moves people to the address of the main app, split gives each app its own address, off goes back. next ready lets open pages know the next address of the main app, next on sends people there, next back undoes both.'
const USAGE = 'Usage: node ci/ops.mjs move [on|split|off|next ready|next on|next back] [--dry-run] [--site-url <origin>] [--wait <seconds>] [--settle-answers <n>] [--settle-gap <seconds>]'
const BACK = { on: ' Go back with node ci/ops.mjs move off', split: ' Go back with node ci/ops.mjs move on', off: '' }

async function show({ io, root, siteUrl, config, live }) {
  const { known, problem, apps, listed, next, move } = await readApps({ root, site: siteUrl, live, samples: 10, gapMs: 300 })
  if (!known) io.out(unknownLine(problem))
  if (!apps.length) {
    io.out(known ? `the move was never on: the live site ${live.site.commit.slice(0, 7)} has no address for an app` : `the state of the move is unknown: ${problem}`)
    return known ? 0 : 1
  }
  io.out(moveLine(move))
  if (next.state !== 'none') io.out(nextLine(next))
  const results = await smoke({ site: siteUrl, apps: listed, backend: config.backend, version: live.backend.commit, siteVersion: live.site.commit })
  for (const result of results) io.out(smokeLine(result))
  return known && isSettled(move.state) && (next.state === 'none' || isNextSettled(next.state)) && results.every(result => result.ok) ? 0 : 1
}

export const run = withinBudget(moveSite)

async function moveSite(argv, io) {
  let values, positionals
  try {
    ({ values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean' }, 'site-url': { type: 'string', default: DEFAULT_SITE }, wait: { type: 'string', default: '600' },
        'settle-answers': { type: 'string', default: String(AGREE.answers) }, 'settle-gap': { type: 'string', default: String(AGREE.gapSeconds) },
      },
    }))
  } catch {
    io.err(USAGE)
    return 2
  }
  const isNext = positionals[0] === 'next'
  const [want, ...extra] = isNext ? positionals.slice(1) : positionals
  const waitMs = Number(values.wait) * 1000
  const answers = Number(values['settle-answers'])
  const gapMs = Number(values['settle-gap']) * 1000
  if (extra.length || (isNext ? !Object.hasOwn(NEXT_VALUES, want) : want !== undefined && !Object.hasOwn(VALUES, want)) || !(waitMs > 0) || !Number.isInteger(answers) || answers < 1 || !(gapMs >= 0)) {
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
  leaveOut(config.backend)
  try {
    gitIn(root)('fetch', '--quiet', 'origin', 'main')
  } catch {
    io.out('note    git fetch failed, so this uses the commits this checkout already has')
  }
  goOnPastLimit(isNext ? want === 'back' : want === 'on')
  let live = await readLive(siteUrl)
  if (![live.site.commit, live.backend.commit].some(commit => knowsCommit(root, commit))) live = withDeployed(live, await backendDeployments({ root, env: io.env }))
  if (isNext) return moveNext({ io, root, siteUrl, config, live, want, dryRun: values['dry-run'] === true, waitMs, answers, gapMs })
  if (!want) return show({ io, root, siteUrl, config, live })

  const { known, problem, why, apps, move: { state, detail } } = await readApps({ root, site: siteUrl, live })
  if (!known) io.out(unknownLine(problem))
  if (apps.length) io.out(`note    ${moveLine({ state, detail })}`)
  const refusals = []
  const signed = await signedIn('wrangler', { root, env: io.env, wrangler: config.wrangler })
  const undoes = want === 'on' && ['on', 'split'].includes(state)
  const unread = want === 'on' && !undoes && (!known || !isSettled(state))
  const begun = unread && !signed ? await splitSeen({ root, env: io.env, wrangler: config.wrangler }) : false
  if (begun === null) refusals.push(`Wrangler did not list the secrets, so whether a split has begun is unknown, and without that nothing shows that going back to on is safe`)
  if (begun) io.out(`note    a split has begun, so this goes back to on without checking the addresses first`)
  const isChecked = want === 'split' || (want === 'on' && !undoes && begun === false && !(unread && signed))
  if (isChecked && limitSeen()) throw limitSeen()
  if (isChecked) {
    if (!known) refusals.push(why)
    else if (!apps.length) refusals.push(`the live site ${live.site.commit.slice(0, 7)} has no address for an app: deploy the site first`)
    else if (!siteCanMove(root, live.site.commit)) refusals.push(`the Worker at the live commit ${live.site.commit.slice(0, 7)} does not know ${MOVE}: deploy the site first`)
    else if (want === 'split' && !siteCanSplit(root, live.site.commit)) refusals.push(`the Worker at the live commit ${live.site.commit.slice(0, 7)} does not know the split: deploy the site first`)
    else if (want === 'split' && apps.length < 2) refusals.push(`the live site ${live.site.commit.slice(0, 7)} has an address for ${apps[0].name} alone: deploy the site first`)
    else if (want === 'split' && !siteSaysRule(root, live.site.commit)) refusals.push(`the Worker at the live commit ${live.site.commit.slice(0, 7)} does not tell the server when the split began, so nobody would be signed in: deploy the site first`)
    else if (want === 'split' && !serverKnowsRule(root, live.backend.commit)) refusals.push(`the backend at ${live.backend.commit?.slice(0, 7) ?? 'an unknown commit'} does not know that only a sign-in at ${hostOf(siteUrl)} counts in the split: deploy the backend first`)
    else if (want === 'split' && !serverKnowsFamily(root, live.backend.commit)) refusals.push(`the backend at ${live.backend.commit?.slice(0, 7) ?? 'an unknown commit'} does not know whose browser it is in the split, so whoever signs in now would have to sign in again after the next deploy: deploy the backend first`)
    else if (want === 'split' && !siteKnowsFamily(root, live.site.commit)) refusals.push(`the Worker at the live commit ${live.site.commit.slice(0, 7)} does not pass on at a logout whose browser it is: deploy the site first`)
    else if (want === 'split' && !isSettled(state)) refusals.push(`${moveLine({ state, detail })}. A split now could start at a new time and sign everyone out again. Wait until node ci/ops.mjs move names one state, or run node ci/ops.mjs move on first`)
    else if (want === 'split' && ['never', 'back'].includes(state)) refusals.push(`the split comes after the move, and ${moveLine({ state })}: run node ci/ops.mjs move on first`)
    else for (const result of await smoke({ site: siteUrl, apps, needAt: want, backend: config.backend, version: live.backend.commit, siteVersion: live.site.commit })) if (!result.ok && result.name !== 'move') refusals.push(`${result.name}: ${result.detail}`)
  }
  if (isChecked && limitSeen()) throw limitSeen()
  const seen = want === 'split' && state === 'split' && !signed ? await splitSeen({ root, env: io.env, wrangler: config.wrangler }) : false
  if (seen === null) refusals.push(`Wrangler did not list the secrets, so whether the split already has its time is unknown, and a new one would sign everyone out again`)
  const keepsTime = seen === true
  const since = want === 'split' && seen === false ? await serverTime(config.backend) : null
  if (want === 'split' && seen === false && since === null) refusals.push(`the backend did not say what time it is, and the split starts at the backend's time`)
  const value = VALUES[want]
  const shown = `printf ${value} | npx --yes ${config.wrangler} secret put ${MOVE}, in site/`
  if (since !== null) io.out(`Plan: first ${SINCE}=${since}, ${new Date(since).toISOString()} by the backend's clock. Only a sign-in at ${hostOf(siteUrl)} after that counts, so everyone signs in once more.`)
  if (keepsTime) io.out(`note    the split is already on, so it keeps its time and nobody has to sign in again`)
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
  if (since !== null && !(await step('split-since', 'npx', ['--yes', config.wrangler, 'secret', 'put', SINCE], { cwd: join(root, 'site'), timeout: 5 * MINUTE, input: String(since), shown: `printf ${since} | npx --yes ${config.wrangler} secret put ${SINCE}, in site/` }))) {
    io.out(`Not changed, as far as Wrangler says. See the state with node ci/ops.mjs move`)
    return 1
  }
  if (!(await step('move', 'npx', ['--yes', config.wrangler, 'secret', 'put', MOVE], { cwd: join(root, 'site'), timeout: 5 * MINUTE, input: value, shown }))) {
    io.out(since === null ? 'Not changed, as far as Wrangler says. See the state with node ci/ops.mjs move' : `The split did not start: only its time was stored, which does nothing by itself. Nobody has to sign in again. Run node ci/ops.mjs move split again; it stores a new time`)
    return 1
  }
  io.out(`ok      Cloudflare took ${MOVE}=${value} after ${took()}`)
  const goBack = undoes || begun ? '' : BACK[want]
  const unconfirmed = why => `Cloudflare took ${MOVE}=${value}, but whether the move is ${want} is not confirmed: ${why}. See the state with node ci/ops.mjs move.${goBack}`
  let isDone = false
  const atLimit = error => storedAtLimit({ io, error, stored: `${since === null ? '' : `${SINCE}=${since} and `}${MOVE}=${value}`, claim: `the move is ${want}`, isSettled: isDone, goBack })
  if (limitSeen()) return atLimit(limitSeen())
  goOnPastLimit(false)
  if (!known && !apps.length) {
    io.out(unconfirmed(`${problem}, and the newest commit this checkout has does not name the other addresses`))
    return 1
  }
  try {
    isDone = await settleMove({ io, site: siteUrl, apps, want: value, waitMs, answers, gapMs })
    if (!isDone) {
      io.out(unconfirmed(`after ${took()} the answers of ${hostOf(siteUrl)} still disagree or cannot be read`))
      return 1
    }
    const { failed } = await smokeLive({ io, root, siteUrl, backend: config.backend, fallback: live.site.commit, move: apps.length ? value : null, needAt: want === 'off' ? null : want })
    io.out(failed ? `The move is ${want} after ${took()}, but the smoke check failed.${goBack}` : `The move is ${want}. It took ${took()}.`)
    return failed ? 1 : 0
  } catch (error) {
    if (!(error instanceof DailyLimit)) throw error
    return atLimit(error)
  }
}
