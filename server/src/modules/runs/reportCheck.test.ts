import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reportCheckRules } from './reportCheck.ts'

const SHARED = [
  'Check a report before you finish, when you wrote it new or rewrote it as a whole and it draws on files in this folder. Skip the check for an answer, a small change, slides, or a report with no files behind it.',
  '- First make report.md complete, so that it could go out as it is. From then on report.md must stay a complete report.',
  '- Read the source files and report.md again and compare them. Look for these: a figure, in the text, a table or a chart, or a date, name or quote that differs from the files. A conclusion the numbers do not support: recompute each one you derived, and ask what a condition, a balance or a right in the files does to it. Two places that contradict each other. A comparison that leaves out a case the report itself lists. A claim from outside the files with no link to its source. Your own suggestion written as if the files had decided it. A goal, benchmark or reason in the files that would change the reader’s decision and is missing.',
  '- Correct each mistake in report.md with small edits. An edit may correct, soften or remove a claim, or add something the files say. It never adds a fact the files do not give, not even one you are sure of, such as a date, a figure, a name or a law. Leave the rest as it is and keep to the length asked for. Take two minutes at most.',
]

test('an ordinary report says what the files do not give in the reply', () => {
  assert.deepEqual(reportCheckRules('reply').split('\n'), [
    ...SHARED,
    '- If something seems missing that the files do not give, say so in your reply to the person, not in the report.',
    '- Then give your normal reply about the report. Mention the check only if it changed or missed something the person should know.',
  ])
})

test('a report with a list of points to check says it in the list', () => {
  assert.deepEqual(reportCheckRules('list').split('\n'), [
    ...SHARED,
    '- If something is missing that the files do not give, it is a point in the list of points to check, not a line in the report or in your reply.',
    '- Then give your normal reply about the report.',
  ])
})

test('the rules name no file but report.md and ask for no draft', () => {
  for (const open of ['reply', 'list'] as const) {
    assert.deepEqual([...new Set(reportCheckRules(open).match(/[\w.-]+\.md/g))], ['report.md'])
    assert.doesNotMatch(reportCheckRules(open), /\.legan|cut short|draft/i)
  }
})
