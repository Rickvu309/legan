import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toMarkdown } from './page.mjs'
import { readTree, unplain } from './tree.mjs'

const resolves = ref => !ref.includes('missing')
const leaf = (claim, evidence = [{ ref: 'proof.md', source: 'Observed', verdict: 'passed' }]) => ({ claim, evidence })
const result = () => ({
  kind: 'assure',
  question: 'Can a person connect a computer and start work?',
  answer: {
    claim: 'Yes, a new account connected a computer and a request finished',
    group: { axis: 'reasons', covers: 'the computer, the request, the second view' },
    children: [
      leaf('The dialog said the computer is connected'),
      leaf('The request ended with the report written'),
      leaf('The server copy shows the run as done'),
    ],
  },
})
const rules = input => readTree(input, { resolves }).refusals.map(r => r.rule)

test('a grounded result passes and labels its branches A, B, C', () => {
  const { tree, refusals } = readTree(result(), { resolves })
  assert.deepEqual(refusals, [])
  assert.equal(tree.verdict, 'passed')
  assert.deepEqual(tree.children.map(c => c.label), ['A', 'B', 'C'])
})

test('the weakest evidence decides the answer: failed beats open beats passed', () => {
  const input = result()
  input.answer.children[1].evidence[0].verdict = 'open'
  assert.equal(readTree(input, { resolves }).tree.verdict, 'open')
  input.answer.children[2].evidence[0].verdict = 'failed'
  input.answer.claim = 'Partly, the request finished but the server copy disagrees'
  assert.equal(readTree(input, { resolves }).tree.verdict, 'failed')
})

test('a yes over failed evidence is refused as dishonest', () => {
  const input = result()
  input.answer.children[0].evidence[0].verdict = 'failed'
  assert.ok(rules(input).includes('honest'))
})

test('evidence that does not open is refused', () => {
  const input = result()
  input.answer.children[0].evidence[0].ref = 'missing.png'
  assert.ok(rules(input).includes('grounded'))
})

test('a branch holds two to four children', () => {
  const input = result()
  input.answer.children = [input.answer.children[0]]
  assert.ok(rules(input).includes('shape'))
})

test('a decide answer marks exactly one option chosen', () => {
  const input = result()
  input.kind = 'decide'
  input.answer.group.axis = 'options'
  input.answer.children.forEach(c => (c.evidence[0].source = 'Proposal', delete c.evidence[0].verdict))
  assert.ok(rules(input).includes('vertical'))
  input.answer.children[0].chosen = true
  assert.deepEqual(rules(input), [])
})

test('a result cannot rest on a proposal', () => {
  const input = result()
  input.answer.children[0].evidence = [{ ref: 'proof.md', source: 'Proposal', verdict: 'open' }]
  assert.ok(rules(input).includes('source'))
})

test('code and paths in a claim are refused as not plain', () => {
  assert.match(unplain('The ci/verify.mjs command starts it', 16), /a path/)
  assert.match(unplain('It calls stackUp twice', 16), /a code name/)
  assert.equal(unplain('A person signs in with the code from the email', 16), null)
})

test('the question ends in a question mark', () => {
  const input = result()
  input.question = 'Connecting a computer'
  assert.ok(rules(input).includes('one-question'))
})

test('the Markdown names the kind, the question and each branch with its evidence', () => {
  const md = toMarkdown(readTree(result(), { resolves }).tree)
  assert.match(md, /^\*\*Result\.\*\* Yes, a new account/)
  assert.match(md, /\*Can a person connect a computer and start work\?\*/)
  assert.match(md, /- \*\*A\.\*\* The dialog said the computer is connected \(Passed\)/)
  assert.match(md, /`proof\.md` \(passed\)/)
})
