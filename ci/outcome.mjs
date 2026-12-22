import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { availableParallelism, homedir, loadavg } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { commitOf, pool, replayDocument, runTask, startStack } from './outcome/drive.mjs'
import { LimitReached, holdLock } from './outcome/ledger.mjs'
import { flush, runNight, stateIn } from './outcome/night.mjs'
import * as nights from './outcome/nightly.mjs'
import { checkFonts } from './outcome/render.mjs'
import { writeComparison, writeReport } from './outcome/report.mjs'
import { longDate, scoreArtifact } from './outcome/score.mjs'
import { TASKS } from './outcome/tasks.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const HOME_DIR = process.env.LEGAN_OUTCOME_DIR ?? join(homedir(), 'tmp/legan-outcome')

const KEY_FILE = process.env.LEGAN_LINEAR_KEY_FILE ?? join(homedir(), '.config/legan/linear-key')

export const USAGE = `Usage:
  node ci/outcome.mjs run    [--code <checkout>] [--tasks <id,id>] [--kind report|deck] [--agent claude|codex] [--model <m>] [--engine new|old] [--jobs <n>] [--out <dir>] [--no-judge]
  node ci/outcome.mjs replay [--code <checkout>] [--from <run dir>] [--kind report|deck] [--out <dir>] [--no-judge]
  node ci/outcome.mjs compare <run dir before> <run dir after> [--out <dir>] [--readings <n>]
  node ci/outcome.mjs score  <file.docx|file.pptx>... [--lang vi|en] [--out <dir>] [--no-judge]
  node ci/outcome.mjs nightly [--now | --dry-run | --install | --post]
  node ci/outcome.mjs tasks

Scores the reports (DOCX) and decks (PPTX) Legan hands over, from 0 to 100.
run      starts a fresh local Legan from --code (default this checkout): embedded Postgres, its server, its runner, and
         the real Claude Code (or Codex) on --model (default opus, the app's default). Each task uploads fictional
         source files to a project and asks for a report or deck the way a person would. Every artefact is exported,
         rendered with LibreOffice, checked and judged by a model against a consulting-grade bar. --engine turns that
         deck engine on (default new, as the product has it; old with Codex, which has no deck tools). A deck the other engine made is a failed task, not a score.
replay   puts the documents a past run saved (default: ${join(HOME_DIR, 'baseline')}) into a fresh local Legan from --code and
         scores its exports again. No agent: it measures the exporters (pptx.ts, docx*.ts) of that checkout alone.
compare  scores the files of two runs or replays together, and says which differences are larger than the noise.
         Use this, not two separate scores, to decide whether a change helped.
score    scores files as they are.
nightly  scores three tasks from this checkout when main changed something that shapes a deliverable since they were
         last scored, or all seven once a week, and compares them with their last scores. It waits for a quiet
         machine, runs one task at a time and stops at about $${nights.LIMITS.night} a night or $${nights.LIMITS.week} for the whole weekly run. --dry-run prints
         the plan, --now does not wait for a quiet machine. --post only
         sends the comments that wait, and without a key prints them to paste by hand. --install starts a systemd user timer at 19:00 UTC on a clean clone of main. It comments on ${nights.ISSUE}
         with the Linear key in ${KEY_FILE}, or leaves the comment in ${join(HOME_DIR, 'nightly/outbox')} without one.
Output goes to --out (default ${HOME_DIR}/<stamp>-<mode>): report.md with pictures, score.json, the artefacts.
Every run appends one line to ${join(HOME_DIR, 'history.jsonl')}. --jobs runs tasks side by side (default 3).
Beside the score, each artefact gets a count of wrong, contradictory and unsupported claims, each with a quote and the
source line against it (--no-claims leaves it out).
Each score is the median of --readings judge readings (default 3).
Rendering needs LibreOffice, poppler and Carlito (the stand-in for Calibri); the command stops if a font is missing.`

export function parseCli(argv) {
  const [mode, ...rest] = argv
  if (!mode || mode === '--help' || mode === 'help') return { help: true }
  if (!['run', 'replay', 'compare', 'score', 'nightly', 'tasks'].includes(mode)) return { error: `unknown command ${mode}` }
  let parsed
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: ['score', 'compare'].includes(mode),
      options: {
        code: { type: 'string' },
        tasks: { type: 'string' },
        kind: { type: 'string' },
        agent: { type: 'string', default: 'claude' },
        model: { type: 'string' },
        engine: { type: 'string' },
        jobs: { type: 'string', default: '3' },
        readings: { type: 'string', default: '3' },
        out: { type: 'string' },
        from: { type: 'string' },
        lang: { type: 'string', default: 'en' },
        claude: { type: 'string' },
        codex: { type: 'string' },
        'judge-model': { type: 'string', default: 'opus' },
        'no-claims': { type: 'boolean', default: false },
        'no-judge': { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        now: { type: 'boolean', default: false },
        post: { type: 'boolean', default: false },
        install: { type: 'boolean', default: false },
        help: { type: 'boolean', default: false },
      },
    })
  } catch (error) {
    return { error: error.message }
  }
  const v = parsed.values
  if (v.help) return { help: true }
  if (v.kind && !['report', 'deck'].includes(v.kind)) return { error: '--kind is report or deck' }
  if (!['claude', 'codex'].includes(v.agent)) return { error: '--agent is claude or codex' }
  if (!['vi', 'en'].includes(v.lang)) return { error: '--lang is vi or en' }
  if (v.engine && !['new', 'old'].includes(v.engine)) return { error: '--engine is new or old' }
  const jobs = Number(v.jobs)
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8) return { error: '--jobs is a whole number from 1 to 8' }
  const readings = Number(v.readings)
  if (!Number.isInteger(readings) || readings < 1 || readings > 9) return { error: '--readings is a whole number from 1 to 9' }
  const ids = v.tasks ? v.tasks.split(',').map(s => s.trim()).filter(Boolean) : null
  const unknown = ids?.filter(id => !TASKS.some(t => t.id === id)) ?? []
  if (unknown.length) return { error: `unknown task ${unknown.join(', ')}; node ci/outcome.mjs tasks lists them` }
  if (mode === 'score' && !parsed.positionals.length) return { error: 'score needs at least one file' }
  if (mode === 'compare' && parsed.positionals.length !== 2) return { error: 'compare needs two run folders: before, then after' }
  return {
    mode,
    readings,
    code: resolve(v.code ?? ROOT),
    ids,
    kind: v.kind ?? null,
    agent: v.agent,
    model: v.model ?? (v.agent === 'codex' ? 'gpt-5-codex' : 'opus'),
    engine: v.engine ?? (v.agent === 'codex' ? 'old' : 'new'),
    jobs,
    out: v.out ? resolve(v.out) : null,
    from: v.from ? resolve(v.from) : null,
    lang: v.lang,
    files: parsed.positionals.map(f => resolve(f)),
    claude: v.claude ?? null,
    codex: v.codex ?? null,
    dryRun: v['dry-run'],
    now: v.now,
    post: v.post,
    install: v.install,
    claims: !v['no-claims'],
    judge: !v['no-judge'],
    judgeModel: v['judge-model'],
  }
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16)
const say = line => console.log(`[${new Date().toISOString().slice(11, 19)}] ${line}`)

function pickTasks(o) {
  return TASKS.filter(t => !o.ids || o.ids.includes(t.id))
    .map(t => ({ ...t, steps: o.kind ? t.steps.filter(s => s.kind === o.kind || (s.kind === 'report' && t.steps.some(x => x.fromReport && x.kind === o.kind))) : t.steps }))
    .filter(t => t.steps.length)
}

const taskOf = id => TASKS.find(t => t.id === id) ?? { id, lang: 'en', facts: [], brief: '', steps: [] }

async function scoreAll(o, sets, { ledger = null, reuse = false } = {}) {
  const lists = sets.map(({ outDir, results, written, claims = o.claims }) => {
    const today = longDate(new Date(written ?? Date.now()))
    return results.flatMap(r => r.steps.filter(s => s.file).map(s => ({ outDir, r, s, claims, today })))
  })
  const jobs = Array.from({ length: Math.max(...lists.map(l => l.length)) }, (_, i) => lists.map(l => l[i])).flat().filter(Boolean)
  await pool(jobs, o.jobs, async ({ outDir, r, s, claims, today }) => {
    try {
      s.score = await scoreArtifact({ file: s.file, kind: s.kind, task: taskOf(r.task), outDir: join(outDir, r.task, `${r.steps.indexOf(s) + 1}-${s.kind}`), judge: o.judge, judgeModel: o.judgeModel, readings: o.readings, claims, today, ledger, reuse })
      say(`${r.task} ${s.kind}: ${Math.round(s.score.score)}${!s.score.claims ? '' : s.score.claims.complete ? `, ${s.score.claims.count} doubtful claims` : ', claim check incomplete'}`)
    } catch (error) {
      s.problem = `scoring failed: ${error.message}`
      s.unscored = error instanceof LimitReached || /^judge/.test(error.message)
      say(`${r.task} ${s.kind}: ${s.problem}`)
    }
  })
}

function finishReport(o, outDir, meta, results, started) {
  meta.minutes = Math.round((Date.now() - started) / 60000)
  const { file, summary } = writeReport(outDir, meta, results, { history: join(HOME_DIR, 'history.jsonl') })
  console.log(`\n${o.judge ? 'Legan deliverable score' : 'Fixed checks alone, not the score'}: ${summary.overall} / 100, readings ${summary.low} to ${summary.high}, real difference from ${summary.real} (reports ${summary.report ?? '–'}, decks ${summary.deck ?? '–'}; delivered ${summary.delivered}/${summary.asked})`)
  console.log(`Report: ${file}`)
  return summary
}

async function run(o) {
  const tasks = pickTasks(o)
  const started = Date.now()
  const outDir = o.out ?? join(HOME_DIR, `${stamp()}-run`)
  mkdirSync(outDir, { recursive: true })
  const meta = { mode: 'run', code: o.code, commit: commitOf(o.code), agent: o.agent, model: o.model, engine: o.engine, judge: o.judge ? o.judgeModel : null, startedAt: new Date().toISOString(), tasks: tasks.map(t => t.id) }
  say(`${tasks.length} tasks on ${meta.commit} with ${o.agent} ${o.model}, ${o.jobs} at a time, into ${outDir}`)
  const stack = await startStack({ code: o.code, agent: o.agent, engine: o.engine, claude: o.claude, codex: o.codex, say })
  let results
  try {
    results = await pool(tasks, o.jobs, t => runTask(stack, t, { outDir, model: o.model, agent: o.agent, engine: o.engine, timeoutMs: 30 * 60_000, say }))
  } finally {
    await stack.stop()
  }
  await scoreAll(o, [{ outDir, results }])
  const summary = finishReport(o, outDir, meta, results, started)
  return summary.delivered === summary.asked ? 0 : 1
}

async function replay(o) {
  const from = o.from ?? (existsSync(join(HOME_DIR, 'baseline')) ? realpathSync(join(HOME_DIR, 'baseline')) : null)
  if (!from || !existsSync(join(from, 'score.json'))) throw new Error(`no saved run to replay; pass --from <run dir> or link a full run as (${join(HOME_DIR, 'baseline')})`)
  const saved = JSON.parse(readFileSync(join(from, 'score.json'), 'utf8'))
  const started = Date.now()
  const outDir = o.out ?? join(HOME_DIR, `${stamp()}-replay`)
  const meta = { mode: 'replay', code: o.code, commit: commitOf(o.code), from, agent: null, model: saved.meta.model, writtenAt: saved.meta.writtenAt ?? saved.meta.startedAt, judge: o.judge ? o.judgeModel : null, startedAt: new Date().toISOString() }
  say(`replaying ${from} through ${meta.commit}`)
  const stack = await startStack({ code: o.code, agent: null, say })
  const results = []
  try {
    for (const t of saved.tasks) {
      if (o.ids && !o.ids.includes(t.task)) continue
      const dir = join(outDir, t.task)
      mkdirSync(dir, { recursive: true })
      const steps = []
      for (const [i, s] of t.steps.entries()) {
        if (o.kind && s.kind !== o.kind) continue
        const doc = join(from, t.task, `${i + 1}-${s.kind}.document.json`)
        const step = { kind: s.kind, title: s.title, state: existsSync(doc) ? 'replayed' : s.state }
        if (!existsSync(doc)) step.problem = s.problem ?? 'the run saved no document'
        else {
          try {
            step.file = await replayDocument(stack, doc, join(dir, `${i + 1}-${s.kind}.${s.kind === 'deck' ? 'pptx' : 'docx'}`))
          } catch (error) {
            step.problem = error.message
          }
        }
        steps.push(step)
      }
      results.push({ task: t.task, lang: t.lang, steps })
    }
  } finally {
    await stack.stop()
  }
  await scoreAll(o, [{ outDir, results, written: meta.writtenAt }])
  finishReport(o, outDir, meta, results, started)
  return 0
}

function loadRun(dir) {
  const path = join(dir, 'score.json')
  if (!existsSync(path)) throw new Error(`${dir} is not a finished run or replay: it has no score.json`)
  const { meta, tasks } = JSON.parse(readFileSync(path, 'utf8'))
  const results = tasks.map(t => ({ ...t, steps: t.steps.map((s, i) => {
    const file = join(dir, t.task, s.file?.split('/').at(-1) ?? `${i + 1}`)
    return { kind: s.kind, title: s.title, problem: s.problem, file: s.file && existsSync(file) ? file : null }
  }) }))
  return { dir: realpathSync(dir), meta, results }
}

async function compare(o) {
  const [before, after] = o.files.map(loadRun)
  const outDir = o.out ?? join(HOME_DIR, `${stamp()}-compare`)
  await scoreAll(o, [{ outDir: join(outDir, 'before'), results: before.results, written: before.meta.writtenAt ?? before.meta.startedAt }, { outDir: join(outDir, 'after'), results: after.results, written: after.meta.writtenAt ?? after.meta.startedAt }])
  const origin = r => (r.meta.mode === 'replay' && existsSync(r.meta.from) ? realpathSync(r.meta.from) : r.dir)
  const name = r => `${r.meta.mode} of ${r.meta.commit}, started ${r.meta.startedAt}`
  const meta = { before: name(before), after: name(after), judge: o.judge ? o.judgeModel : null, readings: o.judge ? o.readings : 1, sameDocuments: origin(before) === origin(after) }
  const { file, text } = writeComparison(outDir, meta, before.results, after.results)
  console.log(`\n${text}\n\nReport: ${file}`)
  return 0
}

function install() {
  const checkout = join(HOME_DIR, 'nightly/main')
  mkdirSync(join(HOME_DIR, 'nightly'), { recursive: true })
  if (!existsSync(join(checkout, '.git'))) must('git', ['clone', '--quiet', gitIn(ROOT, ['remote', 'get-url', 'origin']), checkout], ROOT)
  const dir = join(homedir(), '.config/systemd/user')
  mkdirSync(dir, { recursive: true })
  const { service, timer } = nights.units({ node: process.execPath, checkout, path: process.env.PATH, home: homedir() })
  writeFileSync(join(dir, 'legan-outcome.service'), service)
  writeFileSync(join(dir, 'legan-outcome.timer'), timer)
  must('systemctl', ['--user', 'daemon-reload'], ROOT)
  must('systemctl', ['--user', 'enable', '--now', 'legan-outcome.timer'], ROOT)
  console.log('legan-outcome.timer runs at 19:00 UTC. Log: journalctl --user -u legan-outcome')
  return 0
}

function must(command, args, cwd) {
  if (spawnSync(command, args, { cwd, stdio: 'inherit' }).status !== 0) throw new Error(`${command} ${args[0]} failed`)
}

function gitIn(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.trim()}`)
  return r.stdout.trim()
}

function firstState() {
  const base = join(HOME_DIR, 'baseline')
  if (!existsSync(join(base, 'score.json'))) return { last: {}, rows: [] }
  const { meta, tasks } = JSON.parse(readFileSync(join(base, 'score.json'), 'utf8'))
  const last = Object.fromEntries(tasks.map(t => [t.task, { dir: realpathSync(base), commit: meta.commit, at: meta.startedAt, model: t.steps[0].model }]))
  return { last, weekAt: meta.startedAt, rows: [] }
}

const load = () => loadavg()[1] / availableParallelism()

async function quiet(ms) {
  for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 5 * 60_000))) {
    if (load() < nights.BUSY) return true
    if (Date.now() >= end) return false
  }
}

async function doTasks(o, session, ledger) {
  const tasks = TASKS.filter(t => session.tasks.includes(t.id))
  const doneIn = t => {
    const path = join(session.dir, t.id, 'run.json')
    const run = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
    return run?.steps.length === t.steps.length && run.steps.every(s => s.file || s.problem) ? run : null
  }
  if (tasks.every(doneIn)) return tasks.map(doneIn)
  if (commitOf(o.code) !== session.commit) return tasks.map(t => doneIn(t) ?? { task: t.id, lang: t.lang, steps: t.steps.map(s => ({ kind: s.kind, title: s.title, unscored: true, problem: 'not run: main moved on after the run stopped' })) })
  const stack = await startStack({ code: o.code, claude: o.claude, say })
  try {
    const results = []
    for (const t of tasks) results.push(doneIn(t) ?? await runTask(stack, t, { outDir: session.dir, model: nights.MODEL, agent: 'claude', timeoutMs: 30 * 60_000, ledger, before: results.flatMap(r => r.steps).filter(s => s.file).length, say }))
    return results
  } finally {
    await stack.stop()
  }
}

async function judgeNight(o, changes, session, results, ledger, state) {
  const { at, kind, commit, dir } = session
  const fits = r => r.steps.every(s => !s.unscored)
  const last = results.filter(fits).map(r => r.task).filter(id => state.last[id]?.model === nights.MODEL && existsSync(join(state.last[id].dir, 'score.json')))
  const before = last.flatMap(id => loadRun(state.last[id].dir).results.filter(t => t.task === id))
  const judge = { ...o, jobs: 2, judgeModel: nights.MODEL }
  await scoreAll(judge, [{ outDir: dir, results, written: at }, { outDir: join(dir, 'last'), results: before, claims: false }], { ledger, reuse: true })
  const scored = results.filter(fits).map(r => r.task)
  const missing = results.filter(r => !fits(r)).map(r => r.task)
  const notes = [state.week ? `Scored ${state.week.of - state.week.left.length + scored.length} of ${state.week.of} tasks this week, ${scored.length} of them tonight` : `Scored ${scored.length} of ${results.length} tasks`, `Spent $${ledger.spent().toFixed(2)} at list price ($${ledger.spent('agent').toFixed(2)} agent, $${ledger.spent('judge').toFixed(2)} judge) of a $${ledger.limit} limit`, ...(missing.length ? [`Not scored: ${missing.join(', ')} (${[...new Set(results.flatMap(r => r.steps).filter(s => s.unscored).map(s => s.problem))].join('; ')})`] : [])]
  finishReport(judge, dir, { mode: kind, code: o.code, commit, agent: 'claude', model: nights.MODEL, judge: nights.MODEL, startedAt: at, notes }, results, Date.parse(at))
  const from = last.map(id => state.last[id].commit).sort((a, b) => (changes(b)?.length ?? Infinity) - (changes(a)?.length ?? Infinity) || 0)[0]
  const compared = last.length ? writeComparison(join(dir, 'compare'), { before: `last scores, from ${from}`, after: `main at ${commit}`, judge: nights.MODEL, readings: o.readings, sameDocuments: false, notes }, before, results.filter(r => last.includes(r.task))) : null
  if (compared) console.log(compared.text)
  const dropped = compared ? nights.droppedTotals(compared.result).length > 0 : false
  const tasks = scored.join(', ') || 'none'
  const commits = dropped ? changes(from) : []
  return {
    scored,
    row: nights.rowOf({ at, kind, commit, comparison: compared?.result, tasks, spent: ledger.spent(), dropped, note: scored.length ? null : 'nothing scored' }),
    notices: dropped ? [nights.noticeOf.drop(session, { comparison: compared.result, from, to: commit, model: nights.MODEL, commits })] : [],
  }
}

async function postWaiting({ dir, store, send }) {
  const waiting = store.read().notices?.length ?? 0
  await flush({ dir, store, send, say })
  const left = store.read().notices ?? []
  for (const n of left) console.log(`\n===== ${n.name}: paste this into ${nights.ISSUE}, then delete ${join(dir, 'outbox', `${n.name}.md`)} =====\n${n.body}`)
  console.log(left.length ? `\n${left.length} comment${left.length === 1 ? '' : 's'} still to post.` : `Nothing left to post${waiting ? `; ${waiting} done` : ''}.`)
  return left.length && send ? 1 : 0
}

async function nightly(o) {
  const dir = join(HOME_DIR, 'nightly')
  mkdirSync(dir, { recursive: true })
  const store = stateIn(dir, firstState)
  const changes = from => nights.changesSince(o.code, from)
  const changed = from => changes(from)?.length !== 0
  const all = TASKS.map(t => t.id)
  if (o.dryRun) {
    const plan = nights.plan(store.read(), { now: Date.now(), all, changed })
    say(`${plan.kind}: ${plan.reason}${plan.tasks.length ? ` (${plan.tasks.join(', ')})` : ''}`)
    return 0
  }
  const release = await holdLock(realpathSync(dir))
  if (!release) {
    say('another nightly run is still going')
    return 0
  }
  try {
    const key = existsSync(KEY_FILE) ? readFileSync(KEY_FILE, 'utf8').trim() : null
    const send = key ? notice => nights.post(notice, { key }) : null
    if (o.post) return await postWaiting({ dir, store, send })
    await runNight({
      dir, store, all, changed, say, commit: commitOf(o.code),
      ready: async () => o.now || quiet(4 * 3600_000),
      work: (session, ledger) => doTasks(o, session, ledger),
      judge: (session, results, ledger, state) => judgeNight(o, changes, session, results, ledger, state),
      send,
    })
    return 0
  } finally {
    release()
  }
}

async function score(o) {
  const outDir = o.out ?? join(HOME_DIR, `${stamp()}-score`)
  const started = Date.now()
  const results = []
  for (const file of o.files) {
    const kind = file.endsWith('.pptx') ? 'deck' : file.endsWith('.docx') ? 'report' : null
    if (!kind) throw new Error(`${file} is not a .docx or .pptx`)
    const name = file.split('/').at(-1)
    const task = { id: name, lang: o.lang, facts: [], brief: 'No task brief: judge the file on its own against a consulting-grade bar.', steps: [{ kind, message: '' }] }
    const s = { kind, title: name, file, state: 'given' }
    s.score = await scoreArtifact({ file, kind, task, outDir: join(outDir, `${results.length + 1}-${name.replace(/\W+/g, '-')}`), judge: o.judge, judgeModel: o.judgeModel, readings: o.readings })
    results.push({ task: name, lang: o.lang, steps: [s] })
  }
  finishReport(o, outDir, { mode: 'score', code: '-', commit: '-', judge: o.judge ? o.judgeModel : null, startedAt: new Date().toISOString() }, results, started)
  return 0
}

export async function main(argv) {
  const o = parseCli(argv)
  if (o.help) {
    console.log(USAGE)
    return 0
  }
  if (o.error) {
    console.error(`${o.error}\n\n${USAGE}`)
    return 64
  }
  mkdirSync(HOME_DIR, { recursive: true })
  if (o.mode === 'tasks') {
    for (const t of TASKS) console.log(`${t.id.padEnd(28)} ${t.lang}  ${t.steps.map(s => s.kind).join(' + ')}`)
    return 0
  }
  if (o.install) return install()
  if (!o.post) await checkFonts()
  if (o.mode === 'run') return run(o)
  if (o.mode === 'compare') return compare(o)
  if (o.mode === 'replay') return replay(o)
  if (o.mode === 'nightly') return nightly(o)
  return score(o)
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(code => process.exit(code), error => {
    console.error(error.message)
    process.exit(1)
  })
}
