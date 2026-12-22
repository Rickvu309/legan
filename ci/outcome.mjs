import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { commitOf, pool, replayDocument, runTask, startStack } from './outcome/drive.mjs'
import { checkFonts } from './outcome/render.mjs'
import { writeComparison, writeReport } from './outcome/report.mjs'
import { scoreArtifact } from './outcome/score.mjs'
import { TASKS } from './outcome/tasks.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const HOME_DIR = process.env.LEGAN_OUTCOME_DIR ?? join(homedir(), 'tmp/legan-outcome')

export const USAGE = `Usage:
  node ci/outcome.mjs run    [--code <checkout>] [--tasks <id,id>] [--kind report|deck] [--agent claude|codex] [--model <m>] [--jobs <n>] [--out <dir>] [--no-judge]
  node ci/outcome.mjs replay [--code <checkout>] [--from <run dir>] [--kind report|deck] [--out <dir>] [--no-judge]
  node ci/outcome.mjs compare <run dir before> <run dir after> [--out <dir>] [--readings <n>]
  node ci/outcome.mjs score  <file.docx|file.pptx>... [--lang vi|en] [--out <dir>] [--no-judge]
  node ci/outcome.mjs tasks

Scores the reports (DOCX) and decks (PPTX) Legan hands over, from 0 to 100.
run      starts a fresh local Legan from --code (default this checkout): embedded Postgres, its server, its runner, and
         the real Claude Code (or Codex) on --model (default opus, the app's default). Each task uploads fictional
         source files to a project and asks for a report or deck the way a person would. Every artefact is exported,
         rendered with LibreOffice, checked and judged by a model against a consulting-grade bar.
replay   puts the documents a past run saved (default: ${join(HOME_DIR, 'baseline')}) into a fresh local Legan from --code and
         scores its exports again. No agent: it measures the exporters (pptx.ts, docx*.ts) of that checkout alone.
compare  scores the files of two runs or replays together, and says which differences are larger than the noise.
         Use this, not two separate scores, to decide whether a change helped.
score    scores files as they are.
Output goes to --out (default ${HOME_DIR}/<stamp>-<mode>): report.md with pictures, score.json, the artefacts.
Every run appends one line to ${join(HOME_DIR, 'history.jsonl')}. --jobs runs tasks side by side (default 3).
Each score is the median of --readings judge readings (default 3).
Rendering needs LibreOffice, poppler and Carlito (the stand-in for Calibri); the command stops if a font is missing.`

export function parseCli(argv) {
  const [mode, ...rest] = argv
  if (!mode || mode === '--help' || mode === 'help') return { help: true }
  if (!['run', 'replay', 'compare', 'score', 'tasks'].includes(mode)) return { error: `unknown command ${mode}` }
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
        jobs: { type: 'string', default: '3' },
        readings: { type: 'string', default: '3' },
        out: { type: 'string' },
        from: { type: 'string' },
        lang: { type: 'string', default: 'en' },
        claude: { type: 'string' },
        codex: { type: 'string' },
        'judge-model': { type: 'string', default: 'opus' },
        'no-judge': { type: 'boolean', default: false },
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
    jobs,
    out: v.out ? resolve(v.out) : null,
    from: v.from ? resolve(v.from) : null,
    lang: v.lang,
    files: parsed.positionals.map(f => resolve(f)),
    claude: v.claude ?? null,
    codex: v.codex ?? null,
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

async function scoreAll(o, sets) {
  const lists = sets.map(({ outDir, results }) => results.flatMap(r => r.steps.filter(s => s.file).map(s => ({ outDir, r, s }))))
  const jobs = Array.from({ length: Math.max(...lists.map(l => l.length)) }, (_, i) => lists.map(l => l[i])).flat().filter(Boolean)
  await pool(jobs, o.jobs, async ({ outDir, r, s }) => {
    try {
      s.score = await scoreArtifact({ file: s.file, kind: s.kind, task: taskOf(r.task), outDir: join(outDir, r.task, `${r.steps.indexOf(s) + 1}-${s.kind}`), judge: o.judge, judgeModel: o.judgeModel, readings: o.readings })
      say(`${r.task} ${s.kind}: ${Math.round(s.score.score)}`)
    } catch (error) {
      s.problem = `scoring failed: ${error.message}`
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
  const meta = { mode: 'run', code: o.code, commit: commitOf(o.code), agent: o.agent, model: o.model, judge: o.judge ? o.judgeModel : null, startedAt: new Date().toISOString(), tasks: tasks.map(t => t.id) }
  say(`${tasks.length} tasks on ${meta.commit} with ${o.agent} ${o.model}, ${o.jobs} at a time, into ${outDir}`)
  const stack = await startStack({ code: o.code, agent: o.agent, claude: o.claude, codex: o.codex, say })
  let results
  try {
    results = await pool(tasks, o.jobs, t => runTask(stack, t, { outDir, model: o.model, agent: o.agent, timeoutMs: 30 * 60_000, say }))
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
  const meta = { mode: 'replay', code: o.code, commit: commitOf(o.code), from, agent: null, model: saved.meta.model, judge: o.judge ? o.judgeModel : null, startedAt: new Date().toISOString() }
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
  await scoreAll(o, [{ outDir, results }])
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
  await scoreAll(o, [{ outDir: join(outDir, 'before'), results: before.results }, { outDir: join(outDir, 'after'), results: after.results }])
  const origin = r => (r.meta.mode === 'replay' ? r.meta.from : r.dir)
  const name = r => `${r.meta.mode} of ${r.meta.commit}, started ${r.meta.startedAt}`
  const meta = { before: name(before), after: name(after), judge: o.judge ? o.judgeModel : null, readings: o.judge ? o.readings : 1, sameDocuments: origin(before) === origin(after) }
  const { file, text } = writeComparison(outDir, meta, before.results, after.results)
  console.log(`\n${text}\n\nReport: ${file}`)
  return 0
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
  await checkFonts()
  if (o.mode === 'run') return run(o)
  if (o.mode === 'compare') return compare(o)
  if (o.mode === 'replay') return replay(o)
  return score(o)
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main(process.argv.slice(2)).then(code => process.exit(code), error => {
    console.error(error.message)
    process.exit(1)
  })
}
