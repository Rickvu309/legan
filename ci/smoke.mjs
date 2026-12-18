import { parseArgs } from 'node:util'

const USAGE = 'Usage: node ci/smoke.mjs <site origin> [--backend <direct backend origin>] [--version <expected version>] [--site-version <expected site commit>] [--timeout <ms>]'
const PROBE_ORIGIN = 'https://smoke.invalid'

export async function smoke({ site, backend, version, siteVersion, timeout = 15_000 }) {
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
    await check('site version', async () => {
      const res = await request(site, '/version.json')
      if (res.status !== 200 || typeof res.json?.commit !== 'string') throw new Error(`expected 200 with a commit from ${site}/version.json, got ${describe(res)}`)
      if (res.json.commit !== siteVersion) throw new Error(`expected site commit ${siteVersion}, got ${res.json.commit}`)
      if (res.json.dirty) throw new Error(`the site was built from ${res.json.commit} with uncommitted changes`)
      return `the Worker serves commit ${res.json.commit}`
    })
  }
  await check('site health', () => health(site))
  await check('site edge secret', async () => {
    const res = await request(site, '/api/edge-probe', probe)
    if (res.status === 403 && res.json?.error?.code === 'origin_refused') return 'the Worker sends the secret the backend expects'
    if (res.status === 404 && res.json?.error?.code === 'not_found') throw new Error("the backend refused the Worker's request: EDGE_SECRET on the Worker does not match EDGE_SECRET on the backend")
    throw new Error(`expected 403 origin_refused, got ${describe(res)}`)
  })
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

async function main() {
  let parsed
  try {
    parsed = parseArgs({ options: { backend: { type: 'string' }, version: { type: 'string' }, 'site-version': { type: 'string' }, timeout: { type: 'string' } }, allowPositionals: true })
  } catch {
    parsed = null
  }
  const site = parsed?.positionals.length === 1 ? parsed.positionals[0] : null
  const timeout = parsed?.values.timeout === undefined ? 15_000 : Number(parsed.values.timeout)
  if (!site || !URL.canParse(site) || (parsed.values.backend && !URL.canParse(parsed.values.backend)) || !(timeout > 0)) {
    console.error(USAGE)
    process.exit(2)
  }
  const results = await smoke({ site, backend: parsed.values.backend, version: parsed.values.version, siteVersion: parsed.values['site-version'], timeout })
  for (const { name, ok, detail } of results) console.log(`${ok ? 'pass' : 'fail'}  ${name.padEnd(16)}  ${detail}`)
  const failed = results.filter(result => !result.ok).length
  console.log(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`)
  process.exit(failed ? 1 : 0)
}

if (import.meta.main) await main()
