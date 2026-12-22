import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseCli } from './outcome.mjs'
import { runTask } from './outcome/drive.mjs'
import { readingSd, realDifference } from './outcome/noise.mjs'
import { checkFonts } from './outcome/render.mjs'
import { combine } from './outcome/rubric.mjs'
import { comparison, summarize, writeReport } from './outcome/report.mjs'
import { TASKS } from './outcome/tasks.mjs'

test('run defaults to the app default model, this checkout and three tasks at a time', () => {
  const o = parseCli(['run'])
  assert.equal(o.mode, 'run')
  assert.equal(o.model, 'opus')
  assert.equal(o.agent, 'claude')
  assert.equal(o.jobs, 3)
  assert.equal(o.judge, true)
  assert.equal(parseCli(['run', '--agent', 'codex']).model, 'gpt-5-codex')
  assert.deepEqual([o.engine, parseCli(['run', '--engine', 'new']).engine], ['old', 'new'])
})

test('bad input is refused with a reason', () => {
  assert.match(parseCli(['run', '--tasks', 'nope']).error, /unknown task nope/)
  assert.match(parseCli(['run', '--kind', 'memo']).error, /report or deck/)
  assert.match(parseCli(['run', '--jobs', '0']).error, /whole number/)
  assert.match(parseCli(['run', '--engine', 'fast']).error, /new or old/)
  assert.match(parseCli(['score']).error, /at least one file/)
  assert.match(parseCli(['launch']).error, /unknown command/)
  assert.equal(parseCli([]).help, true)
})

test('the task set covers both languages and both artefacts, with organic requests', () => {
  assert.ok(TASKS.length >= 6 && TASKS.length <= 8)
  assert.ok(TASKS.some(t => t.lang === 'vi') && TASKS.some(t => t.lang === 'en'))
  assert.ok(TASKS.some(t => t.steps.some(s => s.fromReport)))
  assert.equal(new Set(TASKS.map(t => t.id)).size, TASKS.length)
  for (const t of TASKS) {
    for (const s of t.steps) assert.doesNotMatch(s.message, /\b(eval\w*|tests?|judge\w*|rubric|scor\w*|benchmark|candidate|report\.md|deck\.json)\b/i, `${t.id}: ${s.message}`)
  }
})

const artefact = (kind, deterministic, rubric) => ({ kind, state: 'done', score: { score: 0.4 * deterministic + 0.6 * rubric, deterministic, rubric: { score: rubric, criteria: [] }, checks: [], pages: [] } })

test('a deck from another engine than the run asked for is a failed task, not a score', async t => {
  const outDir = mkdtempSync(join(tmpdir(), 'outcome-engine-'))
  t.after(() => rmSync(outDir, { recursive: true, force: true }))
  const made = async (deck, engine) => {
    const b = {
      mutate: async () => [], record: async (kind, id) => ({ data: kind === 'issues' ? { document: 'deck-1' } : { id, kind: 'deck', ...deck } }),
      fetch: async () => new Response('file'),
      api: { runs: { start: async () => ({ id: 'run-1' }), get: async () => ({ id: 'run-1', state: 'done' }) }, documents: { exportUrl: () => '/x' } },
    }
    const { steps } = await runTask({ b, machineId: 'm', work: outDir }, { id: 'q3', lang: 'en', project: {}, files: async () => [], steps: [{ kind: 'deck', title: 'Q3', message: 'Slides' }] }, { outDir, engine, timeoutMs: 1000 })
    return [steps[0].engine, !!steps[0].file, steps[0].problem ?? '']
  }
  assert.deepEqual(await made({ design: {} }, 'new'), ['new', true, ''])
  assert.deepEqual(await made({ slides: [] }, 'old'), ['old', true, ''])
  const [engine, file, problem] = await made({ slides: [] }, 'new')
  assert.deepEqual([engine, file], ['old', false])
  assert.match(problem, /the old one made it/)
})

test('a missing artefact counts as zero in the overall score', () => {
  const s = summarize([{ task: 'a', lang: 'en', steps: [artefact('deck', 100, 50), { kind: 'report', state: 'failed', problem: 'run ended failed' }] }])
  assert.equal(s.overall, 35)
  assert.equal(s.deck, 70)
  assert.equal(s.report, 0)
  assert.equal(s.delivered, 1)
  assert.equal(s.asked, 2)
})

test('the report names the score, each artefact and its failed checks, and history gains one line', t => {
  const dir = mkdtempSync(join(tmpdir(), 'outcome-report-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const deck = artefact('deck', 50, 60)
  deck.score.checks = [{ id: 'units', label: 'numbers carry a space before the unit', pass: false, detail: 'slide 4: 131million', weight: 2 }]
  const { summary } = writeReport(join(dir, 'out'), { mode: 'run', commit: 'abc', code: '/x', startedAt: 'now' }, [{ task: 'board', lang: 'en', steps: [deck] }], { history: join(dir, 'history.jsonl') })
  const md = readFileSync(join(dir, 'out', 'report.md'), 'utf8')
  assert.match(md, /# Legan deliverable score: 56 \/ 100 \(readings 56 to 56\)/)
  assert.match(md, /\| board \| en \| deck \| 56 \| – \| 50 \| 60 \| – \| units \|/)
  assert.match(md, /\*\*fail\*\* numbers carry a space before the unit: slide 4: 131million/)
  assert.equal(summary.overall, 56)
  assert.equal(readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n').length, 1)
})

test('the score is the median reading and keeps every reading', () => {
  const r = combine([{ score: 50, criteria: ['a'] }, { score: 80, criteria: ['b'] }, { score: 60, criteria: ['c'] }])
  assert.equal(r.score, 60)
  assert.deepEqual(r.criteria, ['c'])
  assert.deepEqual(r.readings, [50, 80, 60])
})

test('noisier readings and fewer artefacts need a larger difference', () => {
  const noisy = readingSd([[60, 70, 80], [50, 60, 70]])
  assert.equal(noisy, 10)
  assert.ok(realDifference(noisy) > realDifference(readingSd([[60, 60, 60]])))
  assert.ok(realDifference(noisy, { artefacts: 8 }) < realDifference(noisy))
})

test('a comparison calls a large change real and a small one noise', () => {
  const set = (...values) => values.map((v, i) => ({ task: `t${i}`, steps: [{ kind: 'deck', score: { score: v, readings: [v - 2, v, v + 2] } }] }))
  const { rows, totals } = comparison(set(60, 60), set(61, 85), { sameDocuments: true })
  assert.deepEqual(rows.map(r => r.real), [false, true])
  assert.equal(totals[0].difference, 13)
  assert.equal(totals[0].real, true)
})

test('rendering stops with a plain message when Calibri has no stand-in', async () => {
  await assert.rejects(checkFonts(async () => 'DejaVu Sans'), /Calibri would be drawn in DejaVu Sans.*Install Carlito/)
  await checkFonts(async font => (font === 'Calibri' ? 'Carlito' : 'Liberation Sans'))
})

test('the command runs when it is started through a linked folder', t => {
  const dir = mkdtempSync(join(tmpdir(), 'outcome-link-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(import.meta.dirname, join(dir, 'ci'))
  const r = spawnSync(process.execPath, [join(dir, 'ci/outcome.mjs'), 'tasks'], { encoding: 'utf8', env: { ...process.env, LEGAN_OUTCOME_DIR: join(dir, 'home') } })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim().split('\n').length, TASKS.length)
})

test('nightly --post prints what waits without a key, starts no run, and is done once the files are deleted', t => {
  const home = mkdtempSync(join(tmpdir(), 'outcome-post-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, 'nightly')
  mkdirSync(dir)
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ last: {}, rows: [], notices: [{ id: 'x', name: 'table', body: 'the running table' }] }))
  const post = () => spawnSync(process.execPath, [join(import.meta.dirname, 'outcome.mjs'), 'nightly', '--post'], { encoding: 'utf8', env: { ...process.env, LEGAN_OUTCOME_DIR: home, LEGAN_LINEAR_KEY_FILE: join(home, 'none'), PATH: '' } })
  const first = post()
  assert.equal(first.status, 0, first.stderr)
  assert.match(first.stdout, /the running table[\s\S]*1 comment still to post/)
  assert.equal(existsSync(join(dir, 'runs')), false)
  rmSync(join(dir, 'outbox/table.md'))
  assert.match(post().stdout, /Nothing left to post; 1 done/)
})
