import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { openBrowser } from './browser.mjs'
import { createDriver } from './driver.mjs'
import { startEvidence } from './evidence.mjs'
import { createRequestCount, requestLines } from './public-requests.mjs'
import { writeSessionFile } from './session.mjs'
import { PLACES } from './steps.mjs'
import { evidenceDir, evidenceRoot, ownsPid, readAccount, readState, saveAccount, scratchDir } from './runs.mjs'

export function newDriveDir(root) {
  mkdirSync(root, { recursive: true })
  const n = readdirSync(root).filter(f => /^\d+-drive$/.test(f)).length + 1
  const dir = join(root, `${String(n).padStart(2, '0')}-drive`)
  mkdirSync(dir)
  return dir
}

export function readCookieFile(file) {
  const raw = readFileSync(file, 'utf8').trim().split('\n').find(l => l.trim() && !l.startsWith('#')) ?? ''
  const pair = raw.replace(/^cookie:\s*/i, '').split(';').map(p => p.trim()).find(p => p.startsWith('__Host-legan_session=')) ?? raw
  return pair.includes('=') ? pair.slice(pair.indexOf('=') + 1) : pair
}

const setupError = error => Object.assign(error, { code: 2 })

export function localTarget(run, { fresh = false, keepAccount = true } = {}) {
  let state
  try {
    state = readState(run)
  } catch (error) {
    throw setupError(error)
  }
  if (!ownsPid(state.pid, run)) throw Object.assign(new Error(`run ${run} is not up; node ci/verify.mjs doctor ${run} says why`), { code: 2 })
  return {
    run, live: false, site: state.site, apps: state.apps ?? null, control: state.control, commit: state.commit ?? null, root: evidenceDir(run),
    account: fresh ? {} : readAccount(run),
    save: keepAccount ? next => saveAccount(run, next) : () => {},
  }
}

export function appsOf(named = []) {
  if (!named.length) return null
  return Object.fromEntries(named.map(one => {
    const [, name, origin] = /^([a-z]+)=(https?:\/\/.+)$/.exec(one) ?? []
    if (!name || name === 'site' || !PLACES.includes(name)) throw setupError(new Error(`--app "${one}" reads as <name>=<origin>, with a name of ${PLACES.filter(place => place !== 'site').join(', ')}`))
    return [name, new URL(origin).origin]
  }))
}

export function liveTarget({ site, cookieFile, slug, apps = null, newEmail = null }) {
  if (newEmail) {
    if (!cookieFile || slug) throw setupError(new Error('--new-email goes with --cookie-file <path>, where the new session is kept, and without --slug'))
    if (existsSync(cookieFile)) throw setupError(new Error(`${cookieFile} exists already; --new-email writes a new session file`))
    return {
      run: null, live: true, site: new URL(site).origin, apps, control: null, commit: null, newEmail,
      root: join(evidenceRoot, `live-${new Date().toISOString().slice(0, 10)}`),
      cookieFile, account: {},
      save: ({ session }) => writeSessionFile(cookieFile, session.split(';')[0]),
    }
  }
  if (!cookieFile || !slug) throw Object.assign(new Error('live driving needs --cookie-file <path> and --slug <workspace>'), { code: 2 })
  return {
    run: null, live: true, site: new URL(site).origin, apps, control: null, commit: null,
    root: join(evidenceRoot, `live-${new Date().toISOString().slice(0, 10)}`),
    cookieFile, account: { slug, session: readCookieFile(cookieFile) },
    save: () => {},
  }
}

export const downloadsFor = (target, dir) => (target.run
  ? join(scratchDir(target.run), 'downloads', relative(target.root, dir).split(sep).join('-'))
  : join(tmpdir(), 'legan-verify-downloads', `live-${randomBytes(4).toString('hex')}`))

export async function withDriver(target, { dir, timeout = 8000, note, open = openBrowser }, use) {
  const page = await open()
  const { account } = target
  let driver = null
  try {
    if (account.session) await page.setSession(target.site, account.session)
    driver = createDriver({ page, site: target.site, apps: target.apps ?? null, dir, downloads: downloadsFor(target, dir), account, control: target.control, live: target.live, scratch: target.run ? scratchDir(target.run) : null, agent: target.agent ?? null, model: target.model ?? null, cookieFile: target.cookieFile ?? null, newEmail: target.newEmail ?? null, askCode: target.askCode ?? null, saveAccount: target.save, timeout, note: note ?? (line => appendFileSync(join(dir, '..', 'proof.md'), `- ${line}\n`)) })
    return await use({ page, driver })
  } finally {
    await driver?.restore().catch(() => {})
    if (!target.live && account.session) target.save({ ...account, session: (await page.session(target.site).catch(() => null)) ?? account.session })
    await page.close()
  }
}

const unique = list => [...new Set(list)]

export async function driveSteps(target, steps, { dir, timeout, note, say = () => {}, base = null, open }) {
  const evidence = await startEvidence(dir, { run: target.run, site: target.site, live: target.live, base, account: target.account })
  return withDriver(target, { dir, timeout, note, open }, async ({ page, driver }) => {
    const results = []
    const count = page.requestCount ?? createRequestCount()
    const unwatch = count.watchProcess()
    for (const [index, step] of steps.entries()) {
      const started = Date.now()
      if (step.verb === 'note') count.note(step.line)
      page.log.calls.length = page.log.errors.length = page.log.failed.length = 0
      try {
        const out = await driver.run(step)
        const at = await page.js('location.pathname + location.search').catch(() => '')
        const result = { step: step.said, ok: true, ms: Date.now() - started, at, ...(out ? { out } : {}), calls: [...page.log.calls], errors: unique(page.log.errors), failed: unique(page.log.failed) }
        if (/^click |: click |^fill /.test(step.said)) process.stderr.write(`CLICK ${result.ms}\n`)
        if (/Waiting for 1 sub-agent/.test(step.said)) process.stderr.write(`STEP ${step.said}: ${result.ms} ms\n`)
        results.push(result)
        say(`ok   ${step.said}${out?.shot ? ` -> ${join(dir, out.shot)}` : ''}${out?.picked ? ` | ${out.picked}` : ''}${result.calls.length ? ` | ${result.calls.join(', ')}` : ''}${result.errors.length ? ` | errors: ${result.errors.join(' / ')}` : ''}`)
      } catch (error) {
        const part = steps.slice(0, index).findLast(({ verb }) => verb === 'note')?.line
        const shot = await driver.shot(`failed-step-${index + 1}`).catch(() => null)
        const near = await driver.nearby(step.name ?? step.text ?? step.said.split(' ').slice(1).join(' ')).catch(() => [])
        results.push({ step: step.said, ok: false, ms: Date.now() - started, error: error.message, ...(part && { part }), near, shot, errors: unique(page.log.errors), failed: unique(page.log.failed) })
        say(`FAIL ${step.said}\n${part ? `     part: ${part}\n` : ''}     ${error.message}\n     on screen: ${near.join(' | ')}\n     picture: ${shot ? join(dir, shot) : 'none'}`)
        break
      }
    }
    unwatch()
    const requests = count.sums([target.site, ...Object.values(target.apps ?? {})])
    for (const line of requestLines(requests, steps.some(step => step.verb === 'note' && step.line.startsWith('walk step ')))) say(line)
    writeFileSync(join(dir, 'steps.json'), JSON.stringify(results, null, 2) + '\n')
    await evidence.finish(results, { planned: steps.map(step => step.said) })
    const passed = results.length === steps.length && results.every(r => r.ok)
    return { passed, results, dir, requests }
  })
}

const outcome = (results, index) => {
  const r = results[index]
  return r ? (r.ok ? 'pass' : 'fail') : 'not run'
}

export function compareSides(steps, before, after) {
  const rows = steps.map((step, i) => ({ step: step.said, before: outcome(before, i), after: outcome(after, i) }))
  const fixed = rows.filter(r => r.before === 'fail' && r.after === 'pass').map(r => r.step)
  const broke = rows.filter(r => r.before === 'pass' && r.after === 'fail').map(r => r.step)
  const afterPassed = rows.every(r => r.after === 'pass')
  const beforePassed = rows.every(r => r.before === 'pass')
  const verdict = !afterPassed ? 'the change fails' : !beforePassed && fixed.length ? 'fixed by this change' : 'no difference'
  return { verdict, fixed, broke, rows }
}

export function compareText({ base, after, comparison }) {
  const width = Math.max(4, ...comparison.rows.map(r => r.before.length))
  const lines = [`before ${base.commit} (${base.ref})  after ${after.commit ?? 'this tree'}`]
  for (const r of comparison.rows) lines.push(`  ${r.before.padEnd(width)}  ${r.after.padEnd(7)}  ${r.step}`)
  if (comparison.fixed.length) lines.push(`fixed: ${comparison.fixed.length} step${comparison.fixed.length === 1 ? '' : 's'} fail on the base and pass on this change. That is the proof of the fix.`)
  if (comparison.broke.length) lines.push(`broke: ${comparison.broke.length} step${comparison.broke.length === 1 ? '' : 's'} pass on the base and fail on this change: ${comparison.broke.join(' / ')}`)
  if (comparison.verdict === 'no difference') lines.push('no difference: every step does the same on the base and on this change, so these steps prove no fix')
  return lines
}
