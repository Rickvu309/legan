import { parseArgs } from 'node:util'
import { FACTORY_LINK, NEVER_REDIRECT, OLD_LINK, answerOf, hostOf, isRedirect, isSettled, isSplit, isUsed, keptProblem, moveLine, pageProblem, readMove, readSaves, refusedLine, signInProblem } from './ops/release/address.mjs'
import { ask } from './ops/release/platform.mjs'

const USAGE = 'Usage: node ci/smoke.mjs <site origin> [--task <second site origin>] [--factory <third site origin>] [--move on|split|back|never] [--backend <direct backend origin>] [--version <expected version>] [--site-version <expected site commit>] [--timeout <ms>]'
const PROBE_ORIGIN = 'https://smoke.invalid'

export async function smoke({ site, origin = site, task = null, factory = null, move = null, needTask = false, needFactory = false, backend, version, siteVersion, timeout = 15_000 }) {
  const results = []
  const check = async (name, run) => {
    try {
      results.push({ name, ok: true, detail: await run() })
    } catch (error) {
      results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) })
    }
  }
  const request = async (base, path, init = {}) => {
    const url = new URL(path, base)
    let response
    try {
      response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeout), ...init })
    } catch (error) {
      throw new Error(`${init.method ?? 'GET'} ${url} did not answer: ${error.cause?.code ?? error.cause?.errors?.[0]?.code ?? error.cause?.message ?? error.message}`)
    }
    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {}
    return { status: response.status, type: response.headers.get('content-type') ?? '', json, text }
  }
  const describe = res => (res.json?.error?.code ? `${res.status} ${res.json.error.code}` : String(res.status))
  const probe = { method: 'POST', headers: { origin: PROBE_ORIGIN, 'content-type': 'application/json' }, body: '{}' }
  const stamped = async base => {
    const res = await request(base, '/version.json')
    if (res.status !== 200 || typeof res.json?.commit !== 'string') throw new Error(`expected 200 with a commit from ${base}/version.json, got ${describe(res)}`)
    if (res.json.commit !== siteVersion) throw new Error(`expected site commit ${siteVersion}, got ${res.json.commit}`)
    if (res.json.dirty) throw new Error(`the site was built from ${res.json.commit} with uncommitted changes`)
    return `the Worker serves commit ${res.json.commit}`
  }
  const saves = async (base, from) => {
    const found = await readSaves(base, { origin: from, timeout })
    if (found.saves === 'refused') throw new Error(refusedLine(base, { [task]: 'TASK_ORIGIN', [factory]: 'FACTORY_ORIGIN' }[base]))
    if (found.saves === 'unknown') throw new Error(`whether ${hostOf(base)} can save is unknown: ${found.detail}`)
    return `the backend accepts changes from ${hostOf(from)}`
  }
  const stays = async base => {
    const answers = await Promise.all(NEVER_REDIRECT.map(async path => [path, await ask(base, path, { timeout })]))
    const moved = answers.filter(([, res]) => isRedirect(res.status))
    if (moved.length) throw new Error(`${moved.map(([path, res]) => `${hostOf(base)}${path} answered ${answerOf(res)}`).join('; ')}. These paths must never redirect: a redirect on /api disconnects every connected computer for good`)
    return `${NEVER_REDIRECT.join(' ')} answer without a redirect`
  }
  const health = async base => {
    const res = await request(base, '/api/health')
    if (res.json?.error?.code === 'backend_unavailable') throw new Error('the Worker has no BACKEND_ORIGIN, so it answered 503 backend_unavailable')
    if (res.status !== 200 || res.json?.ok !== true) throw new Error(`expected 200 with ok true, got ${describe(res)} ${res.text.slice(0, 200)}`)
    if (version && res.json.version !== version) throw new Error(`expected version ${version}, got ${res.json.version}`)
    return `200 ok, version ${res.json.version}, db ${res.json.db}`
  }

  await check('landing', async () => {
    const res = await request(site, '/')
    if (res.status !== 200) throw new Error(`expected 200 from ${site}/, got ${res.status}`)
    if (!res.type.includes('text/html')) throw new Error(`expected an HTML page, got ${res.type || 'no content type'}`)
    return '200 text/html'
  })
  if (siteVersion) {
    await check('site version', () => stamped(site))
  }
  await check('site health', () => health(site))
  await check('site edge secret', async () => {
    const res = await request(site, '/api/edge-probe', probe)
    if (res.status === 403 && res.json?.error?.code === 'origin_refused') return 'the Worker sends the secret the backend expects'
    if (res.status === 404 && res.json?.error?.code === 'not_found') throw new Error("the backend refused the Worker's request: EDGE_SECRET on the Worker does not match EDGE_SECRET on the backend")
    throw new Error(`expected 403 origin_refused, got ${describe(res)}`)
  })
  await check('site saves', () => saves(site, origin))
  await check('site redirects', () => stays(site))
  if (task) {
    const found = await readMove(site, task, { factory, timeout })
    await check('move', async () => {
      if (!isSettled(found.state) || (move && found.state !== move)) throw new Error(`${moveLine(found)}${move && found.state !== move ? `, expected ${move}` : ''}`)
      return `${moveLine(found)}: ${found.state === 'split' ? `${OLD_LINK} goes to ${hostOf(task)}, ${FACTORY_LINK} to ${hostOf(factory)}, and /login stays` : `${hostOf(site)}/login and ${OLD_LINK} ${found.state === 'on' ? `go to ${hostOf(task)}` : 'stay'}`}`
    })
    const from = results.length
    const appPage = async (own, app) => {
      const problem = await pageProblem(own, true, { timeout })
      if (problem) throw new Error(`${hostOf(own)}${problem.path} answered ${answerOf(problem.res)}: expected / to go to its own /login, and /login to be a page or to hand over to the one sign-in with /login?here a page`)
      if (found.state !== 'split') return '/ goes to /login, 200 text/html'
      const end = `${site}/login?app=${app}`
      const lost = await signInProblem(own, end, { timeout })
      if (lost) throw new Error(`${hostOf(own)}/login ended at ${lost.at}, which answered ${answerOf(lost.res)}: expected it to end on the page ${end}, the one sign-in`)
      return `/ goes to /login, which ends on the one sign-in at ${hostOf(site)}/login?app=${app}`
    }
    await check('task page', () => appPage(task, 'task'))
    if (siteVersion) await check('task version', () => stamped(task))
    await check('task health', () => health(task))
    await check('task saves', () => saves(task, task))
    await check('kept page', async () => {
      const used = isUsed(found.state)
      const all = [site, task, factory].filter(Boolean)
      for (const base of all.filter(one => one !== factory || found.state === 'split')) {
        const res = await ask(base, '/kept', { timeout })
        const problem = used ? keptProblem(res, all.filter(one => one !== base)) : res.status === 404 ? null : `/kept answered ${answerOf(res)}, expected 404 before the move`
        if (problem) throw new Error(`${hostOf(base)}: ${problem}`)
      }
      return used ? 'each address lets only our other addresses frame it' : '404 at both addresses before the move'
    })
    if (!needTask && found.state === 'never') for (const result of results.slice(from)) if (!result.ok) Object.assign(result, { ok: true, note: true, detail: `${result.detail}. Nobody is sent to ${hostOf(task)} before the move` })
    await check('task redirects', () => stays(task))
    if (factory) {
      const split = isSplit(found.state)
      const start = results.length
      await check('factory page', async () => {
        if (split) return appPage(factory, 'factory')
        const problem = await pageProblem(factory, true, { timeout, sendsTo: task })
        if (problem) throw new Error(`${hostOf(factory)}${problem.path} answered ${answerOf(problem.res)}: expected / to go to ${hostOf(task)} until the split`)
        return `/ goes to ${hostOf(task)} until the split`
      })
      if (siteVersion) await check('factory version', () => stamped(factory))
      await check('factory health', () => health(factory))
      await check('factory saves', () => saves(factory, factory))
      if (!needFactory && !split) for (const result of results.slice(start)) if (!result.ok) Object.assign(result, { ok: true, note: true, detail: `${result.detail}. Nobody is sent to ${hostOf(factory)} before the split` })
      await check('factory redirects', () => stays(factory))
    }
  }
  if (backend) {
    await check('backend health', () => health(backend))
    await check('backend refuses', async () => {
      const res = await request(backend, '/api/edge-probe', probe)
      if (res.status === 404 && res.json?.error?.code === 'not_found') return 'a request without the edge secret gets 404'
      if (res.status === 403) throw new Error('the backend served a request without the edge secret: EDGE_SECRET is not set on the backend')
      throw new Error(`expected 404 not_found, got ${describe(res)}`)
    })
  }
  return results
}

export const smokeLine = ({ name, ok, note, detail }) => `${note ? 'note' : ok ? 'pass' : 'fail'}  ${name.padEnd(16)}  ${detail}`

async function main() {
  let parsed
  try {
    parsed = parseArgs({ options: { task: { type: 'string' }, factory: { type: 'string' }, move: { type: 'string' }, backend: { type: 'string' }, version: { type: 'string' }, 'site-version': { type: 'string' }, timeout: { type: 'string' } }, allowPositionals: true })
  } catch {
    parsed = null
  }
  const site = parsed?.positionals.length === 1 ? parsed.positionals[0] : null
  const timeout = parsed?.values.timeout === undefined ? 15_000 : Number(parsed.values.timeout)
  const task = parsed?.values.task ?? null
  const factory = parsed?.values.factory ?? null
  const move = parsed?.values.move ?? null
  if (!site || !URL.canParse(site) || (task && !URL.canParse(task)) || (factory && (!task || !URL.canParse(factory))) || (move === 'split' && !factory) || (move && (!task || !isSettled(move))) || (parsed.values.backend && !URL.canParse(parsed.values.backend)) || !(timeout > 0)) {
    console.error(USAGE)
    process.exit(2)
  }
  const results = await smoke({ site: new URL(site).origin, task: task && new URL(task).origin, factory: factory && new URL(factory).origin, needFactory: move === 'split', move, needTask: ['on', 'split'].includes(move), backend: parsed.values.backend, version: parsed.values.version, siteVersion: parsed.values['site-version'], timeout })
  for (const result of results) console.log(smokeLine(result))
  const failed = results.filter(result => !result.ok).length
  console.log(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`)
  process.exit(failed ? 1 : 0)
}

if (import.meta.main) await main()
