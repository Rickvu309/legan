import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { appsIn, answerOf, asSwitched, hostOf, isSettled, moveLine, placesOf, readMove, readNext, sendsTo, servedAt } from '../ops/release/address.mjs'
import { DailyLimit, sentLine } from '../ops/release/budget.mjs'
import { ask as look, DEFAULT_SITE } from '../ops/release/platform.mjs'
import { readList } from '../products.mjs'
import { openBrowser } from './core/browser.mjs'
import { driveSteps, liveTarget, newDriveDir } from './core/drive.mjs'
import { client, familyTag, SESSION_COOKIE, signInLocal, writeSessionFile } from './core/session.mjs'
import { stackDown, stackUp } from './core/stack-control.mjs'
import { readState, repo } from './core/runs.mjs'
import { parseSteps } from './core/steps.mjs'
import { run as drive } from './drive.mjs'

export const summary = 'follow old links and walk the live app signed in as the CI check account and say pass or fail, or mint that account\'s session'

export const LIVE_SITE = DEFAULT_SITE
export const APPS = appsIn(readList(repo))
const PUBLIC = [LIVE_SITE, ...placesOf(APPS).map(place => place.address)]
const CHOICES = ['auto', 'site', ...APPS.map(app => app.key)].join('|')
export const WORKSPACE_NAME = 'Legan CI check'
export const WORKSPACE_SLUGS = ['legancicheck', 'legan-ci-check']
const ADDRESSES = WORKSPACE_SLUGS.map(slug => `/${slug}`).join(' or ')
export const SECRET = 'LEGAN_LIVE_SESSION'
export const STEPS = join(import.meta.dirname, 'live', 'check.steps')
export const SKIPPED = `skipped: ${SECRET} is not set, so nothing was checked. The lead mints it once with node ci/verify.mjs live mint and stores it as the ${SECRET} secret of the live-check environment.`

export const USAGE = `Usage:
  node ci/verify.mjs live check [--address ${CHOICES}] [--out <dir>] [--json]
  node ci/verify.mjs live check --stack [--out <dir>] [--json]
  node ci/verify.mjs live links [--json]
  node ci/verify.mjs live mint --site <origin> --email <address> --out <file>

check first follows old links from ${LIVE_SITE}, as links does, then walks the live app with the steps in ci/verify/live/check.steps, signed in with the session in the
${SECRET} environment variable, and prints pass or fail with the failing lines. It drives only a session whose
workspace is "${WORKSPACE_NAME}" at ${ADDRESSES}, and refuses any other. Without ${SECRET} it prints why it
skipped and exits 0. --address says where to walk: auto, the default, asks ${LIVE_SITE} whether it sends people on
to the main app and walks the address people use now; the links before that walk open every other app too. site is
${LIVE_SITE}. An app's name walks that app: the main one with the same steps, another one by its first page at its own
address, which needs the split. --stack starts a fresh local stack instead, signs in a new account there with the workspace
"${WORKSPACE_NAME}", and walks it the same way, so the check is proven with no secret. --out names the folder for
summary.json and the evidence that passes node ci/verify.mjs evidence --check; nothing else is copied there.
The .github/workflows/live.yml workflow runs it; node ci/dev.mjs live starts that workflow.

links needs no secret: signed out, it follows old links from ${LIVE_SITE} and checks that they end on the same page,
and that install.sh and /api/health answer 200 without a redirect. In check the session follows one too, in a browser.

mint is for the lead, once, and again when a check says the session expired or after node ci/ops.mjs move split, where
only a sign-in at ${hostOf(LIVE_SITE)} counts. It sends the sign-in code to
<address>, asks for the code on the terminal, creates the workspace "${WORKSPACE_NAME}" when the account has none,
refuses unless its address is ${ADDRESSES}, and writes the session to <file> with mode 600.
Neither command prints the session.`

const OPTIONS = { address: { type: 'string' }, stack: { type: 'boolean' }, out: { type: 'string' }, json: { type: 'boolean' }, site: { type: 'string' }, email: { type: 'string' }, help: { type: 'boolean' } }

export function sessionFromEnv(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  const pair = text.replace(/^cookie:\s*/i, '').split(/[;\n]/).map(part => part.trim()).find(part => part.startsWith(`${SESSION_COOKIE}=`)) ?? text
  const token = pair.startsWith(`${SESSION_COOKIE}=`) ? pair.slice(SESSION_COOKIE.length + 1) : pair
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error(`${SECRET} is set but holds no session: it must be the bare value or the ${SESSION_COOKIE}=<value> pair`)
  return token
}

export function siteOf(text) {
  let url
  try {
    url = new URL(text)
  } catch {
    throw new Error(`--site "${text}" is not a URL`)
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('--site must be https, or http on localhost')
  return url.origin
}

export async function checkAccount(api) {
  const { status, data } = await api.json('GET', '/auth/session')
  if (status === 401) return { ok: false, code: 1, line: `the session is signed out or expired. It renews itself on every check, so it lapses only after 30 days without one, or when the split starts: there only a sign-in at ${hostOf(LIVE_SITE)} after its start counts. The lead mints a new one with node ci/verify.mjs live mint --site ${LIVE_SITE}.` }
  if (status !== 200) return { ok: false, code: 1, line: `${api.site} answered ${status} to the session check` }
  const workspace = data?.workspace
  if (!WORKSPACE_SLUGS.includes(workspace?.slug) || workspace?.name !== WORKSPACE_NAME) {
    return { ok: false, code: 2, line: `refused: the session does not sign in to the workspace "${WORKSPACE_NAME}" at ${ADDRESSES}, so this check drives nothing with it. Store only the CI check account's session in ${SECRET}.` }
  }
  return { ok: true, slug: workspace.slug }
}

export function filesHolding(dir, ...needles) {
  if (!existsSync(dir)) return []
  const wanted = needles.map(needle => Buffer.from(needle))
  const found = []
  const walk = at => {
    for (const name of readdirSync(at)) {
      const path = join(at, name)
      if (statSync(path).isDirectory()) walk(path)
      else {
        const bytes = readFileSync(path)
        if (wanted.some(needle => bytes.includes(needle))) found.push(path)
      }
    }
  }
  walk(dir)
  return found
}

export function failingLines(lines) {
  return lines.filter(line => !line.startsWith('ok ')).flatMap(line => line.split('\n')).map(line => line.trimEnd()).filter(Boolean)
}

export function summaryMarkdown({ verdict, target, line, sent, failing = [], passed = 0, total = 0 }) {
  return [
    `### live ${target}: ${verdict}`,
    '',
    line,
    ...(sent ? ['', `It sent ${sent}.`] : []),
    ...(total ? ['', `${passed} of ${total} steps passed.`] : []),
    ...(failing.length ? ['', '```', ...failing, '```'] : []),
    '',
  ].join('\n')
}

const sentOn = state => ['on', 'split'].includes(state)

export function addressOf(asked, { move, apps = APPS }) {
  const main = apps[0] ?? null
  if (asked && asked !== 'auto') {
    const app = apps.find(one => one.key === asked)
    if (!app && asked !== 'site') return { problem: `--address is ${['auto', 'site', ...apps.map(one => one.key)].join(' or ')}` }
    if (app && !app.main && move.state !== 'split') return { problem: `${app.name} has its own address only in the split, and ${moveLine(move)}` }
    if (app) return { site: app.address, app }
    if (move.state === 'split') return { problem: `the split is on, so ${hostOf(LIVE_SITE)} only offers the apps: walk ${main.key}, and the check opens the other apps too` }
    return move.state === 'on' ? { problem: `the move is on, so ${hostOf(LIVE_SITE)} sends the app to ${hostOf(main.address)}: walk ${main.key}` } : { site: LIVE_SITE, app: main }
  }
  if (sentOn(move.state)) return { site: main.address, app: main }
  return isSettled(move.state) ? { site: LIVE_SITE, app: main } : { problem: `${moveLine(move)}. Try again, or name the address with --address` }
}

const MAIN_LINKS = [`/${WORKSPACE_SLUGS[0]}/issues?from=old-link`, `/${WORKSPACE_SLUGS[0]}/settings/agents`]

export async function followLinks({ site, apps, move, both = sentOn(move) }) {
  const [main, ...others] = apps
  const steps = []
  const expect = (step, error) => steps.push({ step, ok: !error, ...(error ? { error } : {}) })
  const stays = async (origin, path, words) => {
    const res = await look(origin, path)
    expect(`signed out: ${hostOf(origin)}${path} ${words}`, servedAt(origin, res) ? null : `it answered ${answerOf(res)}`)
  }
  const goes = async (from, to, path) => {
    const res = await look(from, path)
    const right = res.status === 302 && res.location === to + path
    expect(`signed out: ${hostOf(from)}${path} goes to the same page at ${hostOf(to)}`, right ? null : `it answered ${answerOf(res)}`)
    return right
  }
  const follow = async (from, to, path) => { if (await goes(from, to, path)) await stays(to, path, 'is a page') }
  for (const path of [...MAIN_LINKS, '/login']) {
    if (move === 'on' || (move === 'split' && path !== '/login')) await follow(site, main.address, path)
    else await stays(site, path, 'stays')
  }
  if (move === 'split') for (const app of others) {
    await follow(site, app.address, app.link)
    await goes(main.address, app.address, app.link)
    await goes(app.address, main.address, MAIN_LINKS[0])
  }
  const places = placesOf(apps)
  if (sentOn(move)) for (const place of places.filter(one => one.isOld)) await goes(place.address, sendsTo(place, apps, move), place.app.link)
  const used = places.filter(place => (move === 'split' ? true : both && place.app.main))
  for (const origin of [site, ...used.map(place => place.address)]) for (const path of ['/install.sh', '/api/health']) {
    const res = await look(origin, path)
    expect(`${hostOf(origin)}${path} answers 200 without a redirect`, res.status === 200 ? null : `it answered ${answerOf(res)}`)
  }
  return steps
}

const pageOf = (app, slug) => `/${slug}/${app.link.split(/[/?]/)[2]}`

export const signedLinkSteps = ({ site, apps, move, slug }) => {
  const [main, ...others] = apps
  const path = pageOf(main, slug)
  return [
    `open ${path}?from=old-link`, `url ${sentOn(move) ? main.address : site}${path}`, 'drawn',
    ...(move === 'split' ? [...others.flatMap(app => [`open ${pageOf(app, slug)}`, `url ${app.address}${pageOf(app, slug)}`, 'drawn']), `open /${slug}?choose`, `url ${site}/${slug}`, ...apps.map(app => `find link ~${app.name}`)] : []),
  ]
}

export const ownSteps = (app, slug) => [`open ${pageOf(app, slug)}`, `url ${app.address}${pageOf(app, slug)}`, 'drawn', `shot ${app.key}`]

export const signedPlaces = ({ apps, move }) => (sentOn(move) ? apps.filter(app => app.main || move === 'split').map(app => app.address) : [])

export const signedAt = (places, start = openBrowser) => async () => {
  const page = await start()
  return Object.create(page, { setSession: { value: async (origin, session) => {
    for (const at of new Set([origin, ...places])) await page.setSession(at, session)
  } } })
}

async function followSigned({ site, apps, move, token, slug }) {
  const keep = mkdtempSync(join(tmpdir(), 'legan-live-session-'))
  const file = join(keep, 'session')
  try {
    writeSessionFile(file, token)
    const target = liveTarget({ site, cookieFile: file, slug })
    const dir = newDriveDir(target.root)
    try {
      const { results } = await driveSteps(target, parseSteps(signedLinkSteps({ site, apps, move, slug })), { dir, timeout: 15_000, open: signedAt(signedPlaces({ apps, move })) })
      return results.map(result => ({ step: `signed in: ${result.step}`, ok: result.ok, ...(result.ok ? {} : { error: result.error, near: result.near }) }))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  } finally {
    rmSync(keep, { recursive: true, force: true })
  }
}

async function liveNow() {
  const next = await readNext(APPS)
  const apps = asSwitched(APPS, next)
  return { apps, move: apps.length ? await readMove(LIVE_SITE, apps) : { state: 'never', detail: '' } }
}

async function links(values, io) {
  const done = (verdict, code, line, result) => report({ io, values, out: null, target: 'links', verdict, code, line, result })
  try {
    return await walkLinks(done)
  } catch (error) {
    if (!(error instanceof DailyLimit)) throw error
    return done('failed', 1, `${error.message}.`)
  }
}

async function walkLinks(done) {
  const { apps, move } = await liveNow()
  if (!isSettled(move.state)) return done('failed', 1, `${moveLine(move)}.`)
  const steps = await followLinks({ site: LIVE_SITE, apps, move: move.state })
  const passed = steps.every(step => step.ok)
  return done(passed ? 'passed' : 'failed', passed ? 0 : 1, `${moveLine(move)}, ${passed ? 'and every old link ends where it should, signed out' : 'and an old link or a file that must stay is wrong'}.`, { steps })
}

async function walk({ site, app = null, places = [], token, slug, out, io }) {
  const keep = mkdtempSync(join(tmpdir(), 'legan-live-session-'))
  const file = join(keep, 'session')
  const lines = []
  let result
  try {
    writeSessionFile(file, token)
    const steps = app && !app.main ? join(keep, `${app.key}.steps`) : STEPS
    if (steps !== STEPS) writeFileSync(steps, `${ownSteps(app, slug).join('\n')}\n`)
    const said = { out: line => lines.push(line), err: line => lines.push(line), env: io.env, cwd: repo, open: signedAt(places) }
    const code = await drive(['--site', site, '--cookie-file', file, '--slug', slug, '--steps', steps, '--json'], said)
    const json = lines.map(line => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    }).find(value => value && 'ok' in value)
    result = { code, dir: json?.dir ?? null, steps: json?.steps ?? [], other: lines.filter(line => !line.startsWith('{')) }
  } finally {
    rmSync(keep, { recursive: true, force: true })
  }
  const holding = result.dir ? filesHolding(result.dir, token, familyTag(token)) : []
  if (holding.length) {
    rmSync(result.dir, { recursive: true, force: true })
    return { ...result, code: 1, dir: null, leaked: holding.length }
  }
  if (result.dir && out) {
    const checked = spawnSync(process.execPath, [join(repo, 'ci', 'verify.mjs'), 'evidence', result.dir, '--check', '--copy-to', join(out, 'evidence')], { cwd: repo, encoding: 'utf8', env: { ...io.env, [SECRET]: '' } })
    io.out((checked.stdout ?? '').trim())
    if (checked.status !== 0) return { ...result, code: Math.max(result.code, 1), refused: (checked.stdout + checked.stderr).trim() }
  }
  return result
}

function report({ io, values, out, target, verdict, code, line, result = null }) {
  const steps = result?.steps ?? []
  const failing = result ? [
    ...steps.filter(step => !step.ok).flatMap(step => [`FAIL ${step.step}`, `     ${step.error}`, ...(step.near?.length ? [`     on screen: ${step.near.join(' | ')}`] : []), ...(step.shot ? [`     picture: ${step.shot} in the evidence folder`] : [])]),
    ...(steps.length ? [] : failingLines(result.other ?? [])),
  ] : []
  const record = { target, verdict, code, line, ...(target === 'stack' ? {} : { sent: sentLine(PUBLIC) }), passed: steps.filter(step => step.ok).length, total: steps.length, failing }
  if (out) {
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'summary.json'), `${JSON.stringify(record, null, 2)}\n`)
  }
  if (io.env.GITHUB_STEP_SUMMARY) appendFileSync(io.env.GITHUB_STEP_SUMMARY, summaryMarkdown(record))
  if (values.json) io.out(JSON.stringify(record))
  else {
    for (const failed of failing) io.out(failed)
    if (record.sent) io.out(`sent    ${record.sent}`)
    io.out(`live ${target}: ${verdict}. ${line}`)
  }
  return code
}

async function check(values, io) {
  const out = values.out ? resolve(io.cwd, values.out) : null
  const target = values.stack ? 'stack' : 'site'
  let followed = []
  const done = (verdict, code, line, result) => report({ io, values, out, target, verdict, code, line, result: followed.length ? { ...result, steps: [...followed, ...(result?.steps ?? [])] } : result })
  let token
  let site = LIVE_SITE
  let started = null
  let move = null
  let apps = APPS
  let app = null
  try {
    if (values.stack) {
      started = await stackUp({ build: true })
      io.out(`stack ${started.run} up in ${started.seconds} s at commit ${started.commit.slice(0, 7)}`)
      const signed = await signInLocal(readState(started.run), { workspace: WORKSPACE_NAME })
      site = started.site
      token = signed.token
    } else {
      try {
        token = sessionFromEnv(io.env[SECRET])
      } catch (error) {
        return done('refused', 2, error.message)
      }
      delete process.env[SECRET]
      if (!token) return done('skipped', 0, SKIPPED)
      ;({ apps, move } = await liveNow())
      const chosen = addressOf(values.address, { move, apps })
      if (chosen.problem) return done('refused', 2, chosen.problem)
      ;({ site, app } = chosen)
    }
    const account = await checkAccount(client(site, token))
    if (!account.ok) return done(account.code === 2 ? 'refused' : 'failed', account.code, account.line)
    if (!values.stack && isSettled(move.state)) {
      const from = { site: LIVE_SITE, apps, move: move.state }
      followed = [...await followLinks({ ...from, both: site !== LIVE_SITE }), ...await followSigned({ ...from, token, slug: account.slug })]
    }
    if (!values.stack && !isSettled(move.state)) followed = [{ step: 'every answer agrees on the move', ok: false, error: moveLine(move) }]
    const linked = followed.every(step => step.ok)
    const places = values.stack ? [] : signedPlaces({ apps, move: move.state })
    const result = await walk({ site, app, places, token, slug: account.slug, out, io })
    if (result.leaked) return done('failed', 1, `${result.leaked} evidence file${result.leaked === 1 ? '' : 's'} held the session, so the folder was deleted and nothing is uploaded`, result)
    if (result.refused) return done('failed', 1, `the evidence check refused the folder, so it is not uploaded: ${result.refused.split('\n').at(-1)}`, result)
    const passed = result.code === 0 && linked
    return done(passed ? 'passed' : 'failed', result.code || (linked ? 0 : 1), `${passed ? 'Every step passed' : 'A step failed'} on ${values.stack ? 'a local stack' : site} in the workspace /${account.slug}.`, result)
  } catch (error) {
    return done('failed', 1, error.message)
  } finally {
    if (started) await stackDown(started.run).catch(error => io.err(`stack down ${started.run} failed: ${error.message}`))
  }
}

async function signedOut(api) {
  const { status } = await api.json('POST', '/auth/sign-out')
  return [200, 204].includes(status) ? 'The session was signed out and not saved.' : `The session was not saved, but ${api.site} answered ${status} to the sign-out, so it is still open there until it expires.`
}

export async function mint({ site, email, file, ask, api = client(site) }) {
  const started = await api.json('POST', '/auth/start', { email })
  if (started.status !== 204) throw new Error(`${site} answered ${started.status} to the sign-in request${started.data?.error?.message ? `: ${started.data.error.message}` : ''}`)
  const code = String(await ask(`The sign-in code mailed to ${email}: `)).trim()
  const verified = await api.json('POST', '/auth/verify', { email, code })
  if (verified.status !== 200) throw new Error(`${site} refused the code (${verified.status}); run mint again for a new one`)
  if (!verified.data?.workspace) {
    const created = await api.json('POST', '/auth/workspace', { name: WORKSPACE_NAME })
    if (![200, 201].includes(created.status)) throw new Error(`${site} did not create the workspace "${WORKSPACE_NAME}" (${created.status}${created.data?.error?.code ? `, ${created.data.error.code}` : ''}). ${await signedOut(api)}`)
  }
  const account = await checkAccount(api)
  if (!account.ok) throw new Error(`${account.line} ${await signedOut(api)}`)
  writeSessionFile(file, api.session())
  return { slug: account.slug }
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [action, ...extra] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (action === 'check' && !extra.length && !values.site && !values.email && !(values.stack && values.address)) return check(values, io)
  if (action === 'links' && !extra.length && Object.keys(values).every(name => name === 'json')) return links(values, io)
  if (action === 'mint' && !extra.length && values.site && values.email && values.out && !values.stack) {
    let site
    try {
      site = siteOf(values.site)
    } catch (error) {
      io.err(error.message)
      return 2
    }
    const file = resolve(io.cwd, values.out)
    const prompt = createInterface({ input: process.stdin, output: process.stderr })
    try {
      const { slug } = await mint({ site, email: values.email, file, ask: question => prompt.question(question) })
      io.out(`signed in with the workspace "${WORKSPACE_NAME}" at ${site}/${slug}; the session is in ${file} (mode 600)`)
      io.out(`store it, then delete the file: gh secret set ${SECRET} --env live-check < ${file} && rm ${file}`)
      return 0
    } catch (error) {
      io.err(`live mint failed: ${error.message}`)
      return 1
    } finally {
      prompt.close()
    }
  }
  io.err(USAGE)
  return 2
}
