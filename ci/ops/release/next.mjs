import { join } from 'node:path'
import { smoke } from '../../smoke.mjs'
import { NEXT, addressesAt, backendLists, hostOf, isNextSettled, isSplit, keptProblem, moveLine, nextLine, nextOnce, placesOf, readApps, readPlace, settle, siteCanSwitch, unknownLine } from './address.mjs'
import { DailyLimit, goOnPastLimit, limitSeen, storedAtLimit } from './budget.mjs'
import { MINUTE, ask, logFolder, signedIn } from './platform.mjs'
import { releaseSteps, smokeLive } from './steps.mjs'

const short = commit => commit?.slice(0, 7) ?? 'an unknown commit'
const BACK = 'Go back with node ci/ops.mjs move next back'
export const NEXT_VALUES = { ready: 'back', on: 'on', back: 'back' }

async function openProblems({ root, siteUrl, live, state }) {
  const { apps, listed, next, move } = state
  const places = placesOf(apps)
  const place = places.find(one => one.address === next.next)
  const refusals = []
  if (!isSplit(move.state)) refusals.push(`the next address is for the split, and ${moveLine(move)}: run node ci/ops.mjs move split first`)
  if (!isNextSettled(next.state)) refusals.push(`${nextLine(next)}. Wait until node ci/ops.mjs move names one state`)
  if (!siteCanSwitch(root, live.site.commit)) refusals.push(`the Worker at the live commit ${short(live.site.commit)} does not know ${NEXT}: deploy the site first`)
  if (!live.backend.commit || !backendLists(root, live.backend.commit, place.address)) refusals.push(`the product list of the backend at ${short(live.backend.commit)} lacks ${place.address}, so nobody could save there: deploy the backend first`)
  const ours = [siteUrl, ...places.map(one => one.address)].filter(address => address !== place.address)
  const [seen, kept] = await Promise.all([
    readPlace({ site: siteUrl, apps, place, state: move.state, version: live.backend.commit, siteVersion: live.site.commit }),
    ask(place.address, '/kept'),
  ])
  const problem = keptProblem(kept, ours)
  for (const line of [...seen.problems, seen.redirects, problem].filter(Boolean)) refusals.push(`${hostOf(place.address)}: ${line}`)
  for (const result of await smoke({ site: siteUrl, apps: listed, version: live.backend.commit, siteVersion: live.site.commit })) {
    if (!result.ok && !['move', 'next address', place.name].includes(result.name)) refusals.push(`${result.name}: ${result.detail}`)
  }
  return refusals
}

export async function moveNext({ io, root, siteUrl, config, live, want, dryRun, waitMs, answers, gapMs }) {
  const state = await readApps({ root, site: siteUrl, live })
  const { known, problem, why, listed, next } = state
  if (!known) io.out(unknownLine(problem))
  if (next.state !== 'none') io.out(`note    ${nextLine(next)}`)
  const refusals = []
  const value = NEXT_VALUES[want]
  const opens = want !== 'back'
  const [main] = listed
  const backend = live.backend.commit ? addressesAt(root, live.backend.commit)[0] : null
  if (opens && !known) refusals.push(why)
  if (next.state === 'none') refusals.push(!opens && main?.old.length
    ? `the product list of the live site ${short(live.site.commit)} names ${hostOf(main.address)} as the address of ${main.name}, so the switch changes nothing. Roll that release back first, then this again`
    : `the live site ${short(live.site.commit)} has no next address${main ? `, and ${hostOf(main.address)} is the address of ${main.name}` : ''}: deploy the site first if it is older than the switch`)
  else if (!opens && backend && backend.address === next.next) refusals.push(`the product list of the backend ${short(live.backend.commit)} names ${hostOf(next.next)} as the address of ${main.name}, so its links lead there. Roll that release back first, then this again`)
  else if (want === 'ready' && next.state === 'on') refusals.push(`${nextLine(next)}. To go back, run node ci/ops.mjs move next back`)
  else if (opens && known) refusals.push(...await openProblems({ root, siteUrl, live, state }))
  if (want === 'on' && next.state === 'never') io.out(`note    a tab that is open now does not know ${hostOf(next.next)}, so logging out there leaves the text typed at ${hostOf(next.next)} in the browser. Run node ci/ops.mjs move next ready at least twelve hours before this`)
  const signed = await signedIn('wrangler', { root, env: io.env, wrangler: config.wrangler })
  const shown = `printf ${value} | npx --yes ${config.wrangler} secret put ${NEXT}, in site/`
  io.out(`Plan: ${shown}. Same code and files, no build. Then wait for ${answers} answers in a row ${gapMs / 1000}s apart and run the smoke check.${want === 'on' ? ` ${BACK}.` : ''}`)
  for (const line of [...(signed ? [signed] : []), ...refusals]) io.out(`refuse  ${line}`)
  if (signed || refusals.length) {
    io.out('Not changed.')
    return signed ? 2 : 1
  }
  if (dryRun) {
    io.out('Dry run: nothing was changed.')
    return 0
  }

  const start = Date.now()
  const took = () => `${Math.round((Date.now() - start) / 1000)}s`
  const { step } = releaseSteps({ io, env: io.env, root, logs: logFolder(), waitMs, pollMs: gapMs })
  if (!(await step('next-address', 'npx', ['--yes', config.wrangler, 'secret', 'put', NEXT], { cwd: join(root, 'site'), timeout: 5 * MINUTE, input: value, shown }))) {
    io.out('Not changed, as far as Wrangler says. See the state with node ci/ops.mjs move')
    return 1
  }
  io.out(`ok      Cloudflare took ${NEXT}=${value} after ${took()}`)
  const undo = want === 'on' ? ` ${BACK}` : ''
  let isDone = false
  const done = nextLine({ state: value, next: main.next, from: main.address })
  const atLimit = error => storedAtLimit({ io, error, stored: `${NEXT}=${value}`, claim: done.replace(/^next address: /, ''), isSettled: isDone, goBack: undo && `${undo}.` })
  if (limitSeen()) return atLimit(limitSeen())
  goOnPastLimit(false)
  try {
    isDone = await settle({ io, site: main.address, label: `next address ${value}`, want: value, look: async () => (await nextOnce(main)).state, waitMs, answers, gapMs })
    if (!isDone) {
      io.out(`Cloudflare took ${NEXT}=${value}, but whether every answer says so is not confirmed after ${took()}. See the state with node ci/ops.mjs move.${undo}`)
      return 1
    }
    const { failed } = await smokeLive({ io, root, siteUrl, backend: config.backend, fallback: live.site.commit })
    io.out(failed ? `${done} after ${took()}, but the smoke check failed.${undo}` : `${done}. It took ${took()}.`)
    return failed ? 1 : 0
  } catch (error) {
    if (!(error instanceof DailyLimit)) throw error
    return atLimit(error)
  }
}
