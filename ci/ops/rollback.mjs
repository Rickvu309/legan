import { installAssets } from './release/assets.mjs'
import { ACCEPT_SHARING, checkSharing, stillOneMember } from './release/sharing.mjs'
import { checkRunner } from './release/runner-list.mjs'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { STORE_HELP, carry, lastKept, storeOf } from '../../site/scripts/carry.mjs'
import { FILES, handSet, switches } from '../checks/config.mjs'
import { backendDeployments, isAncestor, pastOf, served, servedCommits, withDeployed } from './release/history.mjs'
import { NEXT, addressesAt, asSwitched, backendLists, backendReads, hostOf, isNeeded, isSettled, isSplit, isUsed, knowsCommit, moveLine, newestCommit, nextLine, nextOnce, pageProblem, pairOf, placesOf, readApps, readNext, readyBefore, sendsTo, settle, siteCanSplit, siteCanSwitch, unknownLine, wasOpen } from './release/address.mjs'
import { DEFAULT_SITE, MINUTE, RAILWAY, RAILWAY_TARGET, ask, logFolder, readLive, runProgram, signedIn, siteConfig } from './release/platform.mjs'
import { backupProblem, schemaSince } from './release/schema.mjs'
import { AGREE } from './release/settle.mjs'
import { secretSeen, serverKnowsFamily, serverKnowsRule, siteKnowsFamily, siteSaysRule, splitSeen } from './release/sign-in.mjs'
import { ciState, gitIn, repositoryRoot, resolveCommit } from './release/state.mjs'
import { unsentLoss } from './release/unsent.mjs'
import { DailyLimit, countRequests, leaveOut, limitReached, withinBudget } from './release/budget.mjs'
import { backendAnswers, backendSaves, releaseSteps, smokeCommand, smokeLive } from './release/steps.mjs'

export const summary = 'Put an earlier commit back live: the site, the backend or both, in the reverse of the deploy order, then run the smoke check. --dry-run prints the plan.'
const USAGE = `Usage: node ci/ops.mjs rollback --to <sha> | --previous [--site] [--backend] [--dry-run] [--backup-taken <dump name>] [--lose-new-address] [--sign-everyone-out] [--lose-unsent-text] [--${ACCEPT_SHARING}] [--site-url <origin>] [--wait <seconds>] [--poll <seconds>]\n` + STORE_HELP
const PARTS = ['site', 'backend']
const ROLLBACK = 'mutation($id: String!) { deploymentRollback(id: $id) }'
const DEPLOYMENT = 'query($id: String!) { deployment(id: $id) { id status canRollback projectId } }'
const LONG_LOOK = { samples: 13, gapMs: 5000 }
const short = sha => sha.slice(0, 7)
const ROUTING = 'scripts/check-routing.mjs'
export const ROUTING_SAYS = {
  wrong: /Which files start the Worker is wrong/,
  notRun: /The routing check could not run\. This is not a routing fault/,
}

async function railwayApi(root, env, document, id) {
  const r = await runProgram('railway', ['api', document, '--var', `id=${id}`], { cwd: root, env, timeout: 2 * MINUTE })
  try {
    return { ok: r.code === 0, json: JSON.parse(r.stdout) }
  } catch {
    return { ok: false, json: null, reason: r.reason ?? `exited ${r.code}` }
  }
}

function current(name, live, railway) {
  if (live[name].commit) return { commit: live[name].commit, source: name === 'site' ? '/version.json' : '/api/health' }
  if (name === 'backend' && railway.deployments?.length && railway.deployments[0].commit) {
    return { commit: railway.deployments[0].commit, source: `Railway's newest deployment, because ${live.backend.problem}` }
  }
  return { commit: null, problem: live[name].problem }
}

function planPart({ name, root, git, live, railway, to, previous, asked }) {
  const now = current(name, live, railway)
  const history = name === 'site' ? live.site.history : railway.deployments ? servedCommits(railway.deployments) : null
  const known = knowsCommit(root, now.commit)
  const base = { name, live: now.commit, source: now.source, explicit: asked }
  if (previous) {
    if (!known) return { ...base, refuse: `the ${name}'s live commit is ${now.commit ? `${now.commit.slice(0, 12)}, which this checkout does not know` : `unknown (${now.problem})`}, so its previous one is too: use --to <sha>` }
    if (!history) return { ...base, refuse: `the ${name}'s earlier commits are unknown: ${railway.problem}. Use --to <sha>` }
    const past = pastOf(root, now.commit, history)
    if (past.rolledBackFrom) return { ...base, skip: `the ${name} was already rolled back from ${short(past.rolledBackFrom)} to ${short(now.commit)}. To go further back, use --to <sha>` }
    if (!past.previous) {
      const where = name === 'site' ? '/version.json lists no earlier release (releases before the history was added list none)' : "Railway's deployment list names no earlier commit"
      return { ...base, refuse: `no commit before ${short(now.commit)} is known for the ${name}: ${where}. Use --to <sha>` }
    }
    return { ...base, target: past.previous, why: name === 'site' ? 'the previous release in /version.json' : "the previous deployment in Railway's list" }
  }
  if (!known) {
    if (name === 'backend') return { ...base, refuse: `the backend's live commit is ${now.commit ? `${now.commit.slice(0, 12)}, which this checkout does not know` : `unknown (${now.problem})`}, so the migrations since ${short(to)} cannot be checked. Follow section 3 of docs/LEGAN-DEPLOY.md by hand` }
    return { ...base, target: to, why: '--to', note: `the site's live commit is ${now.commit ? 'one this checkout does not know' : `unknown (${now.problem})`}` }
  }
  if (now.commit === to) return { ...base, skip: `the ${name} already serves ${short(to)}` }
  if (isAncestor(root, now.commit, to)) {
    const line = `the ${name} serves ${short(now.commit)}, older than ${short(to)}: rollback never moves forward. Use node ci/ops.mjs deploy --commit ${to} --${name}`
    return asked ? { ...base, refuse: line } : { ...base, skip: line }
  }
  return { ...base, target: to, why: '--to', note: isAncestor(root, to, now.commit) ? null : `${short(now.commit)} is not on origin/main` }
}

const SET_HERE = 'LEGAN_VERSION'
const variablesAt = (git, commit) => {
  try {
    const src = git('show', `${commit}:${FILES.railway}`)
    return { names: handSet(src).filter(name => name !== SET_HERE), applied: switches(src) }
  } catch {
    return { names: [], applied: [] }
  }
}

export const run = withinBudget(rollBack)

async function rollBack(argv, io, { now = Date.now, longLook = LONG_LOOK, settleGapMs = AGREE.gapSeconds * 1000 } = {}) {
  let values
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        to: { type: 'string' }, previous: { type: 'boolean' }, site: { type: 'boolean' }, backend: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'backup-taken': { type: 'string' }, 'lose-new-address': { type: 'boolean' }, 'sign-everyone-out': { type: 'boolean' }, 'lose-unsent-text': { type: 'boolean' }, [ACCEPT_SHARING]: { type: 'boolean' },
        'site-url': { type: 'string', default: DEFAULT_SITE }, wait: { type: 'string', default: '600' }, poll: { type: 'string', default: '5' },
      },
    }))
  } catch {
    io.err(USAGE)
    return 2
  }
  const waitMs = Number(values.wait) * 1000
  const pollMs = Number(values.poll) * 1000
  if (!(waitMs > 0) || !(pollMs > 0) || Boolean(values.to) === Boolean(values.previous)) {
    io.err(USAGE)
    return 2
  }
  const dryRun = values['dry-run'] === true
  const siteUrl = values['site-url']
  const env = io.env
  const root = repositoryRoot(io.cwd)
  if (!root) {
    io.err('Run this inside a checkout of rickvu309/legan.')
    return 2
  }
  const git = gitIn(root)
  let config, live, railway, to = null
  try {
    config = siteConfig(root)
    leaveOut(config.backend)
    git('fetch', '--quiet', 'origin', 'main')
    if (values.to) {
      const resolved = resolveCommit(root, values.to)
      if (resolved.problem) {
        io.out(`refuse  ${resolved.problem}`)
        io.out('Not rolled back: 1 check refused.')
        return 1
      }
      to = resolved.sha
    }
    ;[live, railway] = await Promise.all([readLive(siteUrl), backendDeployments({ root, env })])
    live = withDeployed(live, railway)
  } catch (error) {
    if (error instanceof DailyLimit) throw error
    io.err(`Could not read the release: ${error.stderr?.trim() || error.message}`)
    return 2
  }

  const asked = values.site || values.backend ? PARTS.filter(part => values[part]) : PARTS
  const plans = Object.fromEntries(asked.map(name => [name, planPart({ name, root, git, live, railway, to, previous: values.previous, asked: Boolean(values.site || values.backend) })]))
  for (const name of asked) {
    const p = plans[name]
    const from = p.live ? `${short(p.live)} (${p.source})` : 'unknown'
    io.out(`${name.padEnd(12)} ${from}${p.target ? ` -> ${short(p.target)}, ${p.why}` : ''}`)
    if (p.note) io.out(`note    ${p.note}`)
  }
  const refusals = asked.filter(name => plans[name].refuse).map(name => plans[name].refuse)
  const setup = []
  for (const name of asked) if (plans[name].skip) io.out(`skip    ${plans[name].skip}`)
  const parts = asked.filter(name => plans[name].target)
  const beforeSharing = refusals.length
  if (parts.length && !stillOneMember(root, git, live)) {
    await checkSharing({ targets: parts.map(name => plans[name]), option: '--to', io, git, values, refusals })
  }
  if (!parts.length || refusals.length > beforeSharing) {
    for (const line of refusals) io.out(`refuse  ${line}`)
    if (refusals.length) {
      io.out(`Not rolled back: ${refusals.length} check${refusals.length === 1 ? '' : 's'} refused.`)
      return 1
    }
    io.out(`Nothing to roll back: the ${asked.join(' and the ')} already ${asked.length === 1 ? 'serves' : 'serve'} what was asked.`)
    return 0
  }

  const { newest, missing } = newestCommit(root)
  const { known: siteKnown, isGuess, by, problem: siteProblem, apps, listed, next, move } = await readApps({ root, site: siteUrl, live })
  let seen
  const everSplit = async () => (seen === undefined ? (seen = await splitSeen({ root, env, wrangler: config.wrangler })) : seen)
  const mayKnow = (knows, commit) => !knowsCommit(root, commit) || knows(root, commit)
  const places = placesOf(apps)
  const appsAfter = plans.site?.target ? asSwitched(addressesAt(root, plans.site.target), next) : apps
  const placesAfter = placesOf(appsAfter)
  const split = isSplit(move.state) && (siteKnown || isSettled(move.state) || (await everSplit()) !== false)
  if (!siteKnown) io.out(unknownLine(siteProblem))
  if (missing && !isGuess) io.out(`note    ${missing}`)
  if (apps.length) io.out(`note    ${moveLine(move)}`)
  if (next.state !== 'none') io.out(`note    ${next.state === 'never' ? `next address: no answer leads to ${hostOf(next.next)}` : nextLine(next)}`)
  const used = apps.length > 0 && isUsed(move.state)
  const lose = values['lose-new-address'] === true
  const accept = 'Pass --lose-new-address if you accept that'
  const lost = places.filter(place => !placesAfter.some(after => after.address === place.address))
  const mayNameNext = !siteKnown && next.next && addressesAt(root, newest)[0]?.address === next.next
  const hasBoth = by && addressesAt(root, by)[0]?.next === next.next
  const goBack = mayNameNext
    ? `The live site may already name ${hostOf(next.next)} itself, and then move next back alone does not help. Run node ci/ops.mjs rollback --to ${hasBoth ? by : '<the newest commit whose list has it as the next address>'} first, then node ci/ops.mjs move next back, then this again`
    : 'Run node ci/ops.mjs move next back first, then this again'
  const andText = 'with any sign-ins and unsent text people have there'
  const orAccept = (loss, why = '') => {
    if (lose) io.out(`note    ${loss}, ${andText}${why}`)
    else refusals.push(`${loss}, ${andText}${why}. The live pages cannot be read, so whether people are sent there is unknown. ${accept}`)
  }
  let looked
  let siteFirst = false
  let guarded = null
  let askedCloudflare
  const isStored = () => (askedCloudflare ??= secretSeen(NEXT, { root, env, wrangler: config.wrangler }))
  const signIn = `Sign in to Wrangler with npx --yes ${config.wrangler} login in site/, or check the network, so that it can say`
  const lookAgain = async () => {
    if (next.leads) return { leads: true }
    const stored = await isStored()
    if (stored === false) return { stored }
    const seconds = Math.round((longLook.samples - 1) * longLook.gapMs / 1000)
    io.out(`note    looking at ${hostOf(next.from)} and ${hostOf(next.next)} for about ${seconds}s more, up to 4 minutes when nothing answers, because ${stored ? `${NEXT} is stored and an answer can still be an old one` : `Cloudflare did not say whether ${NEXT} is stored. ${signIn}`}. Let it finish: this decides whether a rollback locks people out`)
    const longer = await readNext(listed, longLook)
    return { stored, leads: longer.leads, isBack: next.state === 'back' && longer.state === 'back', detail: longer.detail }
  }
  const opened = `${NEXT} says back. If that is from move next ready alone, nobody was led there. After a switch that went back, people lose the sign-ins and unsent text they have there`
  const nextLost = async loss => {
    if (next.state === 'none') {
      refusals.push(`${loss}, and the live list names it as the address of ${apps[0].name}. Go back first to a commit whose list has both addresses, run node ci/ops.mjs move next back, then this again`)
      return
    }
    const { leads, stored, isBack, detail } = await (looked ??= lookAgain())
    if (leads) refusals.push(`${loss}, and ${next.state === 'on' ? nextLine(next) : `an answer of ${hostOf(next.from)} leads people there`}. ${goBack}`)
    else if (stored === false) io.out(`note    ${loss}. ${NEXT} was never set, so nobody was ever sent there`)
    else if (isBack && lose) io.out(`note    ${loss}. ${opened}`)
    else if (isBack) refusals.push(`${loss}. ${opened}. ${accept}`)
    else {
      const why = `${stored ? `${NEXT} is stored, and the answers do not confirm that it says back` : `whether ${NEXT} is stored is unknown, and so is whether people are sent there`} (${detail})`
      const siteForgets = plans.site?.target && !siteCanSwitch(root, plans.site.target)
      if (!siteForgets) refusals.push(`${loss}, and ${why}. If people are sent there, nobody could sign in. Run node ci/ops.mjs move next back, and this again once it is confirmed. If it cannot be, take the site and the backend back together: the same command without --site and --backend, to a commit from before ${hostOf(next.next)}, with --lose-new-address`)
      else {
        siteFirst = parts.length === 2
        if (siteFirst) guarded = listed[0]
        if (lose) io.out(`note    ${loss}, ${andText}: ${why}`)
        else refusals.push(`${loss}, ${andText}: ${why}. ${accept}`)
      }
    }
  }
  const isNextAddress = (address, commit) => address === next.next || (next.state === 'none' && address === next.main && apps[0].old.includes(addressesAt(root, commit)[0]?.address))
  const goFirst = (address, target) => {
    const ready = knowsCommit(root, live.site.commit) ? readyBefore(root, target, live.site.commit, address) : null
    return ready ? `Go back first to ${short(ready)}, where ${hostOf(address)} leads to ${hostOf(apps[0].address)} and text typed there comes along: node ci/ops.mjs rollback --to ${ready}, then this again` : 'Run node ci/ops.mjs move on first, then this again'
  }
  for (const { address, app, isReady } of lost) {
    const loss = `the product list and site/wrangler.jsonc at ${short(plans.site.target)} lack ${hostOf(address)}, and a deploy replaces the Worker's whole list of addresses, so ${hostOf(address)} would disappear`
    if (isNextAddress(address, plans.site.target)) {
      await nextLost(loss)
      continue
    }
    if (isReady) {
      if (wasOpen(root, plans.site.target, newest, address) && !lose) refusals.push(`${loss}. It was open in a commit after that one, so people may have unsent text there. ${accept}`)
      else io.out(`note    ${loss}. It is not open, and nobody is sent there`)
    } else if (!app.main && split && move.state === 'unknown') orAccept(loss)
    else if (!app.main && split) refusals.push(`${loss} while ${app.name} is served there. ${goFirst(address, plans.site.target)}`)
    else if (!app.main) io.out(`note    ${loss}. Nobody is sent there now, but people who used it lose the sign-in and unsent text they have there`)
    else if (['on', 'split', 'changing'].includes(move.state)) refusals.push(`${loss} while people are sent there. Run node ci/ops.mjs move off first, then this again`)
    else if (used && !lose) refusals.push(`${loss}, with the sign-ins and unsent text people have there. ${accept}`)
    else io.out(`note    ${loss}`)
  }
  if (next.leads && plans.site?.target && !lost.some(place => place.address === next.next) && !siteCanSwitch(root, plans.site.target)) refusals.push(`the Worker at ${short(plans.site.target)} does not know the switch to the next address, and people are sent there. ${goBack}`)
  if (!lost.length && apps.length > 1 && split && plans.site?.target && !siteCanSplit(root, plans.site.target)) {
    refusals.push(`the Worker at ${short(plans.site.target)} does not know the split, so every address would serve the whole app and logging out would end only one sign-in. Run node ci/ops.mjs move on first, then this again`)
  }
  if (apps.length && plans.site?.target && !siteSaysRule(root, plans.site.target) && mayKnow(siteSaysRule, plans.site.live) && !values['sign-everyone-out']) {
    if ((await everSplit()) !== false) refusals.push(`${seen ? 'a split has been on, or was begun and did not start' : 'whether a split has been on is unknown'}, and the Worker at ${short(plans.site.target)} does not tell the server where signing in happens, so the server would count nobody as signed in until a newer Worker is live. Pass --sign-everyone-out if you accept that`)
  }
  if (apps.length && split && plans.backend?.target && !serverKnowsRule(root, plans.backend.target) && mayKnow(serverKnowsRule, plans.backend.live)) {
    refusals.push(`the backend at ${short(plans.backend.target)} does not know that only a sign-in at ${hostOf(siteUrl)} counts in the split, so old sign-ins would count again. Run node ci/ops.mjs move on first, then this again`)
  }
  for (const [name, knows] of [['backend', serverKnowsFamily], ['site', siteKnowsFamily]]) {
    const part = plans[name]
    if (apps.length && split && part?.target && !knows(root, part.target) && mayKnow(knows, part.live)) refusals.push(`the ${name} at ${short(part.target)} does not know whose browser it is in the split, which must hold at every address. Run node ci/ops.mjs move on first, then this again`)
  }
  const kept = plans.backend?.target ? places.map(place => ({ ...place, ...backendReads(root, plans.backend.target, place), ...(isNextAddress(place.address, plans.backend.target) ? { knows: backendLists(root, plans.backend.target, place.address) } : {}) })) : []
  for (const { address, app, setting, isReady } of kept.filter(place => !place.knows)) {
    const loss = `the backend at ${short(plans.backend.target)} does not know ${setting ?? address}, so nobody could save at ${hostOf(address)}`
    if (isNextAddress(address, plans.backend.target)) await nextLost(loss)
    else if (isReady) io.out(`note    ${loss}. It is not open, and nobody is sent there`)
    else if (app.main) {
      if (used && !lose) refusals.push(`${loss}. ${accept}`)
      else io.out(`note    ${loss}`)
    } else if (split && move.state === 'unknown') orAccept(loss)
    else if (split) refusals.push(`${loss}. ${goFirst(address, plans.backend.target)}`)
    else io.out(`note    ${loss}. Nobody is sent there before the split`)
  }

  const left = plans.backend?.target ? pairOf(addressesAt(root, plans.backend.live)[0]) : null
  if (left && !places.some(place => place.address === left.next) && !backendLists(root, plans.backend.target, left.next) && (await isStored()) !== false) {
    guarded = left
    siteFirst = parts.length === 2
    const { leads, detail } = await readNext([left])
    if (leads) refusals.push(`the live site does not know ${hostOf(left.next)}, but an answer of ${hostOf(left.address)} still leads there (${detail}), and the backend at ${short(plans.backend.target)} does not know it, so nobody could sign in. An old answer goes away within minutes: wait, then this again`)
    else io.out(`note    the backend waits until ${AGREE.answers} answers in a row, ${settleGapMs / 1000}s apart, lead nobody to ${hostOf(left.next)}: the live site does not know it any more, but an answer can still be an old one`)
  }
  const opens = plans.site?.target && !plans.backend?.target && siteCanSwitch(root, plans.site.target) && addressesAt(root, plans.site.target)[0]?.next
  const server = live.backend.commit ?? live.deployed
  const isServerKnown = knowsCommit(root, server)
  const mayLead = opens && !(isServerKnown && backendLists(root, server, opens)) && (await isStored()) !== false
  if (mayLead) {
    const stored = await isStored()
    const follows = `the site at ${short(plans.site.target)} follows ${NEXT}, ${stored ? 'which is stored' : 'and Cloudflare did not say whether it is stored'}, so it may send people to ${hostOf(opens)}`
    if (isServerKnown) refusals.push(`${follows}, and the live backend ${short(server)} does not know that address: nobody could sign in there. Deploy the backend first: node ci/ops.mjs deploy --backend --commit ${plans.site.target}`)
    else io.out(`note    not checked: whether the live backend knows ${hostOf(opens)}, because its commit ${server ? `${server.slice(0, 12)} is unknown to this checkout` : 'cannot be read'}. T${follows.slice(1)}: if that backend does not know the address, nobody could sign in there`)
  }

  const reader = plans.backend?.target ?? server
  const newPlaces = plans.site?.target ? placesAfter.filter(place => !places.some(one => one.address === place.address)) : []
  const sentTo = newPlaces.filter(({ app, isNext, isReady }) => !isNext && !isReady && (app.main ? used : split))
  if (plans.site?.target && !plans.backend?.target && !live.backend.commit && isServerKnown) {
    const checked = [...new Set([...(opens && (await isStored()) !== false ? [opens] : []), ...sentTo.map(({ address }) => address)])]
    if (checked.length) io.out(`note    the live backend did not say its commit, so whether it knows ${checked.map(hostOf).join(' and ')} was checked with ${short(server)}, which Railway deployed last`)
  }
  if (!knowsCommit(root, reader)) {
    const unread = sentTo
    if (unread.length) io.out(`note    not checked: whether the live backend knows ${unread.map(({ address }) => hostOf(address)).join(' and ')}, because its commit ${reader ? `${reader.slice(0, 12)} is unknown to this checkout` : 'cannot be read'}. The site at ${short(plans.site.target)} sends people there: if that backend does not know the address, nobody could sign in or save there`)
  } else {
    for (const { address, app, isNext, isReady } of newPlaces.filter(place => !backendReads(root, reader, place).knows)) {
      const loss = `the site at ${short(plans.site.target)} opens ${hostOf(address)}, which the backend at ${short(reader)} does not know, so nobody could save there`
      if (isNext && mayLead) continue
      if (isNext || isReady || !(app.main ? used : split)) io.out(`note    ${loss}. Nobody is sent there`)
      else if (lose) io.out(`note    ${loss}`)
      else refusals.push(`${loss}. ${plans.backend?.target ? 'Choose a commit whose parts know the same addresses' : 'Roll the backend back to the same commit too'}, or pass --lose-new-address if you accept that`)
    }
  }

  if (plans.site?.target) {
    const { loss, note } = unsentLoss({ root, target: plans.site.target, site: live.site, newest })
    if (loss && values['lose-unsent-text']) io.out(`note    ${loss}`)
    else if (loss) refusals.push(`${loss}. Pass --lose-unsent-text if you accept that`)
    if (note) io.out(`note    ${note}`)
  }

  const targets = [...new Set(parts.map(name => plans[name].target))]
  for (const sha of targets) {
    const ci = await ciState(root, env, sha)
    if (ci.setup) setup.push(`ci state of ${short(sha)} is ${ci.text}`)
    else if (!ci.green) refusals.push(`ci is not green for ${short(sha)}: ${ci.text}`)
  }

  if (plans.site?.target) await checkRunner(root, plans.site.target, env, dryRun, refusals, io.out)
  const backend = plans.backend?.target ? plans.backend : null
  let mechanism = null
  const settings = used && !lose ? kept.filter(place => place.knows && place.setting && isNeeded(place, move.state)) : []
  const origins = settings.map(({ setting, address }) => `${setting}=${address}`)
  if (backend) {
    const schema = schemaSince(root, backend.target, backend.live)
    for (const m of schema.filter(m => m.unsafe.length)) {
      refusals.push(`${m.path} was added after ${short(backend.target)} and ${m.unsafe.join(' and ')}: the old backend cannot run on that schema. Restore the database from a backup instead (docs/LEGAN-DEPLOY.md section 4.4)`)
    }
    const additive = schema.filter(m => !m.unsafe.length)
    if (additive.length) io.out(`note    ${additive.length} migration${additive.length === 1 ? '' : 's'} added after ${short(backend.target)} stay${additive.length === 1 ? 's' : ''} applied: ${additive.map(m => m.path).join(' ')}. The old backend runs on the newer schema, which the add-only rule makes safe (docs/LEGAN-DEPLOY.md section 2)`)
    for (const m of schema.filter(m => m.requiredColumn)) io.out(`note    ${m.path} adds a NOT NULL column with no default: the old backend's inserts into that table fail until the column gets a default`)
    if (schema.length) {
      const problem = backupProblem(values['backup-taken'], now(), 'the rollback crosses a migration')
      if (problem) refusals.push(problem)
    }
    const past = railway.deployments?.find(d => d.commit === backend.target && served(d))
    if (settings.length) mechanism = { kind: 'redeploy', why: `Railway's own rollback also restores old variables, and ${settings.map(({ setting, address }) => `${hostOf(address)} needs ${setting}`).join(' and ')}` }
    else if (past) {
      const answer = await railwayApi(root, env, DEPLOYMENT, past.id)
      const found = answer.json?.data?.deployment
      if (found?.canRollback === true && found.projectId === RAILWAY.project) mechanism = { kind: 'railway', id: past.id }
      else mechanism = { kind: 'redeploy', why: found ? `Railway no longer keeps the image of deployment ${past.id}` : `Railway did not describe deployment ${past.id}` }
    } else {
      mechanism = { kind: 'redeploy', why: railway.deployments ? `no deployment in Railway's list ran ${short(backend.target)}` : `Railway's list is unreadable: ${railway.problem}` }
    }
  }

  const range = name => plans[name].target ? git('diff', '--name-only', plans[name].target, knowsCommit(root, plans[name].live) ? plans[name].live : newest).split('\n') : []
  const runnerChanged = parts.some(name => range(name).some(file => file.startsWith('runner/')))
  const order = parts.length === 2 ? (runnerChanged && !siteFirst ? ['backend', 'site'] : ['site', 'backend']) : parts

  const hasFile = (sha, path) => {
    try {
      git('cat-file', '-e', `${sha}:${path}`)
      return true
    } catch {
      return false
    }
  }
  const siteUsesBun = sha => hasFile(sha, 'app/bun.lock')
  const checksRouting = sha => hasFile(sha, `site/${ROUTING}`)
  for (const [tool, wanted] of [['railway', parts.includes('backend')], ['wrangler', parts.includes('site')], ['bun', parts.includes('site') && !env.LEGAN_PREBUILT && siteUsesBun(plans.site.target)]]) {
    if (!wanted) continue
    const problem = await signedIn(tool, { root, env, wrangler: config.wrangler })
    if (problem) setup.push(problem)
  }

  const awaited = placesAfter.filter(place => used && isNeeded(place, move.state))
  const worktrees = new Map()
  const workdir = sha => worktrees.get(sha) ?? `<worktree of ${short(sha)}>`
  const steps = {
    site: sha => [
      `git worktree add --detach ${workdir(sha)} ${sha}`,
      env.LEGAN_PREBUILT ? 'verify and publish the tested rollback artifact' : siteUsesBun(sha)
        ? 'bun install --frozen-lockfile --cwd app, bun install --frozen-lockfile --cwd site, bun run --cwd site build, in the worktree'
        : 'npm ci --prefix app, npm ci --prefix site, npm --prefix site run build, in the worktree',
      `carry the live release's files and history into the build with site/scripts/carry.mjs from this checkout`,
      ...(checksRouting(sha) ? [`node ${ROUTING}, in the worktree: names carried files that would start or skip the Worker wrongly, and never stops the rollback. Only the build stops on such files`] : []),
      'npx --yes <wrangler pinned in that commit> deploy, in the worktree',
      `wait until ${siteUrl}/version.json answers commit ${short(sha)} and ${siteUrl}/ loads${awaited.map(place => `, and ${hostOf(place.address)} too`).join('')}`,
      ...(runnerChanged ? [`wait until ${siteUrl}/runner/manifest.json answers the version in runner/package.json at ${short(sha)}`] : []),
    ],
    backend: sha => mechanism.kind === 'railway'
      ? [`railway api deploymentRollback for deployment ${mechanism.id}, which ran ${short(sha)} (Railway restores its image and variables${kept.some(place => place.setting) ? `, so ${kept.flatMap(place => place.setting ?? []).join(' and ')} would be gone if set later` : ''})`, `wait until ${siteUrl}/api/health answers version ${short(sha)}`]
      : [
          `${mechanism.why}, so redeploy ${short(sha)} as deploy does`,
          `git worktree add --detach ${workdir(sha)} ${sha}`,
          `railway variable set LEGAN_VERSION=${sha} ${RAILWAY_TARGET.join(' ')} --skip-deploys`,
          ...origins.map(variable => `railway variable set ${variable} ${RAILWAY_TARGET.join(' ')} --skip-deploys`),
          `railway up server --path-as-root ${RAILWAY_TARGET.join(' ')} --detach --message ${sha}, in the worktree`,
          `wait until ${siteUrl}/api/health answers version ${short(sha)}`,
        ],
  }
  const reason = parts.length === 2
    ? siteFirst
      ? ` (the site goes first${runnerChanged ? ', although the runner changed' : ''}: ${next.next === guarded?.next ? `${NEXT} may still send people to ${hostOf(next.next)}, and only a site from before it stops that` : 'the backend waits for clean answers, and the live site may not give them'}. The backend waits until ${AGREE.answers} answers in a row, ${settleGapMs / 1000}s apart, lead nobody there${runnerChanged ? '. Until it has gone back too, for two minutes or more, computers look for the newer runner and do not find it' : ''})`
      : runnerChanged
      ? ' (the runner changed, so the backend goes first: it stops offering the newer runner before the site stops serving it)'
      : ' (the runner did not change, so the site goes first: the older app only calls endpoints the newer backend still has)'
    : ''
  if (mechanism?.kind === 'railway') {
    const { names, applied } = variablesAt(git, newest)
    io.out('note    Railway puts back the variables this deployment ran with, so a change since then to any variable set by hand is undone. Look at each of them afterwards')
    io.out(names.length ? `note    set by hand on api: ${names.join(', ')}, and the ones that railway config apply sets${applied.length ? `, such as ${applied.join(' and ')}` : ''}, if they changed since` : `note    their names cannot be read from ${FILES.railway} at ${short(newest)}: look at every variable of api`)
  }
  io.out(`Plan: ${order.join(', then ')}${reason}.`)
  for (const name of order) for (const line of steps[name](plans[name].target)) io.out(`  ${name.padEnd(7)}  ${line}`)
  if (plans.backend?.target) io.out(`  saves    check that the backend accepts changes from ${[siteUrl, ...placesAfter.map(place => place.address)].map(hostOf).join(' and ')}`)
  io.out(`  smoke    ${smokeCommand({ siteUrl, apps: appsAfter, backend: config.backend })}`)
  if (order.includes('site') || mechanism?.kind === 'redeploy') io.out('  cleanup  git worktree remove, for each worktree it made, also when a step fails')
  for (const line of setup) io.out(`refuse  ${line}`)
  for (const line of refusals) io.out(`refuse  ${line}`)
  if (setup.length || refusals.length) {
    io.out(`Not rolled back: ${setup.length + refusals.length} check${setup.length + refusals.length === 1 ? '' : 's'} refused.`)
    return setup.length ? 2 : 1
  }
  if (dryRun) {
    io.out('Dry run: nothing was changed.')
    return 0
  }

  const logs = logFolder()
  const { step, waitFor } = releaseSteps({ io, env, root, logs, waitMs, pollMs })
  const checkout = async sha => {
    if (worktrees.has(sha)) return worktrees.get(sha)
    const dir = join(mkdtempSync(join(tmpdir(), 'legan-rollback-')), short(sha))
    if (!(await step(`worktree-${short(sha)}`, 'git', ['worktree', 'add', '--detach', dir, sha], { timeout: 5 * MINUTE }))) return null
    worktrees.set(sha, dir)
    return dir
  }
  const sent = new Set()
  let isRoutingWrong = false
  const saidIn = name => {
    const log = join(logs, `${name}.log`)
    return { log, said: existsSync(log) ? readFileSync(log, 'utf8') : '' }
  }
  const NOT_CHECKED = 'note    the routing check could not run, which is not a routing fault: the rollback goes on without it'
  const buildSite = async (dir, command, args) => {
    if (await step('site-build', command, args, { cwd: dir, timeout: 30 * MINUTE })) return true
    const { log, said } = saidIn('site-build')
    isRoutingWrong = ROUTING_SAYS.wrong.test(said)
    if (isRoutingWrong) io.out(`failed  the build would start or skip the Worker for the wrong files, so the site was not deployed. ${log} names them`)
    if (isRoutingWrong || !ROUTING_SAYS.notRun.test(said)) return false
    io.out(NOT_CHECKED)
    return true
  }
  const lookAtCarried = async dir => {
    if (await step('site-routing', 'node', [ROUTING], { cwd: join(dir, 'site'), timeout: 15 * MINUTE })) return
    const { log, said } = saidIn('site-routing')
    if (!ROUTING_SAYS.wrong.test(said)) return io.out(ROUTING_SAYS.notRun.test(said) ? NOT_CHECKED : `note    the routing check after the carry broke: the rollback goes on without it. ${log} says why`)
    const paths = [...new Set([...said.matchAll(/^ {2}(\/\S*)/gm)].map(([, path]) => path))]
    const more = paths.length > 5 ? ` and ${paths.length - 5} more` : ''
    io.out(`note    with the live release's files carried in, these would start or skip the Worker wrongly: ${paths.slice(0, 5).join(', ')}${more}. The rollback goes on. ${log} says more`)
  }
  const roll = {
    site: async sha => {
      const dir = await checkout(sha)
      if (!dir) return false
      const runnerFile = join(dir, 'runner/package.json')
      const runnerVersion = runnerChanged && existsSync(runnerFile) ? JSON.parse(readFileSync(runnerFile, 'utf8')).version : null
      if (env.LEGAN_PREBUILT) {
        installAssets(env.LEGAN_PREBUILT, join(dir, 'site'), sha)
      } else if (siteUsesBun(sha)) {
        if (!(await step('app-install', 'bun', ['install', '--frozen-lockfile', '--cwd', 'app'], { cwd: dir, timeout: 15 * MINUTE }))) return false
        if (!(await step('site-install', 'bun', ['install', '--frozen-lockfile', '--cwd', 'site'], { cwd: dir, timeout: 15 * MINUTE }))) return false
        if (!(await buildSite(dir, 'bun', ['run', '--cwd', 'site', 'build']))) return false
      } else {
        if (!(await step('app-install', 'npm', ['ci', '--prefix', 'app'], { cwd: dir, timeout: 15 * MINUTE }))) return false
        if (!(await step('site-install', 'npm', ['ci', '--prefix', 'site'], { cwd: dir, timeout: 15 * MINUTE }))) return false
        if (!(await buildSite(dir, 'npm', ['--prefix', 'site', 'run', 'build']))) return false
      }
      const store = storeOf(env)
      const bring = async kept => {
        try {
          const { asked } = await carry({ from: siteUrl, dist: join(dir, 'site/dist'), store, live: kept, say: line => io.out(`ok      ${line}`) })
          countRequests(siteUrl, asked)
        } catch (error) {
          countRequests(siteUrl, error.asked ?? 0)
          if (/Error 1027/.test(error.message)) throw limitReached(siteUrl)
          const last = kept ? null : lastKept(store)
          io.out(`note    could not read the live release (${error.why ?? error.message}): ${last ? `using the copy of ${short(last.commit)} on this computer` : 'deploying without its files and history, so open pages reload'}`)
          if (last) await bring(last)
        }
      }
      await bring(null)
      if (checksRouting(sha)) await lookAtCarried(dir)
      let wrangler
      try {
        wrangler = siteConfig(dir).wrangler
      } catch (error) {
        io.out(`failed  ${short(sha)} has no pinned wrangler: ${error.message}`)
        return false
      }
      if (!(await step('site-deploy', 'npx', ['--yes', wrangler, 'deploy'], { cwd: join(dir, 'site'), timeout: 15 * MINUTE }))) return false
      sent.add('site')
      if (!(await waitFor(`the site serves ${short(sha)} and its page loads`, async () => {
        const { site } = await readLive(siteUrl)
        if (site.commit !== sha || site.dirty || (await pageProblem(siteUrl, false))) return false
        return (await Promise.all(awaited.map(place => pageProblem(place.address, true, { sendsTo: sendsTo(place, appsAfter, move.state) })))).every(problem => !problem)
      }))) return false
      return !runnerVersion || waitFor(`the site serves runner ${runnerVersion}`, async () => (await ask(siteUrl, '/runner/manifest.json')).json?.version === runnerVersion)
    },
    backend: async sha => {
      const old = plans.site?.target ?? live.site.commit
      const look = async () => {
        const [{ site }, { leads, isHome, says }] = await Promise.all([readLive(siteUrl), nextOnce(guarded)])
        return leads || !isHome ? says : site.commit === old ? 'home' : `the site serves ${site.commit?.slice(0, 7) ?? 'an unknown commit'}`
      }
      if (guarded && !(await settle({ io, site: guarded.address, label: `nobody is led to ${hostOf(guarded.next)}`, want: 'home', look, waitMs, answers: AGREE.answers, gapMs: settleGapMs }))) return false
      const setOrigins = async dir => {
        for (const variable of origins) if (!(await step(`backend-${variable.split('=')[0].toLowerCase()}`, 'railway', ['variable', 'set', variable, ...RAILWAY_TARGET, '--skip-deploys'], { cwd: dir, timeout: 2 * MINUTE }))) return false
        return true
      }
      const healthy = () => waitFor(`the backend answers ${short(sha)}`, backendAnswers({ siteUrl, backend: config.backend, sha }), { steady: true })
      if (mechanism.kind === 'railway') {
        io.out(`run     railway api deploymentRollback --var id=${mechanism.id}`)
        const answer = await railwayApi(root, env, ROLLBACK, mechanism.id)
        if (!answer.ok || answer.json?.data?.deploymentRollback !== true) {
          const detail = answer.json?.errors?.map(e => e.message).join('; ') || answer.reason || 'no answer'
          io.out(`failed  railway api deploymentRollback: ${detail}`)
          return false
        }
        sent.add('backend')
        return healthy()
      }
      const dir = await checkout(sha)
      if (!dir) return false
      return (await step('backend-version', 'railway', ['variable', 'set', `LEGAN_VERSION=${sha}`, ...RAILWAY_TARGET, '--skip-deploys'], { cwd: dir, timeout: 2 * MINUTE })) &&
        (await setOrigins(dir)) &&
        (await step('backend-up', 'railway', ['up', 'server', '--path-as-root', ...RAILWAY_TARGET, '--detach', '--message', sha], { cwd: dir, timeout: 15 * MINUTE })) &&
        sent.add('backend') &&
        healthy()
    },
  }

  const done = []
  let stopped = null
  const atLimit = error => {
    if (!(error instanceof DailyLimit)) return error
    const said = order.map(name => `the ${name} ${done.includes(name) ? `is back at ${short(plans[name].target)}` : sent.has(name) ? `was sent back to ${short(plans[name].target)}, which is not confirmed` : `is not rolled back and still at ${plans[name].live ? short(plans[name].live) : 'its old commit'}, ${short(plans[name].target)} was wanted`}`).join('; ')
    error.message += `. ${done.length === order.length ? 'The checks after the rollback did not finish' : `The rollback stopped at the ${order[done.length]}`}: ${said}. ${done.length === order.length ? 'After 00:00 UTC look with node ci/ops.mjs status' : `After 00:00 UTC run the same command again to finish: node ci/ops.mjs rollback ${argv.join(' ')}. Parts already rolled back are skipped`}. Logs are in ${logs}`
    return error
  }
  try {
    for (const name of order) {
      if (!(await roll[name](plans[name].target))) {
        stopped = name
        break
      }
      done.push(name)
    }
  } catch (error) {
    throw atLimit(error)
  } finally {
    for (const dir of worktrees.values()) {
      try {
        git('worktree', 'remove', '--force', dir)
      } catch {
        rmSync(dir, { recursive: true, force: true })
        try {
          git('worktree', 'prune')
        } catch {}
      }
      io.out(`ok      removed the worktree ${dir}`)
    }
  }

  try {
    const after = await readLive(siteUrl)
    const serves = name => after[name].commit ? short(after[name].commit) : `nothing readable (${after[name].problem})`
    if (stopped) {
      const state = asked.map(name => `the ${name} serves ${serves(name)}${done.includes(name) ? ' (rolled back)' : plans[name].target ? ` (not rolled back, ${short(plans[name].target)} was wanted)` : ''}`).join('; ')
      io.out(`Rollback stopped at the ${stopped}: ${state}. Logs are in ${logs}.`)
      const last = guarded && !done.includes('backend') ? await nextOnce(guarded) : null
      if (stopped === 'backend' && last?.isReached && !last.isHome && !last.leads) io.out(`note    ${hostOf(guarded.address)} answers with an error, so it cannot say that nobody is led away. If that stays so, take the site back first: node ci/ops.mjs rollback --to ${after.site.commit === plans.backend.target ? '<an older commit whose pages work>' : plans.backend.target} --site, then this again`)
      if (last && !last.isReached) io.out(`note    ${hostOf(guarded.address)} does not answer this computer at all, so it cannot see whether people are still led to ${hostOf(guarded.next)}. Try from another network`)
      io.out(isRoutingWrong
        ? `The same command would stop here again. Roll back to another commit with --to <commit>, or repair main and run node ci/ops.mjs deploy.`
        : `Run the same command again to finish: parts already rolled back are skipped.`)
      return 1
    }
    if (done.includes('backend')) await backendSaves({ io, root, siteUrl })
    const { failed } = await smokeLive({ io, root, siteUrl, backend: config.backend, fallback: plans[order[0]].target })
    for (const name of PARTS) io.out(`live    ${name.padEnd(8)} ${serves(name)}`)
    io.out(`Logs are in ${logs}.`)
    const what = order.map(name => `the ${name} to ${short(plans[name].target)}`).join(' and ')
    io.out(failed ? `Rolled back ${what}, but the smoke check failed.` : `Rolled back ${what}.`)
    return failed ? 1 : 0
  } catch (error) {
    throw atLimit(error)
  }
}
