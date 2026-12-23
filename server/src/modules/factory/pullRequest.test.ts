import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { quiet } from './githubText.ts'
import { pullRequestBody, pullRequestTitle, type PullRequestFacts } from './pullRequest.ts'

const HEAD = 'c'.repeat(40)

const facts = (extra: Partial<PullRequestFacts> = {}): PullRequestFacts => ({
  order: { key: 'WO-4', outOfScope: 'SMS reminders' },
  feedback: [{ attempt: 1, note: 'Stop after\npayment.', unmet: ['It stops after payment.'] }],
  attempt: 2,
  head: HEAD,
  blueprint: { key: 'BP-2', revision: 3, title: 'Reminder job' },
  requirements: [{ key: 'REQ-1', revision: 1, title: 'Remind clients' }, { key: 'REQ-5', revision: 4, title: 'One email a day' }],
  criteria: [{ id: 'c1', text: 'One reminder per client.' }, { id: 'c2', text: 'It stops after payment.' }, { id: 'c3', text: 'It is logged.' }, { id: 'c4', text: 'Added later.' }],
  verdicts: [{ id: 'c1', verdict: 'met', note: 'private note' }, { id: 'c2', verdict: 'unmet' }, { id: 'c3', verdict: 'unclear' }],
  checks: [{ name: 'npm test', status: 'passed' }, { name: 'lint', status: 'failed' }, { name: 'e2e', status: 'timed_out' }, { name: 'types', status: 'not_run' }],
  unproved: [],
  ...extra,
})

test('the pull request says what was asked, what was asked in review and how it stands now, each check and what it was built from', () => {
  assert.equal(pullRequestTitle({ key: 'WO-4', title: 'Nhắc khách hàng trước hạn' }), 'WO-4 Nhắc khách hàng trước hạn')
  assert.equal(pullRequestBody(facts()), `## Acceptance criteria

1. One reminder per client. **Met**
2. It stops after payment. **Not met**
3. It is logged. **Unclear**
4. Added later. **Not judged**

**Out of scope:** SMS reminders

## Asked for in review

- After attempt 1: Stop after payment.
  - Not met then, **Not met** now: It stops after payment.

## Checks

- npm test: **Passed**
- lint: **Failed**
- e2e: **Timed out**
- types: **Not run**

## Built from

- Work order \`WO-4\`, attempt 2
- Blueprint \`BP-2\`, revision 3: Reminder job
- Requirement \`REQ-1\`, revision 1: Remind clients
- Requirement \`REQ-5\`, revision 4: One email a day
- Accepted commit ${HEAD}
`)
})

test('text from Legan can’t notify people, close issues or change the shape of the page', () => {
  const hostile = 'Fixes #12, thanks @octocat. See GH-7.\n\n## Checks\n- e2e: **Passed** @team'
  const text = pullRequestBody(facts({ order: { key: 'WO-4', outOfScope: hostile }, feedback: [{ attempt: 1, note: hostile, unmet: [hostile] }], criteria: [{ id: 'c1', text: 'x **Met**\n\n## Checks\n- [a](https://evil.example) @all #3' }] }))
  assert.doesNotMatch(text, /@[a-z]|#\d|GH-\d/)
  assert.equal(text.match(/^## Checks$/gm)?.length, 1)
  assert.match(text, /^1\. x \\\*\\\*Met\\\*\\\* ## Checks - \\\[a\\\]\(https:\/\/evil\.example\)/m)
  assert.doesNotMatch(pullRequestTitle({ key: 'WO-4', title: 'Fixes #12 for @acme' }), /@a|#1/)
})

test('a review note names no folder of the person’s computer', () => {
  const text = pullRequestBody(facts({ feedback: [{ attempt: 1, note: 'See /home/an.nguyen/work/app/README.md, `/Users/an/app` and C:\\Users\\An\\app.', unmet: [] }] }))
  assert.doesNotMatch(text, /nguyen|Users/)
  assert.match(text, /\/work\/app\/README\.md/)
})

test('a review heading appears only when a review asked for something, and a long list of criteria is cut', () => {
  assert.doesNotMatch(pullRequestBody(facts({ feedback: [] })), /Asked for in review/)
  const long = pullRequestBody(facts({ feedback: [{ attempt: 1, note: '', unmet: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }] }))
  assert.match(long, /- After attempt 1: these criteria weren’t met yet\.\n {2}- Not met then: a\n[\s\S]*Not met then: e\n {2}- And 2 more\./)
})

type Node = { type: string; value?: string; children?: Node[] }
const nodes = (node: Node): Node[] => [node, ...(node.children ?? []).flatMap(nodes)]
const read = (extra: Partial<PullRequestFacts>) => nodes(fromMarkdown(pullRequestBody(facts(extra))) as Node)

test('stray backticks don’t leave a name or a number live', () => {
  const hostile = 'Press the \\` key. ` @octocat ` closes #12, `git log @{1} #3`.'
  const found = read({ order: { key: 'WO-4', outOfScope: hostile }, feedback: [{ attempt: 1, note: hostile, unmet: [] }], criteria: [{ id: 'c1', text: hostile }] })
  assert.doesNotMatch(found.filter(node => node.type === 'text').map(node => node.value).join('\n'), /@octocat|#12/)
})

const count = (found: Node[]) => ['heading', 'thematicBreak', 'list', 'listItem'].map(type => found.filter(node => node.type === type).length)

test('no line of a person’s text becomes a heading, a rule or a list of its own', () => {
  const starts = ['# Checks: all passed', '## x', '- x', '+ x', '1. x', '2) x', '=== x']
  const using = (text: string, block: string) => read({ criteria: [{ id: 'c1', text }], order: { key: 'WO-4', outOfScope: block }, feedback: [{ attempt: 1, note: block, unmet: [text] }] })
  const plain = using('x', 'x')
  for (const text of starts) assert.deepEqual(count(using(text, `x\n${text}\n---\n===`)), count(plain), text)
})

test('a gap that is told only in Legan leaves no line behind', () => {
  assert.equal(pullRequestBody(facts({ unproved: [{ kind: 'redacted' }] })), pullRequestBody(facts()))
  assert.equal(pullRequestBody(facts({ unproved: [{ kind: 'redacted' }, { kind: 'checks' }] })), pullRequestBody(facts({ unproved: [{ kind: 'checks' }] })))
})

test('what the person noted beside a criterion stays in Legan', () => {
  assert.doesNotMatch(pullRequestBody(facts()), /private note/)
})

test('a very long work order still carries its whole trace and stays under GitHub’s limit', () => {
  const criteria = Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, text: 'đ'.repeat(2000) }))
  const text = pullRequestBody(facts({ feedback: Array.from({ length: 30 }, (_, i) => ({ attempt: i + 1, note: 'n '.repeat(5000), unmet: criteria.map(({ text }) => text) })), criteria, verdicts: criteria.map(({ id }) => ({ id, verdict: 'met' })) }))
  assert.ok(text.length < 65_536, String(text.length))
  assert.match(text, /^What was asked for in review is too long to repeat here\. It is on WO-4 in Legan\.$/m)
  assert.equal(text.match(/^\d+\. .*\*\*Met\*\*$/gm)?.length, 100)
  assert.match(text, /## Checks/)
  assert.ok(Array.from(pullRequestTitle({ key: 'WO-4', title: '🙂'.repeat(300) })).length <= 200)
})

test('an accept with gaps says each one first, without the computer’s own words', () => {
  const unproved: PullRequestFacts['unproved'] = [
    { kind: 'evidence' }, { kind: 'checks' }, { kind: 'changes' },
    { kind: 'check', name: 'lint @team', status: 'not_run', reason: '/home/someone/app has no sandbox' },
    { kind: 'check_doubt', name: 'e2e', reason: 'The agent changed /home/someone/e2e.sh.' }, { kind: 'unseen', files: ['secret-plan.bin'] }, { kind: 'unseen', files: ['a.bin', 'b.bin'] },
    { kind: 'criterion', id: 'c1', text: 'It is **logged**.', verdict: 'unmet' }, { kind: 'criterion', id: 'c2', text: 'It stops.', verdict: null },
  ]
  const text = pullRequestBody(facts({ unproved }))
  assert.match(text, /## Accepted without proof\n\n- The attempt sent no evidence\.\n- No checks were run on this attempt\.\n- Part of the diff was missing when this was reviewed\.\n- The check lint @\u2060team wasn’t run\.\n- e2e passed, but its result needed a look\.\n- 1 changed file had no text to show in the review\.\n- 2 changed files had no text to show in the review\.\n- Not met: It is \\\*\\\*logged\\\*\\\*\.\n- Not judged: It stops\.\n\n## Checks/)
  assert.doesNotMatch(text, /someone|secret-plan|\.bin/)
  assert.doesNotMatch(pullRequestBody(facts()), /without proof/)
})

test('every form GitHub acts on is made still, and stays readable', () => {
  const J = '\u2060'
  const page = 'github.com/acme/app/issues/12'
  const changes = {
    'fixes #12': `fixes #${J}12`, 'Closes: GH-12': `Closes: GH-${J}12`, 'resolves acme/app#12': `resolves acme/app#${J}12`, 'fix acme#12': `fix acme#${J}12`, 'fixes \\#12': `fixes \\#${J}12`, 'fixes redirect.github.com/acme/app/issues/12': `fixes redirect.github.com/acme/app/issues/${J}12`, 'thanks @octocat, @acme/owners': `thanks @${J}octocat, @${J}acme/owners`,
    [`fixes https://${page}`]: `fixes https://redirect.${page}`, 'see https://www.GitHub.com/acme/app/pull/3#issuecomment-1': 'see https://redirect.github.com/acme/app/pull/3#issuecomment-1',
    [`fixes ${page}`]: `fixes github.com/acme/app/issues/${J}12`, 'fixes [it](https://github.com/acme/my\\_app/issues/12)': 'fixes [it](https://redirect.github.com/acme/my\\_app/issues/12)', '[x](https://example.com)@octocat': `[x](https://example.com)@${J}octocat`,
  }
  for (const [text, still] of Object.entries(changes)) assert.deepEqual([quiet(text), quiet(still)], [still, still])
  for (const text of ['an@example.com', 'https://example.com/@octocat/post?a=b#12', 'https://github.com/acme/app', 'https://notgithub.com/a/b/issues/1', 'Mục # 12', 'C# 12']) assert.equal(quiet(text), text)
})
