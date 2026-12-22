import test from 'node:test'
import assert from 'node:assert/strict'
import { GROUPS, LIMITS, MODEL, WEEK_NIGHTS, allowance, changesSince, dropComment, droppedTotals, plan, noticeOf, post, record, rowOf, scrub, tableComment } from './nightly.mjs'
import { comparison } from './report.mjs'
import { TASKS } from './tasks.mjs'

const all = TASKS.map(t => t.id)
const now = Date.parse('2026-12-24T19:00:00Z')
const state = (commit, extra = {}) => ({ last: Object.fromEntries(all.map(id => [id, { dir: '/x', commit, at: '2026-12-22T00:00:00Z', model: MODEL }])), weekAt: '2026-12-22T00:00:00Z', rows: [], ...extra })
const ask = (s, changed) => plan(s, { now, all, changed })

test('each night has a deck, a Vietnamese report and an English report, and the nights cover every task', () => {
  for (const group of GROUPS) {
    const made = group.flatMap(id => { const t = TASKS.find(x => x.id === id); return t.steps.map(s => `${t.lang} ${s.kind}`) })
    assert.ok(made.some(m => m.endsWith('deck')) && made.includes('vi report') && made.includes('en report'), group.join())
  }
  assert.deepEqual([...new Set(GROUPS.flat())].sort(), [...all].sort())
})

test('a night is skipped when nothing that shapes a deliverable changed', () => {
  assert.equal(ask(state('a'), () => false).kind, 'skip')
})

test('after one change the nights cover all seven tasks, then go quiet', () => {
  let s = state('old')
  const seen = new Set()
  for (let night = 0; night < GROUPS.length; night++) {
    const p = ask(s, commit => commit === 'old')
    assert.equal(p.kind, 'night')
    p.tasks.forEach(id => seen.add(id))
    s = record(s, { session: { at: 'x', kind: 'night', group: p.group, tasks: p.tasks, commit: 'new', dir: '/y' }, scored: p.tasks, row: {} })
  }
  assert.equal(seen.size, all.length)
  assert.equal(ask(s, commit => commit === 'old').kind, 'skip')
})

test('a task the spending limit cut stays due', () => {
  const s = record(state('old'), { session: { at: 'x', kind: 'night', group: 0, tasks: GROUPS[0], commit: 'new', dir: '/y' }, scored: GROUPS[0].slice(0, 1), row: {} })
  assert.equal(s.last[GROUPS[0][1]].commit, 'old')
})

test('every task runs once a week, and scores by another model are not reused', () => {
  assert.equal(plan(state('a'), { now: Date.parse('2026-12-29T19:00:00Z'), all, changed: () => false }).kind, 'week')
  const s = state('a')
  s.last[all[0]].model = 'another'
  assert.equal(ask(s, () => false).kind, 'night')
})

test('a weekly run cut by its limit stays due until the missing tasks are scored', () => {
  const night = (s, tasks, scored) => record(s, { session: { at: '2026-12-29T19:00:00Z', kind: 'week', tasks, commit: 'new', dir: '/y' }, scored, row: {} })
  const cut = night(state('new'), all, all.slice(0, 5))
  assert.equal(cut.weekAt, '2026-12-22T00:00:00Z')
  const next = ask(cut, () => false)
  assert.equal(next.kind, 'week')
  assert.deepEqual(next.tasks, all.slice(5))
  const done = night(cut, next.tasks, next.tasks)
  assert.equal(done.weekAt, '2026-12-29T19:00:00Z')
  assert.equal(done.week, undefined)
  assert.equal(ask(done, () => false).kind, 'skip')
})

test('a week has one allowance across its nights, and ends incomplete when it runs out', () => {
  const night = (s, tasks, scored, spent) => record(s, { session: { at: '2026-12-29T19:00:00Z', kind: 'week', tasks, commit: 'new', dir: '/y' }, scored, spent, row: { result: 'within noise' } })
  const first = night(state('new'), all, all.slice(0, 4), 10)
  assert.equal(allowance(first, 'week'), LIMITS.week - 10)
  assert.equal(allowance(first, 'night'), LIMITS.night)
  assert.match(first.rows[0].result, /week goes on/)
  const second = night(first, first.week.left, all.slice(4, 5), LIMITS.week - 11)
  assert.equal(second.week, undefined)
  assert.equal(second.rows[1].tasks, `5 of ${all.length} this week`)
  assert.match(second.rows[1].result, /week incomplete/)
  assert.equal(ask(second, () => false).kind, 'skip')
})

test('a task that never fits the limit does not hold the week open for ever', () => {
  let s = state('new')
  for (let n = 0; n < WEEK_NIGHTS; n++) s = record(s, { session: { at: '2026-12-29T19:00:00Z', kind: 'week', tasks: s.week?.left ?? all, commit: 'new', dir: '/y' }, scored: [], row: {} })
  assert.equal(s.week, undefined)
})

const set = (...values) => values.map((v, i) => ({ task: `t${i}`, steps: [{ kind: 'report', score: { score: v, readings: [v, v, v] } }] }))

test('only a fall larger than the noise is called a drop, and it names the commits', () => {
  assert.equal(droppedTotals(comparison(set(80, 80), set(79, 80), {})).length, 0)
  assert.equal(droppedTotals(comparison(set(60, 60), set(80, 80), {})).length, 0)
  const c = comparison(set(80, 80), set(60, 80), {})
  assert.ok(droppedTotals(c).length > 0)
  const text = dropComment({ comparison: c, from: 'aaa', to: 'bbb', model: MODEL, commits: [{ sha: 'abc1234', subject: 'feat: x' }] })
  assert.match(text, /overall 80 → 70/)
  assert.match(text, /\/commit\/abc1234\) feat: x/)
  assert.equal(scrub(text), text)
})

test('a commit that main no longer holds counts as a change instead of stopping the night', () => {
  assert.equal(changesSince(import.meta.dirname, '0000000000000000000000000000000000000001'), null)
  assert.deepEqual(changesSince(import.meta.dirname, 'HEAD'), [])
  const c = comparison(set(80), set(60), {})
  assert.match(dropComment({ comparison: c, from: 'gone', to: 'bbb', model: MODEL, commits: null }), /gone is no longer in main/)
})

test('the running table gains one line a night with its cost', () => {
  const row = rowOf({ at: '2026-12-24T19:00:00Z', kind: 'night', commit: 'bbb', comparison: comparison(set(80), set(81), {}), tasks: 't0', spent: 6.123, dropped: false })
  const text = tableComment([row])
  assert.match(text, /\| 2026-12-24 \| bbb \| t0 \| 80 \| 81 \| \+1 \| .* \| within noise \| \$6\.12 \|$/)
})

test('proxy hosts, tokens, links and home paths never reach a report', () => {
  const env = { ANTHROPIC_BASE_URL: 'https://proxy.internal.example:8443/v1', ANTHROPIC_AUTH_TOKEN: 'tok-1234567890' }
  const text = scrub('via proxy.internal.example:8443 with tok-1234567890 at /home/someone/x.docx, https://proxy.internal.example/a, lin_api_abcdefgh123, ![p](a/pages/page-1.png)', { env, home: '/home/someone' })
  assert.doesNotMatch(text, /proxy|tok-|someone|lin_api|https/)
  assert.match(text, /!\[p\]\(a\/pages\/page-1\.png\)/)
})

test('a comment keeps one id, so sending it again changes it instead of adding another', async () => {
  const comments = new Map()
  const fetch = async (url, init) => {
    const { query, variables: v } = JSON.parse(init.body)
    const ok = query.includes('commentUpdate') ? comments.has(v.id) : !comments.has(v.id)
    if (ok) comments.set(v.id, v.body)
    return { status: 200, json: async () => (ok ? { data: { done: { comment: { id: v.id } } } } : { errors: [{ message: 'no such comment' }] }) }
  }
  const first = noticeOf.table([])
  await post(first, { key: 'k', fetch })
  await post(first, { key: 'k', fetch })
  await post({ ...noticeOf.table([]), body: 'later' }, { key: 'k', fetch })
  assert.deepEqual([...comments], [[first.id, 'later']])
  assert.match(first.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
  await assert.rejects(post(first, { key: 'k', fetch: async () => ({ status: 401, json: async () => ({ errors: [{ message: 'no access' }] }) }) }), /no access/)
})
