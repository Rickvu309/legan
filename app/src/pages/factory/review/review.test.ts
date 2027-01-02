import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, Blueprint, ReviewGap, SpecProposal, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import { EMPTY, finished, readDraft, typedInto, verdictsOf, writeDraft, type SpecChange } from './draft.ts'
import { gapsOf } from '../gaps.ts'
import { besideFile, isNew, unexplained } from './said.ts'
import { moveOf, nextRevision, nextStepOf } from './nextSteps.ts'
import { barShort, builtBy, evidenceShort, gapWords, plainText, ranked, resultOf, sinceOf, verdictShort } from './words.ts'

const c = (id: string, text = id) => ({ id, text })

test('a half-written review comes back after a reload, and nothing is kept of an empty one', () => {
  const draft = { ...EMPTY, verdicts: { c1: 'unmet' as const }, notes: { c1: 'Gửi hai lần.' }, step: 'changes' as const, note: 'Sửa lại', lesson: '' }
  assert.deepEqual(readDraft(writeDraft(draft)), draft)
  assert.equal(writeDraft(EMPTY), '')
})

test('a damaged saved draft opens as an empty or partly filled review, never as a crash', () => {
  assert.deepEqual(readDraft('{'), EMPTY)
  assert.deepEqual(readDraft('[]'), EMPTY)
  assert.deepEqual(readDraft(JSON.stringify({ verdicts: { c1: 'great', c2: 'met' }, notes: 4, step: 'x', note: 1, change: { kind: 'other' } })), { ...EMPTY, verdicts: { c2: 'met' } })
})

test('new text is kept as it is typed, stays unfinished until it is added, and is dropped when nothing is left of it', () => {
  const start: SpecChange = { kind: 'requirement', of: 'rqm-1', title: 'Remind', body: [], criteria: [], why: '' }
  const isSame = (change: SpecChange) => change.title === start.title
  const typed = typedInto(null, start, { why: 'Paid' }, isSame)
  assert.deepEqual(typed, { ...start, why: 'Paid', unfinished: true })
  const draft = { ...EMPTY, change: typed }
  assert.deepEqual(readDraft(writeDraft(draft)), draft)
  const whole = typedInto(typed, start, { title: 'Remind once' }, isSame)
  assert.deepEqual(whole, { ...start, why: 'Paid', title: 'Remind once', unfinished: true })
  const added = finished(whole!)
  assert.deepEqual(typedInto(added, start, { title: 'Remind twice' }, isSame), { ...added, title: 'Remind twice' })
  assert.equal(typedInto(added, start, { why: ' ' }, isSame)?.unfinished, true)
  assert.equal(typedInto(typed, start, { why: '' }, isSame), null)
  assert.deepEqual(typedInto(added, { ...start, of: 'rqm-2' }, { why: 'Other' }, isSame), { ...start, of: 'rqm-2', why: 'Other', unfinished: true })
})

test('a note without a verdict is sent as unclear, so it reaches the next attempt', () => {
  assert.deepEqual(verdictsOf([c('c1'), c('c2'), c('c3')], { ...EMPTY, verdicts: { c1: 'met' }, notes: { c2: ' Which time zone? ' } }), [{ id: 'c1', verdict: 'met' }, { id: 'c2', verdict: 'unclear', note: 'Which time zone?' }])
})

test('what is not proved is said for every check, criterion and missing part', () => {
  const check = { name: 'Tests', command: 'npm test', exitCode: null, durationMs: null, log: null }
  const gaps = gapsOf({ criteria: [c('c1', 'One email.')], checks: [], evidence: { repository: 'r', base: 'a', head: 'b', branch: 'x', files: [], patch: null, patchTruncated: false, redacted: false, checks: [{ ...check, status: 'not_run', reason: 'The sandbox can’t start.' }, { ...check, name: 'Lint', status: 'passed', exitCode: 0 }] } }, [], true)
  assert.deepEqual(gaps.map(gap => gapWords(gap, [c('c1')])), ['Tests wasn’t run. The sandbox can’t start.', 'You can’t see all the changes here.', 'Not judged, criterion 1: One email.'])
  assert.equal(evidenceShort(gaps), 'Checks: 1 not run. Not all changes are shown')
  assert.equal(verdictShort([c('a'), c('b'), c('d')], { a: 'unmet', b: 'met' }), '1 not met, 1 of 3 criteria left to judge')
  assert.equal(verdictShort([c('a')], { a: 'met' }), 'The criterion is met')
})

test('a changed file the agent names nowhere is not explained, and without a list nothing is said about it', () => {
  const files = ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map(path => ({ path, change: 'modified' as const, added: 1, removed: 0 }))
  const said = {
    criteria: [{ id: 'c1', claim: 'done' as const, places: [{ path: 'a.ts', found: true, words: 'a.ts:12' }] }],
    decisions: [{ chose: 'x', instead: '', why: '', path: { path: 'old.ts', found: true } }], differs: [], notRun: [], missing: [], alsoFound: ['c.ts has no test.'],
  }
  assert.deepEqual([...unexplained(said, [...files, { path: 'new.ts', from: 'old.ts', change: 'renamed', added: 0, removed: 0 }])], ['b.ts', 'd.ts'])
  assert.deepEqual([...unexplained(undefined, files)], [])
})

test('the words after a file name stand beside its link, without the name once more', () => {
  const beside = (words?: string) => besideFile({ path: 'a.test.ts', found: true, ...(words && { words }) })
  assert.deepEqual([beside(), beside('a.test.ts: sums negatives'), beside('a.test.ts::TestSum'), beside('a.test.ts:12-20'), beside('a.test.ts (the loop)')], ['', 'sums negatives', 'TestSum', '12-20', '(the loop)'])
})

test('an attempt is of today when it has a list or its tests were looked at', () => {
  const evidence = { repository: 'r', base: 'a', head: 'b', branch: 'x', files: [], patch: null, patchTruncated: false, redacted: false, checks: [] }
  assert.deepEqual([isNew({ evidence }), isNew({ evidence: { ...evidence, touched: [] } }), isNew({ evidence: null })], [false, true, false])
})

test('a check that did not run never reads as a result', () => {
  const check = { name: 'Tests', command: 'npm test', exitCode: 1, durationMs: 600_000, log: null }
  assert.deepEqual((['failed', 'timed_out', 'not_run', 'passed'] as const).map(status => resultOf({ ...check, status })), ['Failed, exit code 1, 10 min', 'Timed out after 10 min', 'Not run', 'Passed, 10 min'])
})

test('a check that fails since this build comes before one that failed before it, and each says which it is', () => {
  const check = { name: 'Lint', command: 'l', status: 'failed' as const, exitCode: 1, durationMs: 1, log: null }
  const checks = [{ ...check, status: 'not_run' as const }, { ...check, before: 'failed' as const }, { ...check, before: 'not_run' as const, beforeNote: 'It took too long.' }, { ...check, before: 'passed' as const }, check]
  assert.deepEqual(ranked(checks).map(sinceOf), ['Fails since this build', 'Failed before this build too', 'Legan doesn’t know whether it failed before this build. It took too long.', null, null])
})

test('checks that pass without the change are not a proof, and that is only said when every check passed', () => {
  const check = { name: 'Tests', command: 't', status: 'passed' as const, exitCode: 0, durationMs: 1, log: null }
  const gaps = (checks: object[], result: 'pass' | 'fail') => gapsOf({ criteria: [], checks: [], evidence: { repository: 'r', base: 'a', head: 'b', branch: 'x', files: [], patch: null, patchTruncated: false, redacted: false, checks: checks as typeof check[], without: { result, log: null } } }, [], true).filter(gap => gap.kind === 'weak_tests')
  assert.deepEqual(gaps([check], 'pass').map(gap => gapWords(gap, [])), ['The new tests don’t show that it works. Without the change, the checks still pass.'])
  assert.equal(evidenceShort(gaps([check], 'pass')), 'The new tests don’t show that it works')
  assert.deepEqual([gaps([check], 'fail'), gaps([check, { ...check, status: 'failed' }], 'pass')], [[], []])
})

test('moving to a newer revision takes its criteria, and keeps what was reworded for this work order', () => {
  const change = (id: string, change: 'added' | 'changed' | 'removed', before: string | null, after: string | null) => ({ id, of: 'r', criterion: id, requirement: 'REQ-1', change, before, after })
  const move = moveOf([c('a', 'A'), c('b', 'B, for iPhone'), c('own', 'Own')], [change('a', 'changed', 'A', 'A2'), change('b', 'changed', 'B', 'B2'), change('e', 'added', null, 'E'), change('left', 'removed', 'L', null)])
  assert.deepEqual(move.criteria, [c('a', 'A2'), c('b', 'B, for iPhone'), c('own', 'Own'), c('e', 'E')])
  assert.deepEqual(move.changes.map(item => item.id), ['a', 'e'])
})

test('an accepted requirement change is approved, then chosen, then in use, one explicit step at a time', () => {
  const pin = (revision: number) => ({ id: 'r', revision })
  const order = { stage: 'changes_requested', criteria: [c('a')], pins: { blueprint: { id: 'b', revision: 1 }, requirements: [pin(1)], at: '' } } as unknown as WorkOrder
  const blueprint = { id: 'b', approved: { revision: 1, requirements: [pin(1)] } } as unknown as Blueprint
  const newer = { ...blueprint, approved: { revision: 2, at: '', by: '', requirements: [pin(2)] } }
  const proposal = { kind: 'requirement', of: 'r', state: 'accepted', revision: 2 } as unknown as SpecProposal
  const revisions = [{ of: 'r', n: 1, criteria: [c('a')] }, { of: 'r', n: 2, criteria: [c('a'), c('b')] }] as unknown as SpecRevision[]
  assert.equal(nextStepOf({ ...proposal, state: 'proposed' }, order, blueprint, revisions).step, 'decide')
  assert.equal(nextStepOf(proposal, order, blueprint, revisions).step, 'approve')
  const use = nextStepOf(proposal, order, newer, revisions)
  assert.deepEqual(use.step === 'use' && [use.revision, use.move.criteria], [2, [c('a'), c('b')]])
  assert.equal(nextStepOf(proposal, { ...order, stage: 'accepted' }, newer, revisions).step, 'closed')
  assert.equal(nextStepOf(proposal, { ...order, pins: { blueprint: { id: 'b', revision: 2 }, requirements: [pin(2)], at: '' } }, newer, revisions).step, 'used')
})

test('the approve button names the revision that approving makes', () => {
  const blueprint = { id: 'b', revision: 2, revisionMark: 'm' } as unknown as Blueprint
  const revisions = [{ of: 'b', n: 2, requirements: [{ id: 'r', revision: 1 }] }] as unknown as SpecRevision[]
  const linked = (mark: string, revision = 1) => [{ id: 'r', revision, revisionMark: 'q', mark }]
  assert.equal(nextRevision(blueprint, linked('q'), 'm', revisions), 2)
  assert.equal(nextRevision(blueprint, linked('q'), 'edited', revisions), 3)
  assert.equal(nextRevision(blueprint, linked('q', 2), 'm', revisions), 3)
  assert.equal(nextRevision(blueprint, linked('edited'), 'm', revisions), 3)
})

test('what the agent says is plain text', () => {
  assert.equal(plainText('## Changes\n\n* `slug()` is **shorter**\n  * và nhanh hơn\n\n\n1. Done #2'), 'Changes\n- slug() is shorter\n  - và nhanh hơn\n1. Done #2')
})

test('a passed check with a warning, an unseen file and a change that was not shown are each said', () => {
  const attempt = { criteria: [], checks: [{ name: 'Lint', command: 'l' }], evidence: { repository: 'r', base: 'a', head: 'b', branch: 'x', patch: 'p', patchTruncated: false, redacted: false,
    files: [{ path: 'run\u202E.sh', change: 'modified' as const, added: null, removed: null }], checks: [{ name: 'Tests', command: 't', status: 'passed' as const, exitCode: 0, durationMs: 1, log: null, reason: 'The agent changed test.sh, which this check runs.' }] } }
  const gaps = gapsOf(attempt, [], false)
  assert.deepEqual(gaps.map(gap => gapWords(gap, [])), [
    'Tests passed, but this needs a look. The agent changed test.sh, which this check runs.', 'Lint wasn’t run. The computer lists this check but sent no result for it.',
    'A changed file has no text to show: run\\u202E.sh.', 'You can’t see all the changes here.',
  ])
  assert.equal(evidenceShort(gaps), 'Checks: 1 not run. A passed check needs a look. You can’t see run\\u202E.sh here. Not all changes are shown')
  assert.equal(evidenceShort([{ kind: 'unseen', files: ['app/public/logo.png'] }]), 'You can’t see logo.png here')
  assert.equal(evidenceShort([{ kind: 'unseen', files: ['a.png', 'b.png'] }]), 'You can’t see 2 files here')
  assert.equal(evidenceShort([{ kind: 'unseen', files: [], more: 1 }, { kind: 'unread_tests', files: ['a.test.js'] }]), 'You can’t see 1 file here. Legan couldn’t read a changed test')
  assert.deepEqual([
    gapWords({ kind: 'unseen', files: ['a.png'], more: 1200 }, []), gapWords({ kind: 'unseen', files: [], more: 3 }, []),
    gapWords({ kind: 'unread_tests', files: ['a.test.js'] }, []), gapWords({ kind: 'unread_tests', files: ['a', 'b', 'c', 'd', 'e', 'f'], more: 2 }, []),
  ], [
    '1,201 changed files have no text to show: a.png, and 1,200 more.', '3 changed files have no text to show.',
    'Legan couldn’t read a changed test, so look at it yourself: a.test.js.', 'Legan couldn’t read 8 changed tests, so look at them yourself: a, b, c, d, e, and 3 more.',
  ])
})

test('the bar says every reason why accepting is not the main button', () => {
  const issues: ReviewGap[] = [{ kind: 'evidence' }, { kind: 'checks' }, { kind: 'check', name: 'Lint', status: 'failed' }, { kind: 'check_doubt', name: 'Lint', reason: 'x' }]
  const other: ReviewGap[] = [{ kind: 'redacted' }, { kind: 'unseen', files: ['a.png'] }, { kind: 'unread_tests', files: ['a.test.js'] }, { kind: 'changes' }]
  for (const gap of issues) assert.deepEqual(barShort([gap]), { issues: evidenceShort([gap]), weak: '', other: '', old: '' })
  for (const gap of other) assert.deepEqual(barShort([gap]), { issues: '', weak: '', other: evidenceShort([gap]), old: '' })
  assert.ok([...issues, ...other].every(gap => evidenceShort([gap])))
  assert.deepEqual(barShort([{ kind: 'weak_tests' }]), { issues: '', weak: 'The new tests don’t show that it works', other: '', old: '' })
  assert.equal(barShort([{ kind: 'unread_tests', files: ['a.test.js'] }]).other, 'Legan couldn’t read a changed test')
})

test('a check that failed before the build too is not counted as this build’s failure', () => {
  const check = (name: string, before?: 'failed' | 'passed') => ({ name, command: name, status: 'failed' as const, exitCode: 1, durationMs: 1, log: null, ...(before && { before }) })
  const gap = (name: string): ReviewGap => ({ kind: 'check', name, status: 'failed' })
  const bar = (checks: ReturnType<typeof check>[]) => barShort(checks.map(one => gap(one.name)), checks)
  assert.deepEqual([bar([check('Stock', 'failed')]).issues, bar([check('Stock', 'failed')]).old], ['', '1 check failed before this build too'])
  assert.deepEqual([bar([check('Stock', 'failed'), check('Lint', 'passed')]).issues, bar([check('Stock', 'failed'), check('Lint', 'passed')]).old], ['Checks: 1 failed', '1 check failed before this build too'])
  assert.deepEqual([bar([check('A', 'failed'), check('B', 'failed')]).old, bar([check('Lint')]).issues], ['2 checks failed before this build too', 'Checks: 1 failed'])
})

test('changes that are whole are no gap when only the list of files was cut', () => {
  const evidence = { repository: 'r', base: 'a', head: 'b', branch: 'x', patch: 'p', patchTruncated: true, redacted: false, files: [{ path: 'a.js', change: 'modified' as const, added: 1, removed: 0 }], checks: [{ name: 'Tests', command: 't', status: 'passed' as const, exitCode: 0, durationMs: 1, log: null }] }
  const gaps = (more: object, shown = true) => gapsOf({ criteria: [], checks: [], evidence: { ...evidence, ...more } }, [], shown)
  const whole = { patchWhole: true as const, left: { files: 9 } }
  assert.deepEqual(gaps(whole), [])
  assert.deepEqual([gaps(whole, false), gaps({ left: { files: 9 } }), gaps({})], [[{ kind: 'changes' }], [{ kind: 'changes' }], [{ kind: 'changes' }]])
  assert.deepEqual(gaps({ ...whole, left: { files: 9, unseen: 2 }, unread: { files: ['a.test.js'], more: 1 } }), [{ kind: 'unseen', files: [], more: 2 }, { kind: 'unread_tests', files: ['a.test.js'], more: 1 }])
})

test('a review says which agent built the change, also one the page doesn’t know', () => {
  assert.deepEqual((['claude', 'codex', 'quill', 'constructor'] as AgentId[]).map(builtBy), ['Built by Claude Code', 'Built by Codex', 'Built by an agent', 'Built by an agent'])
})

test('a review lists an unknown check state before a pass and includes it in the summary', () => {
  const check = { name: 'Lint', command: 'l', exitCode: 0, durationMs: null, log: null }
  assert.deepEqual(ranked([{ ...check, status: 'passed' }, { ...check, status: 'newer_state' as never }]).map(resultOf), ['Unknown state', 'Passed'])
  const gap = { kind: 'check', name: 'Lint', status: 'newer_state' as never } as const
  assert.equal(gapWords(gap, []), 'Lint has an unknown state.')
  assert.equal(evidenceShort([gap]), 'Checks: 1 unknown state')
})
