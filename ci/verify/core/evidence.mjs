import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { basename, join } from 'node:path'
import { readState, repo } from './runs.mjs'
import { liveRecords } from './signed.mjs'
import { newestRun, writeStory } from './stack-story.mjs'

export const FORMAT = 'legan-evidence/1'
export const CTRF_VERSION = '0.3.0'
const DECIDED = ['passed', 'failed', 'skipped']

export const FAKE_NAMES = { mail: 'mail', telegram: 'Telegram', 'inbound-mail': 'inbound email', agent: 'the agent' }
const UNKNOWN_AGENT = 'agent-unknown'

export const FAKES = {
  mail: 'Mail is written to a file; no message left the machine.',
  telegram: "Telegram's Bot API is a local stand-in.",
  'inbound-mail': 'Inbound email is signed on this machine the way the Worker would sign it.',
  agent: 'The agent is the stand-in from ci/acceptance/agent.mjs, not Claude Code.',
  [UNKNOWN_AGENT]: 'Nothing here says which agent answered: a live drive cannot see the runner, and no typed prompt carried a [stand-in:…] tag.',
}

const TEST_DOMAINS = /(^|\.)(test|example|invalid|localhost)$|(^|\.)example\.(com|net|org)$|^in\.legan\.app$/i

export const isTestAddress = address => TEST_DOMAINS.test(String(address).split('@').pop() ?? '')

const git = args => {
  try {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

export function aliasOf(account = {}) {
  if (account.alias) return String(account.alias)
  if (account.email && isTestAddress(account.email)) return String(account.email).split('@')[0]
  return null
}

export function maskPath(raw) {
  const path = String(raw ?? '').split(/[?#]/)[0]
  return path.split('/').map(part => {
    if (part === '…') return ':id'
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part)) return ':id'
    if (/^[A-Za-z0-9_-]{16,}$/.test(part) && /\d/.test(part)) return ':id'
    if (/^\d{4,}$/.test(part)) return ':n'
    return part
  }).join('/')
}

export function callOf(call) {
  if (!call) return null
  if (typeof call === 'string') {
    const found = /^([A-Z]+) (\S+) (\d{3})/.exec(call.trim())
    return found ? { method: found[1], path: maskPath(found[2]), status: Number(found[3]) } : null
  }
  if (!call.method || !call.path) return null
  return { method: String(call.method).toUpperCase(), path: maskPath(call.path), status: Number(call.status) || 0, ...(Number.isFinite(call.ms) ? { ms: Math.round(call.ms) } : {}) }
}

export function normalizeStep(result = {}) {
  const status = DECIDED.includes(result.status) ? result.status : result.ok === true ? 'passed' : result.ok === false ? 'failed' : null
  const shots = [...new Set([...(result.shots ?? []), result.out?.shot, result.shot].filter(Boolean).map(file => basename(String(file))))]
  const near = Array.isArray(result.near) && result.near.length ? ` On screen: ${result.near.slice(0, 6).join(' | ')}` : ''
  const message = result.message ?? result.error
  return {
    name: String(result.name ?? result.step ?? '').trim(),
    status,
    ms: Math.max(0, Math.round(Number(result.ms ?? result.duration ?? 0)) || 0),
    ...(message ? { message: `${message}${near}` } : {}),
    shots,
    ...(result.at ? { at: maskPath(result.at) } : {}),
    calls: (result.calls ?? []).map(callOf).filter(Boolean),
  }
}

async function served(site) {
  if (!site) return null
  const get = path => fetch(`${site}${path}`, { signal: AbortSignal.timeout(5000) })
    .then(async res => ({ status: res.status, json: await res.json().catch(() => null) }))
    .catch(() => ({ status: 0, json: null }))
  const [page, health] = await Promise.all([get('/version.json'), get('/api/health')])
  return { site: page.json?.commit ?? null, siteDirty: page.json?.dirty ?? null, backend: health.json?.version ?? null, health: health.status }
}

export function ctrfReport({ meta, steps, reportId = randomUUID(), baseline = null }) {
  const start = Date.parse(meta.started)
  const stop = Date.parse(meta.finished ?? meta.started)
  const count = status => steps.filter(s => s.status === status).length
  return {
    reportFormat: 'CTRF',
    specVersion: CTRF_VERSION,
    reportId,
    timestamp: meta.finished ?? meta.started,
    generatedBy: 'node ci/verify.mjs',
    results: {
      tool: { name: 'legan-verify', version: FORMAT },
      summary: {
        tests: steps.length, passed: count('passed'), failed: count('failed'), skipped: count('skipped'), pending: 0,
        other: steps.filter(s => !DECIDED.includes(s.status)).length, start, stop, duration: Math.max(0, stop - start),
      },
      tests: steps.map((step, index) => ({
        name: step.name || `step ${index + 1}`,
        status: DECIDED.includes(step.status) ? step.status : 'other',
        duration: step.ms,
        ...(step.message ? { message: step.message } : {}),
        suite: [meta.kind],
        ...(step.shots.length ? { attachments: step.shots.map(file => ({ name: file, contentType: 'image/png', path: file })) } : {}),
        extra: { index: index + 1, ...(step.at ? { at: step.at } : {}), calls: step.calls.length },
      })),
      environment: {
        appName: 'Legan',
        ...(meta.served?.after?.backend ? { appVersion: meta.served.after.backend } : {}),
        ...(meta.tree?.commit ? { commit: meta.tree.commit } : {}),
        ...(meta.tree?.branch ? { branchName: meta.tree.branch } : {}),
        testEnvironment: meta.where,
      },
    },
    ...(baseline ? { baseline } : {}),
  }
}

const stepsFromReport = report => (report.results?.tests ?? []).map(test => ({
  name: test.name,
  status: DECIDED.includes(test.status) ? test.status : null,
  ms: test.duration ?? 0,
  ...(test.message ? { message: test.message } : {}),
  shots: (test.attachments ?? []).filter(a => /^image\//.test(a.contentType)).map(a => basename(a.path)),
  ...(test.extra?.at ? { at: test.extra.at } : {}),
  calls: [],
}))

const STORY_FILES = ['stack-run.json', 'stack-server.txt', 'stack-runner.txt', 'stack-agents.txt']

const readJson = file => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null)

export const isEvidenceFolder = dir => existsSync(join(dir, 'report.json')) || existsSync(join(dir, 'steps.json'))

export function evidenceFolders(dir) {
  if (isEvidenceFolder(dir)) return [dir]
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return []
  return readdirSync(dir).sort().map(name => join(dir, name)).filter(path => statSync(path).isDirectory()).flatMap(evidenceFolders)
}

export function readEvidence(dir) {
  const meta = readJson(join(dir, 'meta.json'))
  const report = readJson(join(dir, 'report.json'))
  const legacy = report ? null : readJson(join(dir, 'steps.json'))
  if (!report && !legacy) throw new Error(`${dir} holds neither report.json nor steps.json`)
  const steps = report ? stepsFromReport(report) : legacy.map(normalizeStep)
  const before = existsSync(join(dir, 'before')) && isEvidenceFolder(join(dir, 'before')) ? readEvidence(join(dir, 'before')) : null
  return { dir, name: basename(dir), meta, report, steps, before, compare: readJson(join(dir, 'compare.json')), legacy: !report }
}

const short = sha => (!sha ? 'unknown' : /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 7) : String(sha))
const seconds = ms => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`)
const cell = text => String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()
const labelOf = file => basename(file, '.png').replace(/^\d+-/, '')

export function verdictOf(steps) {
  const count = status => steps.filter(s => s.status === status).length
  const undecided = steps.filter(s => !DECIDED.includes(s.status)).length
  const verdict = !steps.length || undecided ? 'undecided' : count('failed') ? 'failed' : 'passed'
  return { verdict, passed: count('passed'), failed: count('failed'), skipped: count('skipped'), undecided, total: steps.length }
}

const tally = steps => {
  const v = verdictOf(steps)
  return `${v.verdict}, ${v.passed} of ${v.total} steps passed${v.skipped ? `, ${v.skipped} not run` : ''}`
}

const sameCommit = (x, y) => Boolean(x && y && (x.startsWith(y) || y.startsWith(x)))

function servedLine(meta) {
  const b = meta.served?.before ?? {}
  const a = meta.served?.after ?? {}
  const one = name => {
    const [x, y] = [b[name], a[name]]
    if (!x && !y) return 'nothing it named'
    return !x || !y || x === y ? `\`${short(y ?? x)}\`` : `\`${short(x)}\` then \`${short(y)}\``
  }
  return one('site') === one('backend') ? `site and backend both ${one('site')}` : `site ${one('site')} and backend ${one('backend')}`
}

function whereLine(meta) {
  if (!meta) return 'This folder predates the evidence format: it has no meta.json, so the commit, the account and the stand-ins are unknown.'
  const known = (meta.fakes ?? []).filter(f => f !== UNKNOWN_AGENT)
  const fakes = [known.length ? `stand-ins for ${known.map(f => FAKE_NAMES[f] ?? f).join(', ')}` : meta.fakes?.length ? '' : 'no stand-ins', meta.fakes?.includes(UNKNOWN_AGENT) ? 'agent unknown' : ''].filter(Boolean).join(', ')
  const tree = `\`${short(meta.tree?.commit)}\`${meta.tree?.dirty ? ' with uncommitted changes' : ''}`
  if (meta.where === 'live') return `On the live site, which served ${servedLine(meta)}; driver from ${tree}, ${fakes}.`
  const site = meta.served?.after?.site
  const elsewhere = site && meta.tree?.commit && !sameCommit(site, meta.tree.commit) ? `, though its site served \`${short(site)}\`` : ''
  return `On a local stack built from ${tree}${elsewhere}, ${fakes}.`
}

function provenance(model) {
  const { meta } = model
  if (!meta) return []
  const b = meta.served?.before ?? {}
  const a = meta.served?.after ?? {}
  const moved = (x, y) => (x === y ? `\`${short(x)}\`` : `\`${short(x)}\` before, \`${short(y)}\` after: it changed during the run`)
  const calls = readNetwork(model.dir)
  const lines = [
    `- ${meta.where === 'live' ? 'Driver' : 'Tree'}: \`${short(meta.tree?.commit)}\`${meta.tree?.dirty ? ', with uncommitted changes' : ', clean'}${meta.base ? `; base \`${meta.base.ref}\` at \`${short(meta.base.commit)}\`` : ''}`,
    `- Branch: \`${meta.tree?.branch ?? 'no branch'}\``,
    `- Served: site ${moved(b.site, a.site)}, backend ${moved(b.backend, a.backend)}, health ${a.health ?? 'unread'}`,
    `- Account: ${meta.account?.alias ? `\`${meta.account.alias}\`` : 'no alias'}${meta.account?.workspace ? `, workspace \`${meta.account.workspace}\`` : ''}`,
    ...(meta.fakes?.length ? [`- Stand-ins, so claim nothing they decided: ${meta.fakes.map(f => FAKES[f] ?? f).join(' ')}`] : ['- Stand-ins: none']),
    `- Ran ${meta.started} for ${seconds(Math.max(0, Date.parse(meta.finished ?? meta.started) - Date.parse(meta.started)))}${meta.machine ? `, machine load ${meta.machine.load} on ${meta.machine.cpus} cores` : ''}`,
    `- Network: ${calls.length} API calls logged, ${calls.filter(c => c.status >= 400).length} answered 400 or more`,
    ...(existsSync(join(model.dir, 'stack-run.json')) ? [`- The stack when the step failed: ${STORY_FILES.filter(f => existsSync(join(model.dir, f))).map(f => `\`${f}\``).join(', ')}`] : []),
  ]
  return lines
}

export function readNetwork(dir) {
  const file = join(dir, 'network.jsonl')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
}

function stepTable(steps) {
  return [
    '| # | Step | Result | Time |',
    '| --- | --- | --- | --- |',
    ...steps.map((s, i) => `| ${i + 1} | ${cell(s.name || '(unnamed)')} | ${s.status ?? '**no result**'} | ${seconds(s.ms)} |`),
    ...steps.flatMap((s, i) => (s.message && s.status !== 'passed' ? ['', `Step ${i + 1} ${s.status === 'skipped' ? 'was not run' : 'failed'}: ${cell(s.message)}`] : [])),
  ]
}

function filmLines(dir, file) {
  const facts = readJson(join(dir, `${basename(file, '.png')}.json`))
  if (facts?.format !== 'legan-film/1') return []
  const head = `Film of \`${cell(facts.step)}\`${facts.reduced ? ' with reduced motion' : ''}, frames at ${facts.labels.join(', ')}:`
  return [head, '', ...facts.summary.map(line => `- ${cell(line)}`), '']
}

const shotsOf = model => model.steps.flatMap((step, i) => step.shots.map(file => ({ file, step: i + 1 })))

export function picturesOf(model) {
  const all = [...shotsOf(model).map(s => join(model.dir, s.file))]
  if (model.before) all.push(...shotsOf(model.before).map(s => join(model.before.dir, s.file)))
  return all.filter(file => existsSync(file))
}

function compareLead(compare) {
  const steps = list => list.map(step => `\`${cell(step)}\``).join(', ')
  const lines = []
  if (compare.verdict === 'fixed by this change') lines.push(`**Fixed by this change.** ${compare.fixed.length} step${compare.fixed.length === 1 ? ' fails' : 's fail'} on the base and pass${compare.fixed.length === 1 ? 'es' : ''} here: ${steps(compare.fixed)}.`)
  else if (compare.verdict === 'no difference') lines.push('**No difference.** Every step does the same on the base and on this change, so these steps prove no fix.')
  else lines.push(`**The change fails.** Not every step passes on this change.`)
  if (compare.broke?.length) lines.push('', `Broke: ${steps(compare.broke)} pass${compare.broke.length === 1 ? 'es' : ''} on the base and fail${compare.broke.length === 1 ? 's' : ''} here.`)
  return lines
}

export function renderProof(model, { image = (file, dir) => (dir === model.dir ? file : `before/${file}`), heading = null } = {}) {
  const after = verdictOf(model.steps)
  const lines = []
  if (heading) lines.push(heading, '')
  const verdict = after.verdict === 'passed' ? '**Passed.**' : after.verdict === 'failed' ? '**Failed.**' : '**Undecided.**'
  if (model.compare) lines.push(...compareLead(model.compare), '')
  lines.push(`${verdict} ${after.passed} of ${after.total} steps passed${after.failed ? `, ${after.failed} failed` : ''}${after.skipped ? `, ${after.skipped} not run` : ''}${after.undecided ? `, ${after.undecided} with no result` : ''}. ${whereLine(model.meta)}`)
  if (model.before) {
    const base = model.before.meta?.base ?? model.meta?.base
    lines.push('', `| Before${base ? `, \`${base.ref}\` at \`${short(base.commit)}\`` : ''} | After, \`${short(model.meta?.tree?.commit)}\` |`, '| --- | --- |', `| ${tally(model.before.steps)} | ${tally(model.steps)} |`)
    const beforeShots = new Map(shotsOf(model.before).map(s => [labelOf(s.file), s.file]))
    const afterShots = shotsOf(model)
    const paired = new Set()
    for (const { file } of afterShots) {
      const twin = beforeShots.get(labelOf(file))
      if (twin) paired.add(labelOf(file))
      lines.push(`| ${twin ? `![Before: ${labelOf(twin)}](${image(twin, model.before.dir)})` : 'no picture'} | ![After: ${labelOf(file)}](${image(file, model.dir)}) |`)
    }
    for (const [label, file] of beforeShots) if (!paired.has(label)) lines.push(`| ![Before: ${label}](${image(file, model.before.dir)}) | no picture |`)
    lines.push('', '<details><summary>Steps before</summary>', '', ...stepTable(model.before.steps), '', '</details>', '', '**Steps after**', '', ...stepTable(model.steps))
  } else {
    lines.push('', ...stepTable(model.steps))
    const shots = shotsOf(model)
    if (shots.length) lines.push('', ...shots.flatMap(({ file, step }) => [`**${labelOf(file)}**, after step ${step}`, '', `![${labelOf(file)}](${image(file, model.dir)})`, '', ...filmLines(model.dir, file)]))
  }
  const where = provenance(model)
  if (where.length) lines.push('', '<details><summary>Where this ran</summary>', '', ...where, '', '</details>')
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

export function writeProof(dir) {
  writeFileSync(join(dir, 'proof.md'), renderProof(readEvidence(dir)))
}

export function writeFolder(dir, { meta, steps, network }) {
  const before = readJson(join(dir, 'before', 'report.json'))
  const baseline = before ? { reportId: before.reportId, ...(meta.base?.commit ? { commit: meta.base.commit } : {}) } : null
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
  writeFileSync(join(dir, 'report.json'), JSON.stringify(ctrfReport({ meta, steps, baseline }), null, 2) + '\n')
  writeFileSync(join(dir, 'network.jsonl'), network.map(call => JSON.stringify(call)).join('\n') + (network.length ? '\n' : ''))
  const model = readEvidence(dir)
  writeFileSync(join(dir, 'proof.md'), renderProof(model))
  return verdictOf(model.steps)
}

const STORY_MS = 5000

async function readStory(run, state) {
  const problems = []
  const story = state?.control
    ? await fetch(`${state.control}/story`, { signal: AbortSignal.timeout(STORY_MS) }).then(res => res.json()).then(answer => {
      if (answer.error) throw new Error(answer.error)
      return answer
    }).catch(error => {
      problems.push(`the stack's logs: ${error.message}`)
      return null
    })
    : null
  if (!state?.control) problems.push("the stack's logs: the run names no control address")
  const runRow = await Promise.race([liveRecords(run, 'agentRuns'), new Promise((_, no) => setTimeout(() => no(new Error(`no answer in ${STORY_MS} ms`)), STORY_MS).unref())])
    .then(rows => newestRun(rows))
    .catch(error => {
      problems.push(`the newest run: ${error.message}`)
      return null
    })
  return { story, run: runRow, problems }
}

export const STAND_IN_TAG = /\[stand-in:[a-z-]+\]/

export function standInsOf({ live = false, state = null, runner = null, typed = [] } = {}) {
  const agent = runner ? (runner.standIn !== 'real' ? 'agent' : null)
    : !live ? (state?.agent !== 'claude' ? 'agent' : null)
    : typed.some(text => STAND_IN_TAG.test(text)) ? 'agent' : UNKNOWN_AGENT
  return [...(live ? [] : ['mail', 'telegram', 'inbound-mail']), ...(agent ? [agent] : [])]
}

export async function startEvidence(dir, { run = null, site = null, live = false, base = null, account = {}, kind = 'drive', fakes = null } = {}) {
  mkdirSync(dir, { recursive: true })
  const state = run ? readState(run) : null
  const origin = site ?? state?.site ?? null
  const started = new Date().toISOString()
  const before = await served(origin)
  const commit = git(['rev-parse', 'HEAD'])
  const tree = state?.ref
    ? { commit: state.ref, branch: null, dirty: false }
    : state?.commit && !commit?.startsWith(state.commit)
      ? { commit: git(['rev-parse', state.commit]) ?? state.commit, branch: null, dirty: null }
      : { commit, branch: git(['branch', '--show-current']) || null, dirty: (git(['status', '--porcelain', '--untracked-files=no']) ?? '') !== '' }
  const baseInfo = base ? { ref: String(base), commit: git(['rev-parse', String(base)]) } : null
  return {
    dir,
    async finish(results = [], { planned = [], network = null, runner = null } = {}) {
      const steps = results.map(normalizeStep)
      const ran = results.length
      const firstFailed = steps.findIndex(s => s.status === 'failed')
      for (const name of planned.slice(ran)) steps.push({ name: String(name), status: 'skipped', ms: 0, message: firstFailed >= 0 ? `not run because step ${firstFailed + 1} failed` : 'not run', shots: [], calls: [] })
      const calls = network ? network.map(callOf).filter(Boolean) : steps.flatMap(s => s.calls)
      if (run && !live && steps.some(s => s.status === 'failed')) writeStory(dir, await readStory(run, state))
      const meta = {
        format: FORMAT, kind, run, where: live ? 'live' : 'local', site: origin, tree, base: baseInfo,
        served: { before, after: await served(origin) },
        account: { alias: aliasOf(account), ...(account.slug ? { workspace: String(account.slug) } : {}) },
        fakes: fakes ?? standInsOf({ live, state, runner, typed: steps.map(s => s.name) }), started, finished: new Date().toISOString(),
        machine: { node: process.versions.node, platform: process.platform, load: Number(loadavg()[0].toFixed(1)), cpus: cpus().length },
      }
      return writeFolder(dir, { meta, steps, network: calls })
    },
  }
}
