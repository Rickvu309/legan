import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { smoke } from '../smoke.mjs'
import { DEFAULT_SITE, MINUTE, RAILWAY_TARGET, ask, logFolder, pageLoads, readLive, runProgram, signedIn, siteConfig, sleep } from './release/platform.mjs'
import { deployLine, describePart, gitIn, readState, repositoryRoot } from './release/state.mjs'

export const summary = 'Put origin/main live: the site, the backend or both, in the safe order, then run the smoke check. --dry-run prints the plan.'
const USAGE = 'Usage: node ci/ops.mjs deploy [--commit <sha>] [--site] [--backend] [--dry-run] [--backup-taken <dump name>] [--site-url <origin>] [--wait <seconds>] [--poll <seconds>]'
const DUMP = /^legan-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z\.dump$/
const BACKUP_FRESH_MS = 24 * 60 * MINUTE

function backupProblem(name, now) {
  if (!name) return 'the backend release adds a migration: take one with node ci/ops.mjs backup db, then pass --backup-taken <the dump name it printed>'
  const m = name.match(DUMP)
  if (!m) return `--backup-taken ${name} is not a dump name like legan-20261218T090000Z.dump`
  const taken = Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6])
  if (taken > now + 5 * MINUTE) return `--backup-taken ${name} is in the future`
  if (now - taken > BACKUP_FRESH_MS) return `--backup-taken ${name} is more than 24 hours old: take a new backup`
  return null
}

export async function run(argv, io, { now = Date.now } = {}) {
  let values
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        commit: { type: 'string' }, site: { type: 'boolean' }, backend: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'backup-taken': { type: 'string' },
        'site-url': { type: 'string', default: DEFAULT_SITE }, wait: { type: 'string', default: '600' }, poll: { type: 'string', default: '5' },
      },
    }))
  } catch {
    io.err(USAGE)
    return 2
  }
  const waitMs = Number(values.wait) * 1000
  const pollMs = Number(values.poll) * 1000
  if (!(waitMs > 0) || !(pollMs > 0)) {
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

  const asked = values.site || values.backend ? ['site', 'backend'].filter(part => values[part]) : ['site', 'backend']
  const rollbacks = values.site || values.backend ? asked.filter(part => state[part].newer) : []
  for (const part of rollbacks) io.out(`refuse  the ${part} already runs ${state[part].commit.slice(0, 7)}, newer than ${sha.slice(0, 7)}: deploy never rolls back. node ci/ops.mjs rollback will (not built yet); until then follow section 3 of docs/LEGAN-DEPLOY.md`)
  if (rollbacks.length) {
    io.out(`Not deployed: ${rollbacks.length} check${rollbacks.length === 1 ? '' : 's'} refused.`)
    return 1
  }
  const parts = asked.filter(part => state[part].needs)
  if (!parts.length) {
    io.out(`Nothing to deploy: ${asked.join(' and ')} already serve${asked.length === 1 ? 's' : ''} ${label}${asked.some(part => state[part].newer) ? ' or newer' : ''}.`)
    return 0
  }
  const runnerFile = join(root, 'runner/package.json')
  const runnerVersion = state.site.runnerChanged !== false && existsSync(runnerFile) ? JSON.parse(readFileSync(runnerFile, 'utf8')).version : null
  const runnerFirst = parts.length === 2 && (state.site.runnerChanged !== false || state.backend.runnerChanged !== false)
  const order = parts.length === 2 && !runnerFirst ? ['backend', 'site'] : parts.length === 2 ? ['site', 'backend'] : parts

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
    const problem = backupProblem(values['backup-taken'], now())
    if (problem) refusals.push(problem)
  }
  for (const [tool, wanted] of [['railway', parts.includes('backend')], ['wrangler', parts.includes('site')]]) {
    if (!wanted) continue
    const problem = await signedIn(tool, { root, env, wrangler: config.wrangler })
    if (problem) setup.push(problem)
  }

  const steps = {
    backend: [
      `railway variable set LEGAN_VERSION=${sha} ${RAILWAY_TARGET.join(' ')} --skip-deploys`,
      `railway up server --path-as-root ${RAILWAY_TARGET.join(' ')} --detach --message ${sha}`,
      `wait until ${siteUrl}/api/health answers version ${sha.slice(0, 7)}`,
    ],
    site: [
      'npm ci --prefix app', 'npm ci --prefix site', 'npm --prefix site run deploy',
      `wait until ${siteUrl}/version.json answers commit ${sha.slice(0, 7)} and ${siteUrl}/ loads`,
      ...(runnerVersion ? [`wait until ${siteUrl}/runner/manifest.json answers version ${runnerVersion} from runner/package.json`] : []),
    ],
  }
  io.out(`Plan: ${order.join(', then ')}${parts.length === 2 ? (runnerFirst ? ' (the runner changed, so the Worker goes first)' : ' (the runner did not change, so the backend goes first)') : ''}.`)
  for (const part of order) for (const step of steps[part]) io.out(`  ${part.padEnd(7)}  ${step}`)
  io.out(`  smoke    node ci/smoke.mjs ${siteUrl} --backend ${config.backend} --version <backend commit> --site-version <site commit>`)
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
  const step = async (name, command, args, { cwd = root, timeout }) => {
    const log = join(logs, `${name}.log`)
    io.out(`run     ${[command, ...args].join(' ')}`)
    const r = await runProgram(command, args, { cwd, env, timeout, log })
    if (r.code === 0) return true
    io.out(`failed  ${command} ${args[0]} ${r.reason ?? `exited ${r.code}`}, its output is in ${log}`)
    return false
  }
  const carried = log => {
    const lines = readFileSync(log, 'utf8').split('\n').filter(line => /^(Carried \d+ files|Could not read the live release)/.test(line))
    for (const line of lines) io.out(`ok      ${line}`)
    if (!lines.length) io.out(`note    the site deploy printed no Carried line, its output is in ${log}`)
    return true
  }
  const waitFor = async (label, ready) => {
    const start = Date.now()
    while (Date.now() - start < waitMs) {
      if (await ready()) {
        io.out(`ok      ${label} after ${Math.round((Date.now() - start) / 1000)}s`)
        return true
      }
      await sleep(pollMs)
    }
    io.out(`failed  ${label}: not within ${Math.round(waitMs / 1000)}s`)
    return false
  }
  const deploy = {
    backend: async () =>
      (await step('backend-version', 'railway', ['variable', 'set', `LEGAN_VERSION=${sha}`, ...RAILWAY_TARGET, '--skip-deploys'], { timeout: 2 * MINUTE })) &&
      (await step('backend-up', 'railway', ['up', 'server', '--path-as-root', ...RAILWAY_TARGET, '--detach', '--message', sha], { timeout: 15 * MINUTE })) &&
      (await waitFor(`the backend answers ${sha.slice(0, 7)}`, async () => (await readLive(siteUrl)).backend.commit === sha)),
    site: async () =>
      (await step('app-install', 'npm', ['ci', '--prefix', 'app'], { timeout: 15 * MINUTE })) &&
      (await step('site-install', 'npm', ['ci', '--prefix', 'site'], { timeout: 15 * MINUTE })) &&
      (await step('site-deploy', 'npm', ['--prefix', 'site', 'run', 'deploy'], { timeout: 30 * MINUTE })) &&
      carried(join(logs, 'site-deploy.log')) &&
      (await waitFor(`the site serves ${sha.slice(0, 7)} and its page loads`, async () => {
        const { site } = await readLive(siteUrl)
        return site.commit === sha && !site.dirty && (await pageLoads(siteUrl))
      })) &&
      (!runnerVersion || (await waitFor(`the site serves runner ${runnerVersion}`, async () => (await ask(siteUrl, '/runner/manifest.json')).json?.version === runnerVersion))),
  }
  for (const part of order) {
    if (!(await deploy[part]())) {
      io.out(`Deploy failed at the ${part}. Logs are in ${logs}.`)
      return 1
    }
  }

  const live = await readLive(siteUrl)
  const results = await smoke({ site: siteUrl, backend: config.backend, version: live.backend.commit ?? sha, siteVersion: live.site.commit ?? sha })
  for (const r of results.filter(r => !r.ok)) io.out(`fail    smoke ${r.name}: ${r.detail}`)
  const failed = results.filter(r => !r.ok).length
  io.out(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`)
  io.out(`Logs are in ${logs}.`)
  io.out(failed ? `Deployed ${order.join(' and ')} at ${sha.slice(0, 7)}, but the smoke check failed.` : `Deployed ${order.join(' and ')} at ${sha.slice(0, 7)}.`)
  return failed ? 1 : 0
}
