import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { carries, checkClaims, grounded, readFindings, readVerdicts, settle } from './claims.mjs'
import { comparison, summarize, writeReport } from './report.mjs'
import { SCORER } from './rubric.mjs'
import { scoreArtifact } from './score.mjs'

const text = 'We get our money back at a $50M exit. Release no money until all conditions are met. We pay $2.0M at close.'
const sources = { 'sources/terms.md': '- Liquidation preference: 1x, non-participating.' }
const claim = extra => ({ kind: 'wrong', quote: 'We get our money back at a $50M exit', evidence: 'Liquidation preference: 1x, non-participating.', why: 'x', ...extra })
const kept = extra => grounded([claim(extra)], { text, sources }).length

test('a finding counts only when its quote is in the work and its evidence is in a source', () => {
  assert.equal(kept({}), 1)
  assert.equal(kept({ quote: 'We triple our money at a $50M exit' }), 0)
  assert.equal(kept({ evidence: 'Liquidation preference: 2x' }), 0)
})

test('a contradiction needs a second, different passage of the work; an unsupported claim needs no evidence', () => {
  assert.equal(kept({ kind: 'contradictory', quote: 'Release no money until all conditions are met', evidence: 'We pay $2.0M at close' }), 1)
  assert.equal(kept({ kind: 'contradictory', evidence: 'We get our money back at a $50M exit' }), 0)
  assert.equal(kept({ kind: 'unsupported', evidence: '' }), 1)
})

test('quotes match through curly quotes, dashes, spacing and an ellipsis', () => {
  assert.ok(carries('Giá cao hơn khoảng 75–95 tỷ  đồng so với “mức đạt”', 'khoảng 75-95 tỷ đồng so với "mức đạt"'))
  assert.ok(carries('one two three four five', 'one two … five'))
  assert.ok(!carries('one two', 'one three'))
})

const answer = (claims, extra = {}) => JSON.stringify({ read: ['sources/terms.md'], checked: 9, claims, ...extra })
const finds = reply => readFindings(reply, ['sources/terms.md'])

test('a finder that read nothing, checked nothing or copied the sample is refused; an honest empty list is not', () => {
  assert.deepEqual(finds(answer([])), [])
  assert.throws(() => finds('{"claims":[]}'), /did not read sources/)
  assert.throws(() => finds(answer([], { checked: 0 })), /checked no statement/)
  assert.throws(() => finds(answer([{ kind: 'wrong', quote: '', evidence: '', file: '', why: '' }])), /half filled/)
  assert.throws(() => finds(answer([claim({ kind: 'style' })])), /half filled/)
  assert.throws(() => finds(answer([claim({ evidence: '' })])), /half filled/)
})

const verdicts = (...list) => readVerdicts(JSON.stringify({ verdicts: list.map(([upheld, same_as = null], i) => ({ n: i + 1, upheld, same_as })) }), 3)

test('refuted findings and repeats are dropped, and every repeat ends at a claim that stands', () => {
  const three = [claim({}), claim({ why: 'y' }), claim({ why: 'z' })]
  const left = (...list) => settle(three, verdicts(...list)).map(c => c.why)
  assert.deepEqual(left([true], [true, 1], [false]), ['x'])
  assert.deepEqual(left([true, 2], [true, 3], [true]), ['z'])
  assert.throws(() => verdicts([true, 9], [true], [true]), /does not stand/)
  assert.throws(() => verdicts([true, 2], [false], [true]), /does not stand/)
  assert.throws(() => verdicts([true, 2], [true, 1], [true]), /does not stand/)
  assert.throws(() => verdicts([true], [true]), /2 verdicts on 3/)
})

const folder = t => {
  const dir = mkdtempSync(join(tmpdir(), 'outcome-claims-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('a failed check is reported as incomplete, never as nothing found', async t => {
  const dir = folder(t)
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/terms.md'), sources['sources/terms.md'])
  const stub = join(dir, 'claude')
  process.env.OUTCOME_JUDGE_CLAUDE = stub
  t.after(() => delete process.env.OUTCOME_JUDGE_CLAUDE)
  const check = async reply => {
    writeFileSync(stub, `#!${process.execPath}\nprocess.stdin.resume().on('end', () => console.log(${JSON.stringify(JSON.stringify({ result: reply, total_cost_usd: 0.1 }))}))\n`)
    chmodSync(stub, 0o755)
    return checkClaims({ kind: 'report', task: { sourceDir: join(dir, 'src') }, text, today: 'today' })
  }
  assert.equal((await check(answer([]))).complete, true)
  for (const reply of ['', '{"claims":[]}', '{"read":[],"checked":0,"claims":[{"kind":"wrong","quote":"","evidence":"","file":"","why":""}]}', answer([claim({ quote: 'words the work never says' })])]) assert.equal((await check(reply)).complete, false, reply)
  const broken = await check('{"claims":[]}')
  const tasks = [{ task: 't', lang: 'en', steps: [{ kind: 'report', score: { score: 80, readings: [80], checks: [], pages: [], claims: broken } }] }]
  const { file, summary } = writeReport(join(dir, 'out'), { mode: 'run', judge: 'm' }, tasks)
  const md = readFileSync(file, 'utf8')
  assert.equal(summary.claims, null)
  assert.match(md, /\| check incomplete \|/)
  assert.doesNotMatch(md, /0 \+ 0|No wrong/)
  const c = comparison(tasks, report([]), {})
  assert.equal(c.claims, null)
  assert.deepEqual(c.claimsUnfinished, ['t report'])
})

test('a resumed run reuses a score only from the same scorer', async t => {
  const dir = folder(t)
  const file = join(dir, 'missing.docx')
  const again = scorer => {
    writeFileSync(join(dir, 'score.json'), JSON.stringify({ scorer, score: 42 }))
    return scoreArtifact({ file, outDir: dir, reuse: true, judge: false })
  }
  assert.equal((await again(SCORER)).score, 42)
  await assert.rejects(again(SCORER - 1))
  await assert.rejects(again(undefined))
})

const report = kinds => [{ task: 't', lang: 'en', steps: [{ kind: 'report', score: { score: 80, readings: [80], checks: [], claims: { complete: true, claims: kinds.map(kind => claim({ kind })) } } }] }]

test('mistakes and unsupported claims are counted apart from the score and from each other', () => {
  const s = summarize(report(['wrong', 'contradictory', 'unsupported']))
  assert.equal(s.overall, 80)
  assert.deepEqual(s.claims, { artefacts: 1, mistakes: 2, unsupported: 1 })
  const c = comparison(report(['wrong', 'unsupported']), report([]), {})
  assert.deepEqual(c.claims.map(x => x.mistakes), [1, 0])
})
