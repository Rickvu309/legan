import { installAssets } from './release/assets.mjs'
import { ACCEPT_SHARING, checkSharing, stillOneMember } from './release/sharing.mjs'
import { checkRunner } from './release/runner-list.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { STORE_HELP, keepBuild, sizeOf, storeOf } from '../../site/scripts/carry.mjs'
import { NEXT, addressesAt, answerOf, asSwitched, backendLists, hostOf, isNeeded, isOpenAt, isSplit, nextLine, pageProblem, placesOf, readSaves, readyBefore, sendsTo, siteCanSwitch, untilOf } from './release/address.mjs'
import { DailyLimit, leaveOut, logPastBudget, tooLittleLeft, usedLine, usedToday, withinBudget } from './release/budget.mjs'
import { DEFAULT_SITE, MINUTE, RAILWAY_TARGET, ask, logFolder, readLive, signedIn, siteConfig } from './release/platform.mjs'
import { backupProblem } from './release/schema.mjs'
import { secretSeen } from './release/sign-in.mjs'
import { addressLines, deployLine, describePart, gitIn, readState, repositoryRoot } from './release/state.mjs'
import { SETTLE, settleSite } from './release/settle.mjs'
import { backendAnswers, backendSaves, releaseSteps, smokeCommand, smokeLive } from './release/steps.mjs'

export const summary = 'Put origin/main live: the site, the backend or both, in the safe order, then run the smoke check. --dry-run prints the plan.'
const USAGE = `Usage: node ci/ops.mjs deploy [--commit <sha>] [--site] [--backend] [--dry-run] [--backup-taken <dump name>] [--site-url <origin>] [--wait <seconds>] [--poll <seconds>] [--settle-answers <n>] [--settle-gap <seconds>] [--settle-files <n>] [--past-budget] [--${ACCEPT_SHARING}]\n` + STORE_HELP
const SHOWN = 8
function judgedLines(judged) {
  if (!judged) return []
  const list = files => files.slice(0, SHOWN).join(' ') + (files.length > SHOWN ? ` and ${files.length - SHOWN} more` : '')
  return [
    ...(judged.runtime.length ? [`  runtime      ${judged.runtime.length}: ${list(judged.runtime)}`] : []),
    ...(judged.other.length ? [`  not runtime  ${judged.other.length}: ${list(judged.other)}`] : []),
  ]
}

export const run = withinBudget(deployAll)

async function deployAll(argv, io, { now = Date.now, settleClock = () => ({}), cloudflare } = {}) {
  let values
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        commit: { type: 'string' }, site: { type: 'boolean' }, backend: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'backup-taken': { type: 'string' }, 'past-budget': { type: 'boolean' }, [ACCEPT_SHARING]: { type: 'boolean' },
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
  let config, state, today
  try {
    config = siteConfig(root)
    leaveOut(config.backend)
    keepBuild({ dist: join(root, 'site/dist'), store: storeOf(env) })
    today = await usedToday({ root, env, wrangler: config.wrangler, now: now(), api: cloudflare })
    io.out(`requests     ${usedLine(today)}`)
    state = await readState({ root, env, site: siteUrl, commit: values.commit ?? null, look: { samples: 1, open: false } })
  } catch (error) {
    if (error instanceof DailyLimit) throw error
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
  const forced = part => values[part] === true && state[part].commit !== sha && !state[part].newer
  const parts = asked.filter(part => state[part].needs || forced(part))
  const refusals = rollbacks.map(part => `the ${part} already runs ${state[part].commit.slice(0, 7)}, newer than ${sha.slice(0, 7)}: deploy never rolls back. Roll back with node ci/ops.mjs rollback --to ${sha} --${part}`)
  const selected = [...parts, ...rollbacks]
  const isUncertain = [state.site, state.backend].some(part => part.behind === null || part.rolledBackFrom)
  if (selected.length && isUncertain && !stillOneMember(root, git, state.live)) {
    await checkSharing({ targets: selected.map(name => ({ name, target: sha })), option: '--commit', io, git, values, refusals })
  }
  if (refusals.length) {
    for (const line of refusals) io.out(`refuse  ${line}`)
    io.out(`Not deployed: ${refusals.length} check${refusals.length === 1 ? '' : 's'} refused.`)
    return 1
  }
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
  const setup = []
  if (git('status', '--porcelain')) refusals.push('the checkout has uncommitted or untracked files')
  if (git('rev-parse', 'HEAD') !== sha) refusals.push(values.commit ? `HEAD is not ${sha.slice(0, 7)}: run git switch --detach ${sha}` : `HEAD is not origin/main ${sha.slice(0, 7)}: run git switch main && git pull --ff-only`)
  if (state.ci.setup) setup.push(`ci state of ${label} is ${state.ci.text}`)
  else if (!state.ci.green) refusals.push(`ci is not green for ${sha.slice(0, 7)}: ${state.ci.text}.${state.green && state.green !== sha ? ` Newest green is ${state.green.slice(0, 7)}: ${deployLine(state.green)}` : ''}`)
  if (parts.includes('site') && !refusals.length && !setup.length) await checkRunner(root, sha, env, dryRun, refusals, io.out)
  const [main] = addressesAt(root, sha)
  const readable = part => state[part].known && addressesAt(root, state[part].commit)[0]
  const was = readable('site') || readable('backend')
  const isUnread = !was && main?.old.length > 0
  const isSentBack = parts.includes('backend') && !parts.includes('site') && state.site.needs && state.backend.runnerChanged !== false
  const bringsSwitch = parts.includes('site') && main?.next && siteCanSwitch(root, sha) && !(state.site.known && siteCanSwitch(root, state.site.commit))
  const isAhead = main?.next && siteCanSwitch(root, sha) && !(state.site.known && !siteCanSwitch(root, state.site.commit)) && !backendLists(root, state.backend.commit, main.next)
  const stored = bringsSwitch || isAhead ? await secretSeen(NEXT, { root, env, wrangler: config.wrangler }) : false
  const mayLead = isAhead && stored !== false
  const forgets = state.backend.known ? `the live backend ${state.backend.commit.slice(0, 7)} does not know` : `the live backend's commit cannot be read, so it may not know`
  const later = 'If the runner changed, computers look for its new version until the site is deployed too'
  if (parts.includes('backend') && !parts.includes('site') && isUnread) io.out(`note    neither live commit can be read, so the backend goes first: nobody can sign in when the site alone names ${hostOf(main.address)}. ${later}`)
  else if (isSentBack && mayLead) io.out(`note    ${forgets} ${hostOf(main.next)}, and the site may send people there, so the backend goes first. ${later}`)
  else if (isSentBack) {
    refusals.push('the runner changed and the Worker does not serve origin/main yet: publish the site first, or run without --backend to do both in order')
  }
  const isPastBudget = Boolean(tooLittleLeft(today))
  if (isPastBudget && !values['past-budget']) refusals.push(tooLittleLeft(today))
  if (parts.includes('backend') && state.backend.migrations?.length !== 0) {
    const problem = backupProblem(values['backup-taken'], now(), 'the backend release adds a migration')
    if (problem) refusals.push(problem)
  }
  for (const [tool, wanted] of [['railway', parts.includes('backend')], ['wrangler', parts.includes('site')], ['bun', parts.includes('site') && !env.LEGAN_PREBUILT]]) {
    if (!wanted) continue
    const problem = await signedIn(tool, { root, env, wrangler: config.wrangler })
    if (problem) setup.push(problem)
  }

  const apps = parts.includes('site') ? asSwitched(addressesAt(root, sha), state.next) : state.apps
  const isSwitched = state.site.known && state.next.next === main?.address && state.next.state === 'on'
  const isNewMain = main && was && main.address !== was.address
  const both = `Put one commit live on the site and the backend first, whose list has it as the next address: node ci/ops.mjs deploy --commit <that commit>`
  if (isNewMain && !isSwitched) {
    const why = !state.site.known ? `the live site's commit cannot be read, so whether people are sent there is unknown. Try again when ${siteUrl}/version.json answers; if it stays so`
      : was.next === main.address ? null : `the live site ${state.site.commit.slice(0, 7)} does not know that address yet`
    refusals.push(`the product list at ${sha.slice(0, 7)} names ${hostOf(main.address)} as the address of ${main.name}, and ${why ? `${why}. ${both}. Then run node ci/ops.mjs move next on, then this again` : `${nextLine(state.next)}. Run node ci/ops.mjs move next on first, then this again`}`)
  }
  if (order[0] === 'site' && (isNewMain || isUnread) && !backendLists(root, state.backend.commit, main.address)) {
    refusals.push(`${state.backend.known ? `the live backend ${state.backend.commit.slice(0, 7)} does not know ${hostOf(main.address)}` : `the live backend's commit cannot be read, so whether it knows ${hostOf(main.address)} is unknown`}, the address of ${main.name} at ${sha.slice(0, 7)}, and nobody can sign in while the site alone names it. ${was ? both : `Deploy the backend first: node ci/ops.mjs deploy --backend`}`)
  }
  if (order[0] === 'site' && mayLead) {
    refusals.push(`${state.site.known ? `the live site ${state.site.commit.slice(0, 7)} follows ${NEXT}` : `the live site's commit cannot be read`}, and ${stored ? `${NEXT} is stored` : `Cloudflare did not say whether ${NEXT} is stored`}, so this site may send people to ${hostOf(main.next)}, and ${forgets} that address: nobody could sign in there. Deploy the backend first: node ci/ops.mjs deploy --backend${values.commit ? ` --commit ${sha}` : ''}`)
  }
  const isOpenLive = address => state.site.known && isOpenAt(addressesAt(root, state.site.commit), address)
  const opening = parts.includes('site') && isSplit(state.move.state) ? addressesAt(root, sha).filter(app => !app.main && !isOpenLive(app.address)) : []
  for (const app of opening) {
    const host = hostOf(app.address)
    const leads = state.apps[0] ? await pageProblem(app.address, app, { sendsTo: state.apps[0].address }) : null
    const isUp = !leads || (!state.site.known && !(await pageProblem(app.address, app)))
    const isKnown = order[0] === 'backend' || (state.backend.known ? backendLists(root, state.backend.commit, app.address) : (await readSaves(app.address)).saves === 'accepted')
    if (isUp && isKnown) continue
    const why = isUp
      ? `${state.backend.known ? `the live backend ${state.backend.commit.slice(0, 7)} does not know that address` : `the live backend's commit cannot be read, and it did not accept a change from that address`}: nobody could sign in or save there`
      : `${host}/ answered ${answerOf(leads.res)} and does not lead to ${hostOf(state.apps[0].address)} yet, so its domain or its certificate may not be there`
    const ready = readyBefore(root, state.site.known ? state.site.commit : sha, sha, app.address)
    refusals.push(`the product list at ${sha.slice(0, 7)} opens ${host} for ${app.name}, and ${why}. Put a commit live first, the site and the backend, whose list says "ready": true for it: node ci/ops.mjs deploy --commit ${ready ?? '<that commit>'}`)
  }
  const storesBack = bringsSwitch && state.site.known && stored === true
  if (bringsSwitch && state.site.known && stored === null) refusals.push(`Cloudflare did not say whether ${NEXT} is stored. If it is, this site would follow it at once and could send people to ${hostOf(main.next)}. Sign in with npx --yes ${config.wrangler} login in site/, or check the network, then this again`)
  if (parts.includes('site') && !state.site.known && stored) io.out(`note    ${NEXT} is stored, and its value goes on applying after this deploy`)
  const storeBack = `printf back | npx --yes ${config.wrangler} secret put ${NEXT}, in site/`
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
      ...(env.LEGAN_PREBUILT ? ['verify and publish the tested site artifact'] : [
        'bun install --frozen-lockfile --cwd app', 'bun install --frozen-lockfile --cwd site', 'bun install --frozen-lockfile --cwd server', 'bun run --cwd site deploy',
      ]),
      `wait until ${siteUrl}/version.json answers commit ${sha.slice(0, 7)}, ${siteUrl}/ loads and new hashed files answer 200, in turn with it, ${settle.answers} answers in a row, ${settle.gapMs / 1000}s apart at first and longer each time`,
      ...places.map(app => `at the same time wait the same way for ${app.origin}/version.json, ${app.pages}, for at most ${waitMs / 1000}s${app.needed ? '' : '; nobody is sent there yet, so the deploy goes on without it'}`),
      ...(runnerVersion ? [`wait until ${siteUrl}/runner/manifest.json answers version ${runnerVersion} from runner/package.json`] : []),
    ],
  }
  io.out(`Plan: ${order.join(', then ')}${parts.length === 2 ? (runnerFirst ? ' (the runner changed, so the Worker goes first)' : ' (the runner did not change, so the backend goes first)') : ''}.`)
  if (storesBack) io.out(`  before   ${storeBack}: a value from before is still stored, and the live site does not know it. With back, nobody is sent to ${hostOf(main.next)} when the new site goes live`)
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

  if (isPastBudget) io.out(`note    this goes on past the day's budget because of --past-budget, logged in ${logPastBudget({ store: storeOf(env), now: now(), commit: sha, today })}`)
  const logs = logFolder()
  const { step, carried, waitFor } = releaseSteps({ io, env, root, logs, waitMs, pollMs })
  let seen = new Map()
  const settleAll = async () => {
    const [main, ...others] = await Promise.all([
      settleSite({ io, siteUrl, sha, waitMs, ...settle, ...settleClock() }),
      ...places.map(({ origin, needed, until, sendsTo }, i) => settleSite({ turn: (i + 1) * (settle.answers >> 1), io, siteUrl: origin, name: hostOf(origin), app: true, sendsTo, until, needed, sha, waitMs, ...settle, ...settleClock() })),
    ])
    seen = new Map([main, ...others].flatMap(one => [...one.seen ?? []]))
    return main.ok && others.every((other, i) => other.ok || !places[i].needed)
  }
  const back = part => `Next, unless you can fix the cause at once: node ci/ops.mjs rollback --previous${part ? ` --${part}` : ''}`
  const publishSite = async () => {
    if (!env.LEGAN_PREBUILT) return (
      (await step('app-install', 'bun', ['install', '--frozen-lockfile', '--cwd', 'app'], { timeout: 15 * MINUTE })) &&
      (await step('site-install', 'bun', ['install', '--frozen-lockfile', '--cwd', 'site'], { timeout: 15 * MINUTE })) &&
      (await step('server-install', 'bun', ['install', '--frozen-lockfile', '--cwd', 'server'], { timeout: 15 * MINUTE })) &&
      carried(join(logs, 'site-deploy.log'), await step('site-deploy', 'bun', ['run', '--cwd', 'site', 'deploy'], { timeout: 30 * MINUTE }))
    )
    const cwd = join(root, 'site')
    installAssets(env.LEGAN_PREBUILT, cwd, sha)
    return carried(join(logs, 'site-carry.log'), await step('site-carry', 'node', ['scripts/carry.mjs'], { cwd, timeout: 15 * MINUTE })) &&
      await step('site-routing', 'node', ['scripts/check-routing.mjs'], { cwd, timeout: 15 * MINUTE }) &&
      await step('site-deploy', 'npx', ['--yes', config.wrangler, 'deploy'], { cwd, timeout: 15 * MINUTE })
  }
  const deploy = {
    backend: async () =>
      (await step('backend-version', 'railway', ['variable', 'set', `LEGAN_VERSION=${sha}`, ...RAILWAY_TARGET, '--skip-deploys'], { timeout: 2 * MINUTE })) &&
      (await step('backend-up', 'railway', ['up', 'server', '--path-as-root', ...RAILWAY_TARGET, '--detach', '--message', sha], { timeout: 15 * MINUTE })) &&
      (await waitFor(`the backend answers ${sha.slice(0, 7)}`, backendAnswers({ siteUrl, backend: config.backend, sha }), { steady: true })) &&
      (await backendSaves({ io, root, siteUrl, at: order[0] === 'site' ? { ...state.seen, known: true, apps } : state.seen })),
    site: async () =>
      (await publishSite()) &&
      (await settleAll()) &&
      (!runnerVersion || (await waitFor(`the site serves runner ${runnerVersion}`, async () => (await ask(siteUrl, '/runner/manifest.json')).json?.version === runnerVersion))),
  }
  if (storesBack && !(await step('next-address', 'npx', ['--yes', config.wrangler, 'secret', 'put', NEXT], { cwd: join(root, 'site'), timeout: 5 * MINUTE, input: 'back', shown: storeBack }))) {
    io.out(`Not deployed: ${NEXT} still has its old value, and the new site would follow it. Logs are in ${logs}.`)
    return 1
  }
  const done = []
  try {
    for (const part of order) {
      if (!(await deploy[part]())) {
        io.out(`Deploy failed at the ${part}. Logs are in ${logs}.`)
        const live = await readLive(siteUrl)
        if (live[part].commit === sha) io.out(back(part))
        return 1
      }
      done.push(part)
    }
  } catch (error) {
    if (error instanceof DailyLimit) error.message += `. The deploy stopped at the ${order[done.length]}${done.length ? `, after the ${done.join(' and the ')}` : ''}${storesBack ? `. ${NEXT}=back was stored before it and stays` : ''}. Logs are in ${logs}`
    throw error
  }

  const { files, bytes } = sizeOf(storeOf(env))
  io.out(`kept    ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB, in ${storeOf(env)} for the next deploy`)
  const { failed, refused } = await smokeLive({ io, root, siteUrl, backend: config.backend, fallback: sha, looks: 1, once: order.at(-1) === 'site' ? seen : new Map() })
  io.out(`Logs are in ${logs}.`)
  io.out(failed ? `Deployed ${order.join(' and ')} at ${sha.slice(0, 7)}, but the smoke check failed.` : `Deployed ${order.join(' and ')} at ${sha.slice(0, 7)}.`)
  if (refused) io.out(back(order.length === 1 ? order[0] : null))
  return failed ? 1 : 0
}
