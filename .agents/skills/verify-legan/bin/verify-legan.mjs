#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { openBrowser } from '../../../../ci/verify/core/browser.mjs'
import { evidenceDir, evidenceRoot, ownsPid, readAccount, readState, saveAccount } from '../../../../ci/verify/core/runs.mjs'
import { proof } from '../../../../ci/verify/core/stack-control.mjs'
import { APP_READY, VERBS, createDriver, readSteps } from './steps.mjs'

const V = '.agents/skills/verify-legan/bin/verify-legan.mjs'
const USAGE = `Usage: node ${V} <command>

  drive <run> [--fresh] [--steps <file>] <step>...     drive the real screens; evidence goes to the run's folder
  drive --site <origin> --cookie-file <path> --slug <slug> <step>...   the same against a deployed site (lead only)
  journey <run> <file.mjs>                             run a script that exports default async function (kit)
  records <run> <collection> [field,...]               ids and chosen fields from the signed-in workspace
  mail <run>                                           mail the server sent: time, address, subject
  telegram <run>                                       what the bot sent on the stand-in Telegram

Start and stop runs with node ci/verify.mjs stack up|down, and check one with node ci/verify.mjs doctor <run>.

Steps:
${Object.entries(VERBS).map(([verb, what]) => `  ${verb.padEnd(34)} ${what}`).join('\n')}`

const fail = (message, code = 1) => {
  console.error(message)
  process.exit(code)
}
const print = value => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2))

async function signedFetch(run, path, init = {}) {
  const state = readState(run)
  const { session } = readAccount(run)
  if (!session) fail(`run ${run} has no signed-in account yet; drive it with the sign-in step first`)
  const headers = { cookie: `__Host-legan_session=${session}`, origin: state.site, ...(init.headers ?? {}) }
  return fetch(`${state.site}/api${path}`, { ...init, headers })
}

async function records(run, collection, fields) {
  const res = await signedFetch(run, '/sync/snapshot')
  if (res.status !== 200) fail(`snapshot answered ${res.status}`)
  const wanted = (fields ?? 'name,title,state,status,kind').split(',')
  const rows = (await res.json()).records.filter(r => r.collection === collection && !r.deleted)
  print(rows.map(r => Object.fromEntries([['id', r.id], ...wanted.filter(f => r.data?.[f] !== undefined).map(f => [f, typeof r.data[f] === 'string' ? r.data[f].slice(0, 80) : r.data[f]])])))
}

async function controlGet(run, route) {
  const state = readState(run)
  print(await fetch(`${state.control}${route}`).then(r => r.json()))
}

function driveDir(root) {
  mkdirSync(root, { recursive: true })
  const n = readdirSync(root).filter(f => /^\d+-drive$/.test(f)).length + 1
  const dir = join(root, `${String(n).padStart(2, '0')}-drive`)
  mkdirSync(dir)
  return dir
}

async function withDriver({ run, values }, use) {
  let site, account, control, live = false, root
  if (values.site) {
    if (!values['cookie-file'] || !values.slug) fail('live driving needs --cookie-file <path> and --slug <workspace>', 64)
    site = new URL(values.site).origin
    const raw = readFileSync(values['cookie-file'], 'utf8').trim().split('\n').find(l => l.trim() && !l.startsWith('#')) ?? ''
    const pair = raw.replace(/^cookie:\s*/i, '').split(';').map(p => p.trim()).find(p => p.startsWith('__Host-legan_session=')) ?? raw
    account = { slug: values.slug, session: pair.includes('=') ? pair.slice(pair.indexOf('=') + 1) : pair }
    live = true
    root = join(evidenceRoot, `live-${new Date().toISOString().slice(0, 10)}`)
  } else {
    const state = readState(run)
    if (!ownsPid(state.pid, run)) fail(`run ${run} is not up; node ci/verify.mjs doctor ${run} says why`, 2)
    site = state.site
    control = state.control
    account = values.fresh ? {} : readAccount(run)
    root = evidenceDir(run)
  }
  const dir = driveDir(root)
  const page = await openBrowser()
  if (account.session) await page.setSession(site, account.session)
  const save = next => run && saveAccount(run, next)
  const driver = createDriver({ page, site, dir, account, control, live, saveAccount: save, timeout: Number(values.timeout ?? 8000) })
  try {
    return await use({ page, driver, dir, site, account, live })
  } finally {
    if (!live && account.session) save({ ...account, session: (await page.session(site).catch(() => null)) ?? account.session })
    await page.close()
  }
}

async function drive(run, steps, values) {
  if (!steps.length) fail('name at least one step; --help lists them', 64)
  await withDriver({ run, values }, async ({ page, driver, dir, live }) => {
    const results = []
    for (const [index, step] of steps.entries()) {
      const started = Date.now()
      page.log.calls.length = page.log.errors.length = page.log.failed.length = 0
      try {
        const out = await driver.run(step)
        const at = await page.js('location.pathname + location.search').catch(() => '')
        const result = { step, ok: true, ms: Date.now() - started, at, ...(out ? { out } : {}), calls: [...page.log.calls], errors: [...new Set(page.log.errors)], failed: [...new Set(page.log.failed)] }
        results.push(result)
        console.log(`ok   ${step}${out?.shot ? ` -> ${join(dir, out.shot)}` : ''}${result.calls.length ? ` | ${result.calls.join(', ')}` : ''}${result.errors.length ? ` | errors: ${result.errors.join(' / ')}` : ''}`)
      } catch (error) {
        const shot = await driver.shot(`failed-step-${index + 1}`).catch(() => null)
        const near = await driver.nearby(step.split(' ').slice(1).join(' ')).catch(() => [])
        results.push({ step, ok: false, ms: Date.now() - started, error: error.message, near, shot, errors: [...new Set(page.log.errors)], failed: [...new Set(page.log.failed)] })
        console.log(`FAIL ${step}\n     ${error.message}\n     on screen: ${near.join(' | ')}\n     picture: ${shot ? join(dir, shot) : 'none'}`)
        break
      }
    }
    writeFileSync(join(dir, 'steps.json'), JSON.stringify(results, null, 2) + '\n')
    const passed = results.every(r => r.ok) && results.length === steps.length
    if (!live) proof(run, `- ${dir.split('/').at(-1)}: ${passed ? 'passed' : 'failed'} (${results.filter(r => r.ok).length}/${steps.length} steps), ${dir}`)
    console.log(`${passed ? 'passed' : 'failed'}: ${join(dir, 'steps.json')}`)
    if (!passed) process.exitCode = 1
  })
}

async function journey(run, file, values) {
  const { default: script } = await import(pathToFileURL(resolve(file)).href)
  await withDriver({ run, values }, async ({ page, driver, dir, site, account }) => {
    const kit = {
      page, site, dir, account, step: driver.run, shot: driver.shot, ready: () => page.js(APP_READY),
      api: async (method, path, body) => {
        const res = await signedFetch(run, path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
        return { status: res.status, data: await res.json().catch(() => null) }
      },
      records: async collection => (await (await signedFetch(run, '/sync/snapshot')).json()).records.filter(r => r.collection === collection && !r.deleted),
      note: line => proof(run, `- ${line}`),
    }
    try {
      await script(kit)
      proof(run, `- journey ${file}: passed, ${dir}`)
      console.log(`passed: ${dir}`)
    } catch (error) {
      await driver.shot('journey-failed').catch(() => {})
      proof(run, `- journey ${file}: failed (${error.message}), ${dir}`)
      console.log(`FAIL ${error.message}\n${dir}`)
      process.exitCode = 1
    }
  })
}

let parsed
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      fresh: { type: 'boolean' }, steps: { type: 'string' }, timeout: { type: 'string' },
      site: { type: 'string' }, 'cookie-file': { type: 'string' }, slug: { type: 'string' }, help: { type: 'boolean' },
    },
  })
} catch (error) {
  fail(`${error.message}\n\n${USAGE}`, 64)
}
const { values, positionals: [command, ...rest] } = parsed
if (!command || values.help) {
  print(USAGE)
} else if (command === 'drive') {
  const run = values.site ? null : rest.shift()
  await drive(run, [...(values.steps ? readSteps(values.steps) : []), ...rest], values)
} else if (command === 'journey') await journey(rest[0], rest[1], values)
else if (command === 'records') await records(rest[0], rest[1], rest[2])
else if (command === 'mail') await controlGet(rest[0], '/mail')
else if (command === 'telegram') await controlGet(rest[0], '/telegram')
else fail(`unknown command ${command}\n\n${USAGE}`, 64)
