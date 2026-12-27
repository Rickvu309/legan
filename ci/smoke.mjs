import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { appsIn, answerOf, asSwitched, hostOf, isNeeded, isNextSettled, isSettled, isUsed, keptProblem, moveLine, nextLine, placesOf, readMove, readNext, readPlace, readSaves, redirectProblem, refusedLine } from './ops/release/address.mjs'
import { DailyLimit, leaveOut, withinBudget } from './ops/release/budget.mjs'
import { answerWithin, ask } from './ops/release/platform.mjs'
import { readList } from './products.mjs'

const USAGE = 'Usage: node ci/smoke.mjs <site origin> [--app <product key>=<address>[,<earlier address>...]]... [--next <next address of the main app>] [--ready <product key>=<address>]... [--move on|split|back|never] [--backend <direct backend origin>] [--version <expected version>] [--site-version <expected site commit>] [--timeout <ms>]'
const PROBE_ORIGIN = 'https://smoke.invalid'

export async function smoke({ site, origin = site, apps: listed = [], move = null, needAt = null, backend, version, siteVersion, timeout = answerWithin.ms, looks = 5, once = new Map() }) {
  const results = []
  const next = await readNext(listed, { timeout })
  const apps = asSwitched(listed, next)
  const check = async (name, run) => {
    try {
      results.push({ name, ok: true, detail: await run() })
    } catch (error) {
      if (error instanceof DailyLimit) throw error
      results.push({ name, ok: false, detail: error instanceof Error ? error.message : String(error) })
    }
  }
  const request = async (base, path, init = {}) => {
    const res = await ask(base, path, { timeout, init, once })
    if (!res.status) throw new Error(`${init.method ?? 'GET'} ${new URL(path, base)} did not answer: ${res.failure}`)
    return res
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
    const found = await readSaves(base, { origin: from, timeout, once })
    if (found.saves === 'refused') throw new Error(refusedLine(base))
    if (found.saves === 'unknown') throw new Error(`whether ${hostOf(base)} can save is unknown: ${found.detail}`)
    return `the backend accepts changes from ${hostOf(from)}`
  }
  const stays = async base => {
    const problem = await redirectProblem(base, { timeout, once })
    if (problem) throw new Error(problem)
    return '/api, the installers and the runner answer without a redirect'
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
  if (next.state !== 'none') {
    await check('next address', async () => {
      if (!isNextSettled(next.state)) throw new Error(nextLine(next))
      return nextLine(next)
    })
    const read = results.at(-1)
    if (!read.ok && next.state === 'unknown' && next.isEmpty) Object.assign(read, { ok: true, note: true, detail: `${read.detail}. Nobody was ever sent there` })
  }
  if (apps.length) {
    const found = await readMove(site, apps, { timeout, samples: looks, once })
    const { state } = found
    await check('move', async () => {
      if (!isSettled(state) || (move && state !== move)) throw new Error(`${moveLine(found)}${move && state !== move ? `, expected ${move}` : ''}`)
      const links = state === 'split' ? `${apps.map(app => `${app.link} goes to ${hostOf(app.address)}`).join(', ')}, and /login stays` : `${hostOf(site)}/login and ${apps[0].link} ${state === 'on' ? `go to ${hostOf(apps[0].address)}` : 'stay'}`
      return `${moveLine(found)}: ${links}`
    })
    const places = placesOf(apps)
    for (const seen of await Promise.all(places.map(place => readPlace({ site, apps, place, state, version, siteVersion, timeout, once })))) {
      const wanted = seen.needed || (needAt && places.some(place => place.address === seen.address && isNeeded(place, needAt)))
      const wrong = [...seen.problems, seen.redirects].filter(Boolean).join('; ')
      const isNote = !wanted && !seen.redirects && seen.problems.length > 0
      results.push({ name: seen.name, ok: !wrong || isNote, ...(isNote && { note: true }), refused: seen.refused && !isNote, detail: wrong ? `${hostOf(seen.address)}: ${wrong}${isNote ? `. ${seen.nobody}` : ''}` : seen.fine })
    }
    let ahead = null
    await check('kept page', async () => {
      const used = isUsed(state)
      const all = [site, ...places.map(place => place.address)]
      for (const base of state === 'split' ? all : [site, apps[0].address]) {
        const res = await ask(base, '/kept', { timeout, once })
        const problem = used ? keptProblem(res, all.filter(one => one !== base)) : res.status === 404 ? null : `/kept answered ${answerOf(res)}, expected 404 before the move`
        if (problem && places.some(place => place.isReady && place.address === base)) ahead = `${hostOf(base)}: ${problem}. Nobody is sent there before it opens`
        else if (problem && base === apps[0].next && next.isEmpty) ahead = `${hostOf(base)}: ${problem}. Nobody was ever sent there`
        else if (problem) throw new Error(`${hostOf(base)}: ${problem}`)
      }
      if (ahead) return ahead
      return used ? 'each address lets only our other addresses frame it' : `404 at ${hostOf(site)} and ${hostOf(apps[0].address)} before the move`
    })
    const kept = results.at(-1)
    if (kept.ok && ahead) kept.note = true
    if (!kept.ok && state === 'never' && !needAt) Object.assign(kept, { ok: true, note: true, detail: `${kept.detail}. Nobody is sent to ${hostOf(apps[0].address)} before the move` })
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

function appsNamed(named, list, next, waiting) {
  const known = appsIn(list)
  const apps = named.map(text => {
    const [key, ...rest] = text.split('=')
    const app = known.find(one => one.key === key)
    const addresses = rest.join('=').split(',')
    return app && addresses.every(address => URL.canParse(address)) ? { ...app, next: app.main && next ? new URL(next).origin : undefined, address: new URL(addresses[0]).origin, old: addresses.slice(1).map(address => new URL(address).origin) } : null
  })
  const ready = waiting.map(text => {
    const [key, ...rest] = text.split('=')
    const product = list.products.find(one => one.key === key)
    return product && URL.canParse(rest.join('=')) ? { key, name: product.name, home: product.home, address: new URL(rest.join('=')).origin } : null
  })
  if (![...apps, ...ready].every(Boolean) || apps.filter(app => app.main).length !== 1) return null
  return apps.map(({ ready: _, ...app }) => ({ ...app, ...(app.main && ready.length && { ready }) })).sort((a, b) => b.main - a.main)
}

async function main(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: { app: { type: 'string', multiple: true }, next: { type: 'string' }, ready: { type: 'string', multiple: true }, move: { type: 'string' }, backend: { type: 'string' }, version: { type: 'string' }, 'site-version': { type: 'string' }, timeout: { type: 'string' } }, allowPositionals: true })
  } catch {
    parsed = null
  }
  const values = parsed?.values ?? {}
  const site = parsed?.positionals.length === 1 && URL.canParse(parsed.positionals[0]) ? new URL(parsed.positionals[0]).origin : null
  const timeout = values.timeout === undefined ? answerWithin.ms : Number(values.timeout)
  const move = values.move ?? null
  const list = readList(join(import.meta.dirname, '..'))
  const apps = values.app ? appsNamed(values.app, list, values.next, values.ready ?? []) : site === list.site ? appsIn(list) : []
  if (!site || !apps || (values.next && (!values.app || !URL.canParse(values.next))) || (values.ready && !values.app) || (move && (!apps.length || !isSettled(move))) || (values.backend && !URL.canParse(values.backend)) || !(timeout > 0)) {
    io.err(USAGE)
    return 2
  }
  if (values.backend) leaveOut(values.backend)
  const results = await smoke({ site, apps, move, needAt: ['on', 'split'].includes(move) ? move : null, backend: values.backend, version: values.version, siteVersion: values['site-version'], timeout })
  for (const result of results) io.out(smokeLine(result))
  const failed = results.filter(result => !result.ok).length
  io.out(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`)
  return failed ? 1 : 0
}

if (import.meta.main) process.exit(await withinBudget(main)(process.argv.slice(2), { out: line => console.log(line), err: line => console.error(line) }))
