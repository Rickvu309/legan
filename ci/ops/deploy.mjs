import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { addressesAt, asSwitched, hostOf, isNeeded, nextLine, placesOf, sendsTo, untilOf } from './release/address.mjs'
import { DEFAULT_SITE, MINUTE, RAILWAY_TARGET, ask, logFolder, readLive, signedIn, siteConfig } from './release/platform.mjs'
import { backupProblem } from './release/schema.mjs'
import { addressLines, deployLine, describePart, gitIn, readState, repositoryRoot } from './release/state.mjs'
import { SETTLE, settleSite } from './release/settle.mjs'
import { backendSaves, releaseSteps, smokeCommand, smokeLive } from './release/steps.mjs'

export const summary = 'Put origin/main live: the site, the backend or both, in the safe order, then run the smoke check. --dry-run prints the plan.'
const USAGE = 'Usage: node ci/ops.mjs deploy [--commit <sha>] [--site] [--backend] [--dry-run] [--backup-taken <dump name>] [--site-url <origin>] [--wait <seconds>] [--poll <seconds>] [--settle-answers <n>] [--settle-gap <seconds>] [--settle-files <n>]'
const SHOWN = 8
function judgedLines(judged) {
  if (!judged) return []
  const list = files => files.slice(0, SHOWN).join(' ') + (files.length > SHOWN ? ` and ${files.length - SHOWN} more` : '')
  return [
    ...(judged.runtime.length ? [`  runtime      ${judged.runtime.length}: ${list(judged.runtime)}`] : []),
    ...(judged.other.length ? [`  not runtime  ${judged.other.length}: ${list(judged.other)}`] : []),
  ]
}

export async function run(argv, io, { now = Date.now, settleClock = () => ({}) } = {}) {
  let values
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        commit: { type: 'string' }, site: { type: 'boolean' }, backend: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'backup-taken': { type: 'string' },
        'site-url': { type: 'string', default: DEFAULT_SITE }, wait: { type: 'string', default: '600' }, poll: { type: 'string', default: '5' },
        'settle-answers': { type: 'string', default: String(SETTLE.answers) }, 'settle-gap': { type: 'string', default: String(SETTLE.gapSeconds) }, 'settle-files': { type: 'string', default: String(SETTLE.files) },
      },
    }))
  } catch {
    io.err(USAGE)
    return 2
  }
  const waitMs = Number(values.wait) * 1000
  const pollMs = Number(values.poll) * 1000
  const settle = { answers: Number(values['settle-answers']), gapMs: Number(values['settle-gap']) * 1000, files: Number(values['settle-files']) }
  if (!(waitMs > 0) || !(pollMs > 0) || !Number.isInteger(settle.answers) || settle.answers < 1 || !(settle.gapMs >= 0) || !Number.isInteger(settle.files) || settle.files < 0) {
    io.err(USAGE)
    return 2
  }
  const dryRun = values['dry-run'] === true
  const siteUrl = values['site-url']
  const root = repositoryRoot(io.cwd)
  if (!root) {
    io.err('Run this inside a checkout of rickvu309/legan.')
    return 2
  }
  const git = gitIn(root)
  const contains = (newer, older) => {
    try {
      git('merge-base', '--is-ancestor', older, newer)
      return true
    } catch {
      return false
    }
  }
  const env = io.env
  let config, state
  try {
    config = siteConfig(root)
    state = await readState({ root, env, site: siteUrl, commit: values.commit ?? null })
  } catch (error) {
    io.err(`Could not read the release: ${error.stderr?.trim() || error.message}`)
    return 2
  }
  if (state.problem) {
    io.out(`refuse  ${state.problem}`)
    io.out('Not deployed: 1 check refused.')
    return 1
  }
  const sha = state.target
  const label = values.commit ? sha.slice(0, 7) : 'origin/main'
  if (values.commit) io.out(`origin/main  ${state.main.slice(0, 7)}`)
  io.out(`${values.commit ? 'commit      ' : 'origin/main '} ${sha.slice(0, 7)}, ${state.ci.text}`)
  io.out(`site         ${describePart(state.site)}`)
  io.out(`backend      ${describePart(state.backend)}`)
  for (const line of addressLines(state)) io.out(line)
  for (const line of judgedLines(state.backend.judged)) io.out(line)

  const asked = values.site || values.backend ? ['site', 'backend'].filter(part => values[part]) : ['site', 'backend']
  const rollbacks = values.site || values.backend ? asked.filter(part => state[part].newer) : []
  for (const part of rollbacks) io.out(`refuse  the ${part} already runs ${state[part].commit.slice(0, 7)}, newer than ${sha.slice(0, 7)}: deploy never rolls back. Roll back with node ci/ops.mjs rollback --to ${sha} --${part}`)
  if (rollbacks.length) {
    io.out(`Not deployed: ${rollbacks.length} check${rollbacks.length === 1 ? '' : 's'} refused.`)
    return 1
  }
  const forced = part => values[part] === true && state[part].commit !== sha && !state[part].newer
  const parts = asked.filter(part => state[part].needs || forced(part))
  for (const part of parts.filter(part => !state[part].needs)) io.out(`note    --${part} deploys the ${part} although nothing it runs changed`)
  if (!parts.length) {
    const behind = asked.filter(part => state[part].behind)
    io.out(behind.length
      ? `Nothing to deploy: nothing the ${asked.join(' or the ')} runs changed since ${asked.length === 1 ? 'its live commit' : 'their live commits'}. ${asked.length === 1 ? `--${asked[0]} deploys it` : '--site or --backend deploys one'} anyway.`
      : `Nothing to deploy: ${asked.join(' and ')} already serve${asked.length === 1 ? 's' : ''} ${label}${asked.some(part => state[part].newer) ? ' or newer' : ''}.`)
    return 0
  }
  const runnerFile = join(root, 'runner/package.json')
  const runnerVersion = state.site.runnerChanged !== false && existsSync(runnerFile) ? JSON.parse(readFileSync(runnerFile, 'utf8')).version : null
  const runnerFirst = parts.length === 2 && (state.site.runnerChanged !== false || state.backend.runnerChanged !== false)
  const order = parts.length === 2 && !runnerFirst ? ['backend', 'site'] : parts.length === 2 ? ['site', 'backend'] : parts

  for (const part of order) {
    const from = state[part].rolledBackFrom
    if (!from) continue
    const past = from === sha ? ', the commit it was rolled back from' : contains(sha, from) ? ', which includes that commit again' : ', which does not include that commit yet'
    io.out(`note    the ${part} was rolled back from ${from.slice(0, 7)}; this deploy moves it forward to ${sha.slice(0, 7)}${past}`)
  }
  const refusals = []
  const setup = []
  if (git('status', '--porcelain')) refusals.push('the checkout has uncommitted or untracked files')
  if (git('rev-parse', 'HEAD') !== sha) refusals.push(values.commit ? `HEAD is not ${sha.slice(0, 7)}: run git switch --detach ${sha}` : `HEAD is not origin/main ${sha.slice(0, 7)}: run git switch main && git pull --ff-only`)
  if (state.ci.setup) setup.push(`ci state of ${label} is ${state.ci.text}`)
  else if (!state.ci.green) refusals.push(`ci is not green for ${sha.slice(0, 7)}: ${state.ci.text}.${state.green && state.green !== sha ? ` Newest green is ${state.green.slice(0, 7)}: ${deployLine(state.green)}` : ''}`)
  if (parts.includes('backend') && !parts.includes('site') && state.site.needs && state.backend.runnerChanged !== false) {
    refusals.push('the runner changed and the Worker does not serve origin/main yet: publish the site first, or run without --backend to do both in order')
  }
  if (parts.includes('backend') && state.backend.migrations?.length !== 0) {
    const problem = backupProblem(values['backup-taken'], now(), 'the backend release adds a migration')
    if (problem) refusals.push(problem)
  }
  for (const [tool, wanted] of [['railway', parts.includes('backend')], ['wrangler', parts.includes('site')], ['bun', parts.includes('site')]]) {
    if (!wanted) continue
    const problem = await signedIn(tool, { root, env, wrangler: config.wrangler })
    if (problem) setup.push(problem)
  }

  const apps = parts.includes('site') ? asSwitched(addressesAt(root, sha), state.next) : state.apps
  const [main] = addressesAt(root, sha)
  if (main && state.next.next === main.address && state.next.state !== 'on') refusals.push(`the product list at ${sha.slice(0, 7)} names ${hostOf(main.address)} as the address of ${main.name}, and ${nextLine(state.next)}. Run node ci/ops.mjs move next on first, then this again`)
  const { state: moved } = state.move
  const places = placesOf(apps).map(place => {
    const target = sendsTo(place, apps, moved)
    return { origin: place.address, needed: isNeeded(place, moved), until: untilOf(place), sendsTo: target, pages: target ? `${place.address}/` : `${place.address}/ and ${place.address}/login` }
  })
  const steps = {
    backend: [
      `railway variable set LEGAN_VERSION=${sha} ${RAILWAY_TARGET.join(' ')} --skip-deploys`,
      `railway up server --path-as-root ${RAILWAY_TARGET.join(' ')} --detach --message ${sha}`,
      `wait until ${siteUrl}/api/health answers version ${sha.slice(0, 7)}, then check that the backend accepts changes from ${[siteUrl, ...places.map(place => place.origin)].map(hostOf).join(' and ')}`,
    ],
    site: [
      'bun install --frozen-lockfile --cwd app', 'bun install --frozen-lockfile --cwd site', 'bun run --cwd site deploy',
      `wait until ${siteUrl}/version.json answers commit ${sha.slice(0, 7)}, ${siteUrl}/ loads and ${settle.files} new hashed files answer 200, on ${settle.answers} checks in a row ${settle.gapMs / 1000}s apart`,
      ...places.map(app => `at the same time wait the same way for ${app.origin}/version.json, ${app.pages}, for at most ${waitMs / 1000}s${app.needed ? '' : '; nobody is sent there yet, so the deploy goes on without it'}`),
      ...(runnerVersion ? [`wait until ${siteUrl}/runner/manifest.json answers version ${runnerVersion} from runner/package.json`] : []),
    ],
  }
  io.out(`Plan: ${order.join(', then ')}${parts.length === 2 ? (runnerFirst ? ' (the runner changed, so the Worker goes first)' : ' (the runner did not change, so the backend goes first)') : ''}.`)
  for (const part of order) for (const step of steps[part]) io.out(`  ${part.padEnd(7)}  ${step}`)
  io.out(`  smoke    ${smokeCommand({ siteUrl, apps, backend: config.backend })}`)
  for (const line of setup) io.out(`refuse  ${line}`)
  for (const line of refusals) io.out(`refuse  ${line}`)
  if (setup.length || refusals.length) {
    io.out(`Not deployed: ${setup.length + refusals.length} check${setup.length + refusals.length === 1 ? '' : 's'} refused.`)
    return setup.length ? 2 : 1
  }
  if (dryRun) {
    io.out('Dry run: nothing was changed.')
    return 0
  }

  const logs = logFolder()
  const { step, carried, waitFor } = releaseSteps({ io, env, root, logs, waitMs, pollMs })
  const settleAll = async () => {
    const [main, ...others] = await Promise.all([
      settleSite({ io, siteUrl, sha, waitMs, ...settle, ...settleClock() }),
      ...places.map(({ origin, needed, until, sendsTo }) => settleSite({ io, siteUrl: origin, name: hostOf(origin), app: true, sendsTo, until, needed, sha, waitMs, ...settle, ...settleClock() })),
    ])
    return main.ok && others.every((other, i) => other.ok || !places[i].needed)
  }
  const back = part => `Next, unless you can fix the cause at once: node ci/ops.mjs rollback --previous${part ? ` --${part}` : ''}`
  const deploy = {
    backend: async () =>
      (await step('backend-version', 'railway', ['variable', 'set', `LEGAN_VERSION=${sha}`, ...RAILWAY_TARGET, '--skip-deploys'], { timeout: 2 * MINUTE })) &&
      (await step('backend-up', 'railway', ['up', 'server', '--path-as-root', ...RAILWAY_TARGET, '--detach', '--message', sha], { timeout: 15 * MINUTE })) &&
      (await waitFor(`the backend answers ${sha.slice(0, 7)}`, async () => (await readLive(siteUrl)).backend.commit === sha)) &&
      (await backendSaves({ io, root, siteUrl })),
    site: async () =>
      (await step('app-install', 'bun', ['install', '--frozen-lockfile', '--cwd', 'app'], { timeout: 15 * MINUTE })) &&
      (await step('site-install', 'bun', ['install', '--frozen-lockfile', '--cwd', 'site'], { timeout: 15 * MINUTE })) &&
      (await step('site-deploy', 'bun', ['run', '--cwd', 'site', 'deploy'], { timeout: 30 * MINUTE })) &&
      carried(join(logs, 'site-deploy.log')) &&
      (await settleAll()) &&
      (!runnerVersion || (await waitFor(`the site serves runner ${runnerVersion}`, async () => (await ask(siteUrl, '/runner/manifest.json')).json?.version === runnerVersion))),
  }
  for (const part of order) {
    if (!(await deploy[part]())) {
      io.out(`Deploy failed at the ${part}. Logs are in ${logs}.`)
      const live = await readLive(siteUrl)
      if (live[part].commit === sha) io.out(back(part))
      return 1
    }
  }

  const { failed, refused } = await smokeLive({ io, root, siteUrl, backend: config.backend, fallback: sha })
  io.out(`Logs are in ${logs}.`)
  io.out(failed ? `Deployed ${order.join(' and ')} at ${sha.slice(0, 7)}, but the smoke check failed.` : `Deployed ${order.join(' and ')} at ${sha.slice(0, 7)}.`)
  if (refused) io.out(back(order.length === 1 ? order[0] : null))
  return failed ? 1 : 0
}
