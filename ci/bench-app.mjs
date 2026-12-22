import { mkdirSync, writeFileSync } from 'node:fs'
import { loadavg, availableParallelism } from 'node:os'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { localRun, signInLocal, SESSION_COOKIE } from './verify/core/session.mjs'
import { ownChrome, sharedChrome } from './bench-app/cdp.mjs'
import { click, load, press, primed, type } from './bench-app/probe.mjs'
import { DECK, LONG_DOC, records, words } from './bench-app/seed.mjs'
import { findChrome } from '../app/scripts/chrome.mjs'

const HELP = `Measures the signed-in app the way a person meets it: loads, route switches, opening an issue, a long
document and a deck, typing in a document and a streaming Work run. One sample is one round of every scenario.

  node ci/bench-app.mjs [options] <name>=<target> [<name>=<target> ...]

Targets:
  run:<id>   a local product build from node ci/verify.mjs stack up. The bench signs a new account in, seeds it
             (issues, documents, a long document, a deck) and pairs the stand-in computer. Each round runs in a
             new Chrome profile, so the first load of a round is cold.
  linear     linear.app, read-only, in the shared signed-in browser at --linear-endpoint. It never types, edits, or opens a chat or session;
             it blocks any GraphQL mutation other than DocumentMarkViewed and SearchIndexWarmup and records it.

The command exits 1 when any scenario it ran failed, and names each one.

Rounds visit the targets in a rotating order, so drift on a busy machine favours none.

Options:
  --rounds <n>        measured rounds (default 7)
  --issues <n>        issues to seed, three in four assigned to the signed-in person (default 500)
  --sections <n>      sections in the long document, about 2.5 k characters each (default 80)
  --slides <n>        slides in the deck (default 24)
  --latency <ms>      added to every request of a local target, to stand in for the trip to legan.app (default 0)
  --cpu <x>           CPU slowdown on every target (default 1)
  --linear-workspace  the workspace's name in its linear.app address, needed for the linear target
  --linear-doc <slug> the long document to open there, as its address ends, needed for the linear target
  --linear-endpoint   the shared browser (default http://127.0.0.1:9333)
  --only <pattern>    run only the scenarios whose name matches; the first loads always run, and typing
                      also opens the long document
  --json <file>       where to write every sample (default /tmp/legan-bench-app/<time>.json)`

const ALLOWED_MUTATIONS = new Set(['DocumentMarkViewed', 'SearchIndexWarmup'])
const pause = ms => new Promise(ok => setTimeout(ok, ms))

function leganScreens(slug) {
  const nav = to => `a[href="/${slug}${to}"]`
  return {
    myIssues: { url: '/issues', path: '/issues$', ready: '.il-row' },
    work: { url: '/workbench', path: '/workbench$', ready: '.composer textarea' },
    routes: [
      { name: 'Projects', link: nav('/projects'), path: '/projects$', ready: '.collection-main' },
      { name: 'Documents', link: nav('/documents'), path: '/documents$', ready: '.ws-row' },
      { name: 'My issues', link: nav('/issues'), path: '/issues$', ready: '.il-row' },
      { name: 'Inbox', link: nav('/inbox'), path: '/inbox$', ready: '.panel-body > *' },
      { name: 'Work', link: nav('/workbench'), path: '/workbench$', ready: '.composer textarea' },
      { name: 'home from Work', link: nav('/workspace'), path: '/workspace$', ready: '.panel-body > *' },
    ],
    issue: { link: '.il-row .title', path: '/issue/', ready: '.iss-main textarea' },
    longDoc: { link: `.ws-row a[href$="/document/${LONG_DOC}"]`, path: `/document/${LONG_DOC}$`, ready: '.ws-editor .ws-b', blocks: '.ws-editor .ws-b' },
    deck: { link: `.ws-row a[href$="/document/${DECK}"]`, path: `/document/${DECK}$`, ready: '.dk-stage .dk-slide' },
    editor: { block: '.ws-editor .ws-b[aria-label="Text"]', text: '.ws-editor' },
  }
}

function linearScreens(workspace, doc) {
  const nav = to => `a[href="/${workspace}${to}"]`
  return {
    myIssues: { url: '/my-issues/assigned', path: '/issues/assigned$', ready: '[data-list-row]' },
    work: { url: '/agent', path: '/agent$', ready: '[aria-label="Send a message to Linear AI"]' },
    routes: [
      { name: 'Projects', link: nav('/projects/all'), path: '/projects/all$', ready: '[data-list-row]', last: true },
      { name: 'Documents', last: true, link: nav('/documents/recent'), path: '/documents/recent$', ready: 'main a[href*="/document/"]' },
      { name: 'My issues', last: true, link: nav('/issues/assigned'), path: '/issues/assigned$', ready: '[data-list-row]' },
      { name: 'Inbox', link: nav('/inbox'), path: '/inbox$', ready: '[data-list-row]' },
      { name: 'Work', link: nav('/agent'), path: '/agent$', ready: '[aria-label="Send a message to Linear AI"]' },
      { name: 'home from Work', link: `${nav('/documents/recent')}, ${nav('/issues/assigned')}`, path: '/(documents/recent|issues/assigned)$', ready: '[data-list-row]' },
    ],
    issue: { link: '[data-list-row]', across: 200, path: '/issue/', ready: '[aria-label="Issue title"]' },
    longDoc: { link: `a[href$="/document/${doc}"]`, across: 200, path: `/document/${doc}$`, ready: '[aria-label="Document content"]', blocks: '[aria-label="Document content"] > *' },
  }
}

export async function setUpLocal(spec, options) {
  const state = localRun(spec.slice(4))
  const who = await signInLocal(state, { workspace: `Bench Capital ${Date.now().toString(36).slice(-5)}` })
  const site = state.site
  const api = (method, path, body) => fetch(`${site}/api${path}`, {
    method, headers: { cookie: `${SESSION_COOKIE}=${who.token}`, origin: site, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  })
  const chrome = await ownChrome(findChrome())
  const page = await chrome.tab()
  await signedIn(page, site, who.token)
  await page.send('Page.navigate', { url: `${site}/${who.slug}/issues` })
  let snapshot = null
  for (let tries = 0; tries < 60; tries++) {
    await pause(500)
    snapshot = await api('GET', '/sync/snapshot').then(r => r.json())
    if (snapshot.records.some(r => r.collection === 'teams') && snapshot.records.some(r => r.collection === 'people')) break
  }
  await page.close()
  await chrome.close()
  const team = snapshot.records.find(r => r.collection === 'teams')
  const me = snapshot.records.find(r => r.collection === 'people')
  if (!team || !me) throw new Error(`${spec}: the first load pushed no team or person`)
  const seeded = records({ team: { id: team.id, key: team.data.key }, me: me.id, issues: options.issues, documents: 40, sections: options.sections, slides: options.slides })
  for (let at = 0; at < seeded.length; at += 100) {
    const res = await api('POST', '/sync/mutations', { mutations: seeded.slice(at, at + 100).map((r, k) => ({ mutationId: `bench-${at + k}`, op: 'put', baseRev: 0, ...r })) })
    if (res.status !== 200) throw new Error(`${spec}: seeding answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  }
  const pairing = await api('POST', '/machines/pairing').then(r => r.json())
  const paired = await fetch(`${state.control}/runner`, { method: 'POST', body: JSON.stringify({ code: pairing.code, name: 'Bench computer' }) }).then(r => r.json())
  if (!paired.paired) throw new Error(`${spec}: pairing the stand-in computer failed: ${paired.error}`)
  const bytes = (await api('GET', '/sync/snapshot').then(r => r.text())).length
  return { kind: 'legan', site, base: `${site}/${who.slug}`, token: who.token, screens: leganScreens(who.slug), data: { snapshotBytes: bytes, issues: options.issues, longDocWords: words(seeded.find(r => r.id === LONG_DOC).data.body) } }
}

async function signedIn(page, site, token) {
  await page.send('Network.setCookie', { name: SESSION_COOKIE, value: token, url: site, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' })
}

async function tuned(page, target, options) {
  await primed(page)
  if (options.cpu > 1) await page.send('Emulation.setCPUThrottlingRate', { rate: options.cpu })
  if (target.kind === 'legan' && options.latency > 0) await page.send('Network.emulateNetworkConditions', { offline: false, latency: options.latency, downloadThroughput: -1, uploadThroughput: -1 })
  if (target.kind === 'legan') await signedIn(page, target.site, target.token)
}

async function guard(page, sample) {
  page.on('Fetch.requestPaused', async ({ requestId, request, networkId }) => {
    let body = request.postData ?? ''
    if (!body && request.hasPostData && networkId) body = (await page.send('Network.getRequestPostData', { requestId: networkId }).catch(() => ({}))).postData ?? 'mutation unreadable'
    const names = [...body.matchAll(/mutation\s+(\w+)/g)].map(m => m[1])
    const refused = body.includes('mutation') && (!names.length || names.some(name => !ALLOWED_MUTATIONS.has(name)))
    if (refused) sample.errors.push(`blocked mutation ${names.join(', ') || 'unnamed'}`)
    await page.send(refused ? 'Fetch.failRequest' : 'Fetch.continueRequest', refused ? { requestId, errorReason: 'BlockedByClient' } : { requestId }).catch(() => {})
  })
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*graphql*', requestStage: 'Request' }] })
}

let only = null
const FIRST_LOADS = ['load My issues (cold)', 'load My issues (warm)']
const NEEDS = { typing: 'open long document' }

export const wanted = (name, pattern = only) => !pattern || pattern.test(name) || FIRST_LOADS.includes(name)
  || Object.entries(NEEDS).some(([scenario, before]) => before === name && pattern.test(scenario))

async function attempt(sample, name, work) {
  if (!wanted(name)) return
  const began = Date.now()
  try {
    sample[name] = await work()
    if (process.env.BENCH_VERBOSE) console.error(`  ${name}: ${JSON.stringify(sample[name]).slice(0, 160)} (${Date.now() - began} ms spent)`)
  } catch (error) {
    if (process.env.BENCH_VERBOSE) console.error(`  ${name} failed: ${error.message.split('\n')[0]} (${Date.now() - began} ms spent)`)
    sample.errors.push(`${name}: ${error.message.split('\n')[0]}`)
  }
}

async function routeLap(page, screens, sample, lap) {
  for (const route of screens.routes) await attempt(sample, `route ${route.name} (${lap})`, () => click(page, route.link, route))
}

async function openFrom(page, sample, name, from, target) {
  await attempt(sample, name, async () => {
    if (!(await page.evaluate(`new RegExp(${JSON.stringify(from.path)}).test(location.pathname)`))) await click(page, from.link, from)
    await pause(300)
    const ms = await click(page, target.link, target)
    const blocks = target.blocks ? await page.evaluate(`document.querySelectorAll(${JSON.stringify(target.blocks)}).length`) : null
    return blocks === null ? ms : { ms, blocks }
  })
}

async function typing(page, screens, sample) {
  await attempt(sample, 'typing', async () => {
    await click(page, screens.editor.block, { path: '.', ready: screens.editor.block })
    await press(page, 'End', 'End', 35)
    await pause(200)
    const times = await type(page, screens.editor.text, ' quarterly numbers look fine', { gap: 80 })
    const events = await page.evaluate(`__b.events.filter(e => e[2] === 'keydown' || e[2] === 'keypress' || e[2] === 'input').map(e => e[1])`)
    return { keys: times, eventTiming: events }
  })
}

const STREAM = `new Promise((res, rej) => {
  const seen = new Map()
  const start = performance.now()
  const epoch = () => performance.timeOrigin + performance.now()
  const frames = __b.mark()
  const look = node => {
    const text = node.nodeType === 3 ? node.data : node.textContent || ''
    for (const m of text.matchAll(/Line (\\d+) sent at (\\d+)\\./g)) {
      const n = Number(m[1])
      if (seen.has(n)) continue
      seen.set(n, null)
      requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => seen.set(n, epoch() - Number(m[2])); c.port2.postMessage(0) })
    }
    if (/Streamed \\d+ lines\\./.test(text)) setTimeout(done, 300)
  }
  const observer = new MutationObserver(list => { for (const r of list) { if (r.type === 'characterData') look(r.target); for (const n of r.addedNodes) look(n) } })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true })
  const done = () => { observer.disconnect(); clearTimeout(limit); const lags = [...seen.values()].filter(v => v !== null); const busy = __b.since(frames); res({ lines: seen.size, lags, longFrames: busy.frames.map(f => f[1]), seconds: (performance.now() - start) / 1000 }) }
  const limit = setTimeout(() => { observer.disconnect(); rej(new Error('saw ' + seen.size + ' streamed lines in 60 s')) }, 60000)
})`

async function streaming(page, screens, sample) {
  await attempt(sample, 'work stream', async () => {
    await click(page, screens.routes.find(r => r.name === 'Work').link, screens.work)
    await click(page, screens.work.ready, { path: '.', ready: screens.work.ready })
    await page.send('Input.insertText', { text: '[stand-in:stream] Stream sixty lines for the benchmark' })
    await page.evaluate(`window.__stream = ${STREAM}; window.__stream.catch(() => {}); __b.until(() => /Line 1 sent at/.test(document.body.innerText), 60000).then(t => { window.__firstLine = t }, () => {}); 0`)
    await page.evaluate(`addEventListener('keydown', e => { window.__sent = e.timeStamp }, { capture: true, once: true })`)
    await press(page, 'Enter', 'Enter', 13)
    const result = await page.evaluate('window.__stream')
    const first = await page.evaluate('window.__firstLine - window.__sent')
    return { ...result, firstLineMs: first }
  })
}

async function leganRound(target, options) {
  const sample = { errors: [] }
  const screens = target.screens
  const [documents, myIssues] = ['Documents', 'My issues'].map(name => screens.routes.find(r => r.name === name))
  let chrome = await ownChrome(findChrome())
  try {
    const page = await chrome.tab()
    await tuned(page, target, options)
    await attempt(sample, 'load My issues (cold)', () => load(page, target.base + screens.myIssues.url, screens.myIssues))
    await pause(3000)
    await attempt(sample, 'load My issues (warm)', () => load(page, target.base + screens.myIssues.url, screens.myIssues))
    await pause(2500)
    await routeLap(page, screens, sample, 'first')
    await routeLap(page, screens, sample, 'again')
    await openFrom(page, sample, 'open issue', myIssues, screens.issue)
    await openFrom(page, sample, 'open long document', documents, screens.longDoc)
    await typing(page, screens, sample)
    await openFrom(page, sample, 'open deck', documents, screens.deck)
    await streaming(page, screens, sample)
    await attempt(sample, 'load Work (warm)', () => load(page, target.base + screens.work.url, screens.work))
    await page.send('Network.setCacheDisabled', { cacheDisabled: true })
    await attempt(sample, 'load My issues (no HTTP cache)', () => load(page, target.base + screens.myIssues.url, screens.myIssues))
  } finally {
    await chrome.close()
  }
  chrome = await ownChrome(findChrome())
  try {
    const page = await chrome.tab()
    await tuned(page, target, options)
    await attempt(sample, 'load Work (cold)', () => load(page, target.base + screens.work.url, screens.work))
  } finally {
    await chrome.close()
  }
  return sample
}

async function linearRound(target, options) {
  const sample = { errors: [] }
  const screens = target.screens
  const [documents, myIssues] = ['Documents', 'My issues'].map(name => screens.routes.find(r => r.name === name))
  const chrome = await sharedChrome(options['linear-endpoint'])
  const page = await chrome.tab()
  try {
    await guard(page, sample)
    await tuned(page, target, options)
    await attempt(sample, 'load My issues (warm)', () => load(page, target.base + screens.myIssues.url, screens.myIssues))
    await pause(2500)
    await routeLap(page, screens, sample, 'first')
    await routeLap(page, screens, sample, 'again')
    await openFrom(page, sample, 'open issue', myIssues, screens.issue)
    await openFrom(page, sample, 'open long document', documents, screens.longDoc)
    await attempt(sample, 'load Work (warm)', () => load(page, target.base + screens.work.url, screens.work))
    await page.send('Network.setCacheDisabled', { cacheDisabled: true })
    await page.send('Network.setBypassServiceWorker', { bypass: true })
    await attempt(sample, 'load My issues (no HTTP cache)', () => load(page, target.base + screens.myIssues.url, screens.myIssues))
  } finally {
    await page.close()
    await chrome.close()
  }
  return sample
}

const median = list => {
  const s = [...list].sort((a, b) => a - b)
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null
}
const pct = (list, p) => {
  const s = [...list].sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null
}

export function summarise(samples) {
  const rows = new Map()
  const add = (metric, value) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return
    rows.set(metric, [...(rows.get(metric) ?? []), value])
  }
  for (const sample of samples) {
    for (const [name, value] of Object.entries(sample)) {
      if (name === 'errors') continue
      if (typeof value === 'number') add(name, value)
      else if (name.startsWith('load ')) {
        add(name, value.ms)
        add(`${name}, main thread settled`, value.settled)
      } else if (name === 'typing') {
        add('typing, key to paint p50', median(value.keys))
        add('typing, key to paint p95', pct(value.keys, 0.95))
      } else if (name === 'work stream') {
        add('work stream, send to first line', value.firstLineMs)
        add('work stream, line lag p50', median(value.lags))
        add('work stream, line lag p95', pct(value.lags, 0.95))
        add('work stream, long frames per run', value.longFrames.length)
      } else if (value && typeof value.ms === 'number') add(name, value.ms)
    }
  }
  return Object.fromEntries([...rows].map(([metric, values]) => [metric, { median: median(values), min: Math.min(...values), max: Math.max(...values), n: values.length }]))
}

export function failures(results) {
  return Object.entries(results).flatMap(([name, { samples }]) => {
    const counts = new Map()
    for (const error of samples.flatMap(sample => sample.errors)) counts.set(error, (counts.get(error) ?? 0) + 1)
    return [...counts].map(([error, n]) => `${name}: ${error} (${n} of ${samples.length} rounds)`)
  })
}

export function table(results) {
  const names = Object.keys(results)
  const metrics = [...new Set(names.flatMap(name => Object.keys(results[name].summary)))]
  const cell = (s, kind) => (s ? `${Math.round(s.median)} (${Math.round(s.min)}–${Math.round(s.max)}, n=${s.n})` : kind === 'linear' ? 'not measured on Linear' : '–')
  return [`| metric, ms | ${names.join(' | ')} |`, `| --- | ${names.map(() => '---').join(' | ')} |`, ...metrics.map(m => `| ${m} | ${names.map(n => cell(results[n].summary[m], results[n].kind)).join(' | ')} |`)].join('\n')
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      rounds: { type: 'string', default: '7' }, issues: { type: 'string', default: '500' }, sections: { type: 'string', default: '80' }, slides: { type: 'string', default: '24' },
      latency: { type: 'string', default: '0' }, cpu: { type: 'string', default: '1' }, 'linear-workspace': { type: 'string' }, 'linear-doc': { type: 'string' },
      'linear-endpoint': { type: 'string', default: 'http://127.0.0.1:9333' }, json: { type: 'string' }, only: { type: 'string' }, help: { type: 'boolean' },
    },
  })
  if (values.help || !positionals.length) {
    console.log(HELP)
    return
  }
  const options = { ...values, rounds: Number(values.rounds), issues: Number(values.issues), sections: Number(values.sections), slides: Number(values.slides), latency: Number(values.latency), cpu: Number(values.cpu) }
  if (values.only) only = new RegExp(values.only)
  const targets = []
  for (const spec of positionals) {
    const [name, where] = spec.split('=')
    if (!name || !where) throw new Error(`name each target as <name>=<target>, not ${spec}`)
    if (where === 'linear' && !(values['linear-workspace'] && values['linear-doc'])) throw new Error('the linear target needs --linear-workspace and --linear-doc')
    if (where === 'linear') targets.push({ name, kind: 'linear', base: `https://linear.app/${values['linear-workspace']}`, screens: linearScreens(values['linear-workspace'], values['linear-doc']), data: {} })
    else if (where.startsWith('run:')) targets.push({ name, ...(await setUpLocal(where, options)) })
    else throw new Error(`unknown target ${where}; use run:<id> or linear`)
    console.error(`${name}: ready ${JSON.stringify(targets.at(-1).data)}`)
  }
  const samples = Object.fromEntries(targets.map(t => [t.name, []]))
  const load = []
  for (let round = 0; round < options.rounds; round++) {
    for (let k = 0; k < targets.length; k++) {
      const target = targets[(round + k) % targets.length]
      load.push(loadavg()[0])
      const sample = await (target.kind === 'linear' ? linearRound(target, options) : leganRound(target, options))
      samples[target.name].push(sample)
      console.error(`round ${round + 1} ${target.name}: ${Object.keys(sample).length - 1} measures${sample.errors.length ? `, errors: ${sample.errors.join('; ')}` : ''}`)
    }
  }
  const results = Object.fromEntries(targets.map(t => [t.name, { kind: t.kind, data: t.data, samples: samples[t.name], summary: summarise(samples[t.name]) }]))
  const method = { rounds: options.rounds, latencyMs: options.latency, cpu: options.cpu, cores: availableParallelism(), loadAverage: { min: Math.min(...load), max: Math.max(...load) }, at: new Date().toISOString() }
  const out = values.json ?? `/tmp/legan-bench-app/${Date.now()}.json`
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify({ method, results }, null, 2))
  console.log(table(results))
  console.log(`\n${options.rounds} rounds per target; load average ${method.loadAverage.min.toFixed(0)}–${method.loadAverage.max.toFixed(0)} on ${method.cores} cores; samples in ${out}`)
  const failed = failures(results)
  if (!failed.length) return
  console.error(`\nFailed, so the table is missing samples:\n${failed.map(line => `  ${line}`).join('\n')}`)
  process.exitCode = 1
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
