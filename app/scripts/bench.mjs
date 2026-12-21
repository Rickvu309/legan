import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { launch, serve } from './bench-cdp.mjs'
import { chromeForCheck } from './chrome.mjs'

const HELP = `Measures the demo app with many records in headless Chrome, pinned to 4 cores with 4x CPU throttling.

  node scripts/bench.mjs build <out.html>
      Builds this checkout in bench mode, where ?bench=N loads N issues, N/10 documents and 3N/20 inbox items.

  node scripts/bench.mjs [options] <name>=<build.html> [<name>=<build.html> ...]
      Runs every build round by round, rotating the order each round. The first build is the baseline.

Options:
  --issues <n>    records to load, 0 for the default demo data (default 2000)
  --rounds <n>    measured rounds per build (default 10)
  --warm <n>      unmeasured rounds first (default 2)
  --keys <n>      j or k presses timed per round (default 30)
  --no-scroll     skip the scroll to the bottom of the list
  --json <file>   where to write every sample (default /tmp/legan-bench/<time>.json)

Note: A diff within the printed spread is noise ("equal"). Shared CI runners (remote bench) catch large regressions only; confirm small differences on one quiet machine.`

const LIST = '/team/mkt/issues?tab=all'
const SCROLL_LIMIT_MS = 60_000

const INJECT = `(() => {
  const B = window.__bench = { longtasks: [], frames: [], counting: false, commits: 0, renders: 0 }
  new PerformanceObserver(l => B.longtasks.push(...l.getEntries().map(e => [e.startTime, e.duration]))).observe({ type: 'longtask', buffered: true })
  new PerformanceObserver(l => B.frames.push(...l.getEntries().map(e => e.duration))).observe({ type: 'long-animation-frame', buffered: true })
  const afterPaint = done => requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = () => done(performance.now()); channel.port2.postMessage(0) })
  const watchList = () => requestAnimationFrame(() => document.querySelector('.il-row') ? afterPaint(t => { B.listPainted = t }) : watchList())
  watchList()
  B.arm = (type, ready) => { B.done = new Promise(res => {
    const handler = event => { removeEventListener(type, handler, true); const start = event.timeStamp
      const tick = () => requestAnimationFrame(() => { if (ready && !ready()) return tick(); const channel = new MessageChannel(); channel.port1.onmessage = () => res(performance.now() - start); channel.port2.postMessage(0) })
      tick() }
    addEventListener(type, handler, true) }) }
  B.settled = () => { const tasks = B.longtasks.slice().sort((a, b) => a[0] - b[0]); let end = B.listPainted
    for (const [start, length] of tasks) { if (start + length <= end) continue; if (start - end >= 500) break; end = start + length }
    return end }
  const COMPONENTS = new Set([0, 1, 11, 15])
  const countAll = fiber => { for (let f = fiber; f; f = f.sibling) { if (COMPONENTS.has(f.tag)) B.renders++; countAll(f.child) } }
  const walk = fiber => {
    if (fiber.alternate && fiber.child === fiber.alternate.child) return
    for (let f = fiber.child; f; f = f.sibling) {
      if (!f.alternate) { if (COMPONENTS.has(f.tag)) B.renders++; countAll(f.child); continue }
      if (COMPONENTS.has(f.tag) && (f.flags & 1)) B.renders++
      walk(f)
    }
  }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {},
    onCommitFiberRoot(id, root) { if (!B.counting) return; B.commits++; walk(root.current) }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, setStrictMode() {} }
})()`

const SCROLL = `new Promise(res => {
  const list = document.querySelector('.collection-results'); list.scrollTop = 0
  const B = __bench, firstFrame = B.frames.length, gaps = [], start = performance.now(); let last = null
  const step = now => { if (last != null) gaps.push(now - last); last = now
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 2 || performance.now() - start > ${SCROLL_LIMIT_MS}) {
      const dropped = gaps.reduce((sum, gap) => sum + Math.max(0, Math.round(gap / 16.667) - 1), 0)
      return res({ reached: list.scrollTop + list.clientHeight >= list.scrollHeight - 2, durationMs: performance.now() - start, droppedPct: 100 * dropped / (gaps.length + dropped), longestFrame: Math.max(...gaps), longestTask: Math.max(0, ...B.frames.slice(firstFrame)) }) }
    list.scrollTop += 600; requestAnimationFrame(step) }
  requestAnimationFrame(step) })`

const sleep = ms => new Promise(r => setTimeout(r, ms))

function quantile(values, p) {
  const sorted = values.slice().sort((a, b) => a - b)
  if (!sorted.length) return null
  const index = (sorted.length - 1) * p
  const low = Math.floor(index)
  const high = Math.ceil(index)
  return sorted[low] + (sorted[high] - sorted[low]) * (index - low)
}

export function summarize(rounds) {
  const flat = rounds.flat().filter(Number.isFinite)
  if (!flat.length) return null
  const perRound = rounds.map(r => quantile(r.filter(Number.isFinite), 0.5)).filter(v => v != null)
  return { median: quantile(flat, 0.5), p95: quantile(flat, 0.95), spread: quantile(perRound, 0.75) - quantile(perRound, 0.25), n: flat.length }
}

export const METRICS = [
  ['listInteractive', 'Issue list painted and interactive', 'ms'],
  ['listPainted', 'First issue row painted', 'ms'],
  ['tbt', 'Total blocking time on load', 'ms'],
  ['scriptMs', 'Script evaluation on load', 'ms'],
  ['heapMB', 'JS heap after load', 'MB'],
  ['jKey', 'j or k keystroke, input to paint', 'ms'],
  ['status', 'Status change from the list, input to paint', 'ms'],
  ['jRenders', 'Components rendered per j or k', ''],
  ['statusRenders', 'Components rendered per status change', ''],
  ['scrollMs', 'Scroll to the bottom, 600 px a frame', 'ms'],
  ['scrollDroppedPct', 'Frames dropped while scrolling', '%'],
]

export function verdict(base, other) {
  if (!base || !other) return ''
  const noise = Math.max(base.spread, other.spread, Math.abs(base.median) * 0.03)
  const change = other.median - base.median
  if (Math.abs(change) <= noise) return 'equal'
  return (change < 0 ? 'lower ' : 'higher ') + Math.round((100 * Math.abs(change)) / (base.median || 1)) + '%'
}

const fmt = (stat, unit) => stat ? `${stat.median.toFixed(unit === 'MB' || unit === '%' ? 1 : 0)} / ${stat.p95.toFixed(unit === 'MB' || unit === '%' ? 1 : 0)}` : '-'

export function table(result) {
  const names = Object.keys(result.builds)
  const [base, ...others] = names
  const head = ['Metric', ...names.map(n => `${n} median / p95`), `${base} spread`, ...others.map(n => `${n} vs ${base}`)]
  const unfinished = n => key => key === 'scrollMs' && result.builds[n].scrollUnfinished
  const rows = METRICS.filter(([key]) => names.some(n => result.builds[n].summary[key] || unfinished(n)(key))).map(([key, label, unit]) => {
    const stats = names.map(n => result.builds[n].summary[key])
    const spread = stats[0] ? stats[0].spread.toFixed(unit === 'MB' || unit === '%' ? 1 : 0) : '-'
    const cells = names.map((n, i) => unfinished(n)(key) ? `not finished in ${SCROLL_LIMIT_MS / 1000} s in ${result.builds[n].scrollUnfinished} of ${result.builds[n].ok} rounds` : fmt(stats[i], unit))
    const verdicts = stats.slice(1).map((s, i) => unfinished(names[0])(key) && s ? 'finished' : verdict(stats[0], s))
    return [label + (unit ? ` (${unit})` : ''), ...cells, spread, ...verdicts]
  })
  const line = cells => '| ' + cells.join(' | ') + ' |'
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n')
}

async function measure(chrome, build, { issues, keys, scroll }) {
  const { send, evaluate } = chrome
  const key = async (name, code) => {
    const vk = name.toUpperCase().charCodeAt(0)
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code, windowsVirtualKeyCode: vk })
    await send('Input.dispatchKeyEvent', { type: 'char', key: name, code, text: name })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk })
  }
  const timed = async (ready, act) => {
    await evaluate(`__bench.arm('keydown', ${ready ?? 'null'})`)
    await act()
    return Promise.race([evaluate('__bench.done'), sleep(20_000).then(() => { throw new Error('no paint 20 s after a key press') })])
  }
  const counted = async act => {
    await evaluate('__bench.counting = true; __bench.commits = 0; __bench.renders = 0')
    await act()
    await sleep(800)
    return evaluate('(() => { __bench.counting = false; return __bench.renders })()')
  }
  const scriptSeconds = async () => (await send('Performance.getMetrics')).metrics.find(m => m.name === 'ScriptDuration')?.value ?? 0

  await send('Page.navigate', { url: 'about:blank' })
  await sleep(300)
  await send('HeapProfiler.collectGarbage')
  const scriptBefore = await scriptSeconds()
  await send('Page.navigate', { url: build.url + '?in' + (issues ? '&bench=' + issues : '') + '#' + LIST })
  const started = Date.now()
  while (Date.now() - started < 60_000) {
    await sleep(250)
    const settled = await evaluate(`(() => { const B = window.__bench; if (!B || !B.listPainted) return false; return performance.now() - B.settled() >= 500 })()`).catch(() => false)
    if (settled) break
  }
  const sample = await evaluate(`(() => { const B = __bench, interactive = B.settled(), fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0
    const tbt = B.longtasks.reduce((sum, [start, length]) => start + length <= fcp || start >= interactive ? sum : sum + Math.max(0, start + length - Math.max(start, fcp) - 50), 0)
    return { listPainted: B.listPainted, listInteractive: interactive, tbt, rows: document.querySelectorAll('.il-row').length } })()`)
  if (!sample.listPainted) throw new Error('the issue list never painted')
  sample.scriptMs = ((await scriptSeconds()) - scriptBefore) * 1000
  await send('HeapProfiler.collectGarbage')
  sample.heapMB = (await send('Runtime.getHeapUsage')).usedSize / 1048576
  await sleep(300)
  const focused = () => evaluate(`document.querySelector('.il-row.focused')?.dataset.id ?? null`)
  let down = true
  const step = () => down ? key('j', 'KeyJ') : key('k', 'KeyK')
  sample.jKey = []
  for (let i = 0; i < keys; i++) {
    const before = await focused()
    const ms = await timed(null, step)
    await sleep(30)
    if (await focused() === before) down = !down
    else sample.jKey.push(ms)
  }
  await sleep(300)
  sample.jRenders = await counted(step)
  await sleep(300)
  const otherStatus = async () => {
    await key('s', 'KeyS')
    await sleep(500)
    const index = await evaluate(`[...document.querySelectorAll('[role=menuitemradio]')].findIndex(item => item.getAttribute('aria-checked') !== 'true')`)
    if (index < 0 || index > 8) throw new Error('the status menu did not open')
    return String(index + 1)
  }
  const digit = await otherStatus()
  sample.status = await timed(`() => !document.querySelector('[role=menuitemradio]')`, () => key(digit, 'Digit' + digit))
  await sleep(500)
  await evaluate('document.activeElement?.blur()')
  await step()
  await sleep(200)
  const nextDigit = await otherStatus()
  sample.statusRenders = await counted(() => key(nextDigit, 'Digit' + nextDigit))
  await sleep(300)
  if (scroll) {
    const run = await evaluate(SCROLL)
    sample.scrollMs = run.reached ? run.durationMs : null
    sample.scrollReached = run.reached
    sample.scrollDroppedPct = run.droppedPct
  }
  return sample
}

async function run(options, pairs) {
  const builds = []
  for (const pair of pairs) {
    const at = pair.indexOf('=')
    if (at < 1) throw new Error(`Expected <name>=<build.html>, got ${pair}`)
    const file = resolve(pair.slice(at + 1))
    builds.push({ name: pair.slice(0, at), file, ...(await serve(file)), samples: [], errors: [] })
  }
  const chrome = await launch(await chromeForCheck())
  try {
    await chrome.send('Page.enable')
    await chrome.send('Runtime.enable')
    await chrome.send('Performance.enable')
    await chrome.send('Network.enable')
    await chrome.send('Network.setCacheDisabled', { cacheDisabled: true })
    await chrome.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    await chrome.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await chrome.send('Page.addScriptToEvaluateOnNewDocument', { source: INJECT })
    let current
    chrome.on('Runtime.exceptionThrown', p => current?.errors.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)))
    for (let round = 0; round < options.warm + options.rounds; round++) {
      for (let i = 0; i < builds.length; i++) {
        current = builds[(i + round) % builds.length]
        const warm = round < options.warm
        const load = loadavg()[0]
        try {
          const sample = await measure(chrome, current, options)
          if (!warm) current.samples.push({ round, load, ...sample })
          const j = quantile(sample.jKey, 0.5)
          process.stderr.write(`${current.name} round ${round + 1}${warm ? ' (warm)' : ''}: interactive ${Math.round(sample.listInteractive)} ms, j ${Math.round(j)} ms, status ${Math.round(sample.status)} ms${options.scroll ? `, scroll ${sample.scrollReached ? Math.round(sample.scrollMs) + ' ms' : 'not finished'}` : ''}, load ${load.toFixed(1)}\n`)
        } catch (error) {
          current.errors.push(String(error.message ?? error))
          process.stderr.write(`${current.name} round ${round + 1}: ${error.message ?? error}\n`)
        }
      }
    }
  } finally {
    await chrome.close()
    for (const build of builds) build.server.close()
  }
  const result = { date: new Date().toISOString(), issues: options.issues, rounds: options.rounds, warm: options.warm, pinned: chrome.pinned, throttle: 4, builds: {} }
  for (const build of builds) {
    const per = key => build.samples.map(s => Array.isArray(s[key]) ? s[key] : [s[key]])
    result.builds[build.name] = {
      file: build.file, ok: build.samples.length, errors: [...new Set(build.errors)],
      scrollUnfinished: build.samples.filter(s => s.scrollReached === false).length,
      summary: Object.fromEntries(METRICS.map(([key]) => [key, summarize(per(key))])),
      samples: build.samples,
    }
  }
  return result
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      issues: { type: 'string', default: '2000' }, rounds: { type: 'string', default: '10' }, warm: { type: 'string', default: '2' },
      keys: { type: 'string', default: '30' }, 'no-scroll': { type: 'boolean', default: false }, json: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || !positionals.length) {
    console.log(HELP)
    return
  }
  if (positionals[0] === 'build') {
    const out = resolve(positionals[1] ?? 'bench.html')
    const outDir = resolve(dirname(out), '.bench-build')
    const app = resolve(dirname(fileURLToPath(import.meta.url)), '..')
    const built = spawnSync('npx', ['vite', 'build', '--mode', 'bench', '--outDir', outDir, '--emptyOutDir'], { cwd: app, stdio: 'inherit' })
    if (built.status !== 0) process.exit(built.status ?? 1)
    spawnSync('mv', [resolve(outDir, 'index.html'), out])
    spawnSync('rm', ['-rf', outDir])
    console.log(`Wrote ${out}`)
    return
  }
  const issues = Number(values.issues)
  const options = { issues, rounds: Number(values.rounds), warm: Number(values.warm), keys: Number(values.keys), scroll: issues > 0 && !values['no-scroll'] }
  const result = await run(options, positionals)
  const json = resolve(values.json ?? `/tmp/legan-bench/${result.date.replace(/[:.]/g, '-')}.json`)
  mkdirSync(dirname(json), { recursive: true })
  writeFileSync(json, JSON.stringify(result, null, 1))
  const failed = Object.entries(result.builds).filter(([, b]) => b.errors.length)
  console.log(`${options.issues ? options.issues + ' issues' : 'Default demo data'}, ${options.rounds} rounds after ${options.warm} warm-up, 4x CPU throttling${result.pinned ? ', pinned to 4 cores' : ''}`)
  console.log(table(result))
  for (const [name, build] of failed) console.log(`${name}: ${build.errors.join('; ')}`)
  for (const [name, build] of Object.entries(result.builds)) if (build.scrollUnfinished) console.log(`${name}: the scroll did not reach the bottom within ${SCROLL_LIMIT_MS / 1000} s in ${build.scrollUnfinished} of ${build.ok} rounds`)
  console.log(`Samples: ${json}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => {
  console.error(error.message ?? error)
  process.exit(error.code === 75 ? 75 : 1)
})
