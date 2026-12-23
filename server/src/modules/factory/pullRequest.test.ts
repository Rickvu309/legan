import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from '../../../../shared/index.ts'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { quiet, quietMarkdown } from './githubText.ts'
import { publicBlocks, pullRequestBody, pullRequestTitle, type PullRequestFacts } from './pullRequest.ts'

const HEAD = 'c'.repeat(40)
const paragraph = (text: string): Block => ({ id: 'b1', type: 'p', text })

const facts = (extra: Partial<PullRequestFacts> = {}): PullRequestFacts => ({
  order: { key: 'WO-4', asked: 'Gửi một email nhắc trước ba ngày.\n', outOfScope: 'SMS reminders' },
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

test('the pull request says what was asked, what it was built from, each verdict and each check as recorded', () => {
  assert.equal(pullRequestTitle({ key: 'WO-4', title: 'Nhắc khách hàng trước hạn' }), 'WO-4 Nhắc khách hàng trước hạn')
  assert.equal(pullRequestBody(facts()), `Gửi một email nhắc trước ba ngày.

**Out of scope:** SMS reminders

## Built from

- Work order \`WO-4\`, attempt 2
- Blueprint \`BP-2\`, revision 3: Reminder job
- Requirement \`REQ-1\`, revision 1: Remind clients
- Requirement \`REQ-5\`, revision 4: One email a day
- Accepted commit ${HEAD}

## Acceptance criteria

1. One reminder per client. **Met**
2. It stops after payment. **Not met**
3. It is logged. **Unclear**
4. Added later. **Not judged**

## Checks

- npm test: **Passed**
- lint: **Failed**
- e2e: **Timed out**
- types: **Not run**
`)
})

test('text from Legan can’t notify people, close issues or change the shape of the page', () => {
  const order = { key: 'WO-4', asked: 'Fixes #12, thanks @octocat. See GH-7.\n\n```\n@decorator() // #1\n```\n\nRun `#2 @x` too, @acme.', outOfScope: '## Checks\n- e2e: **Passed** @team' }
  const text = pullRequestBody(facts({ order, criteria: [{ id: 'c1', text: 'x **Met**\n\n## Checks\n- [a](https://evil.example) @all #3' }] }))
  assert.doesNotMatch(text.replace('@decorator() // #1', '').replace('`#2 @x`', ''), /@[a-z]|#\d|GH-\d/)
  assert.match(text, /@decorator\(\) \/\/ #1/)
  assert.equal(text.match(/^## Checks$/gm)?.length, 1)
  assert.match(text, /^1\. x \\\*\\\*Met\\\*\\\* ## Checks - \\\[a\\\]\(https:\/\/evil\.example\)/m)
  assert.doesNotMatch(pullRequestTitle({ key: 'WO-4', title: 'Fixes #12 for @acme' }), /@a|#1/)
})

type Node = { type: string; value?: string; children?: Node[] }
const nodes = (node: Node): Node[] => [node, ...(node.children ?? []).flatMap(nodes)]
const read = (extra: Partial<PullRequestFacts>) => nodes(fromMarkdown(pullRequestBody(facts(extra))) as Node)

test('stray backticks don’t leave a name or a number live, and real code stays as written', () => {
  const order = { key: 'WO-4', asked: 'Press the \\` key.\n\nThanks @octocat, closes #12.\n\nPress \\` again, then run `git log @{1} #3`.', outOfScope: '` @octocat ` #12' }
  const found = read({ order, criteria: [{ id: 'c1', text: '` @octocat ` #12' }] })
  assert.doesNotMatch(found.filter(node => node.type === 'text').map(node => node.value).join('\n'), /@octocat|#12/)
  assert.ok(found.some(node => node.type === 'inlineCode' && node.value === 'git log @{1} #3'))
})

const count = (found: Node[]) => ['heading', 'thematicBreak', 'list', 'listItem'].map(type => found.filter(node => node.type === type).length)

test('no line of a person’s text becomes a heading, a rule or a list of its own', () => {
  const starts = ['# Checks: all passed', '## x', '- x', '+ x', '1. x', '2) x', '=== x']
  const plain = read({ criteria: [{ id: 'c1', text: 'x' }], order: { key: 'WO-4', asked: 'x', outOfScope: 'x' } })
  for (const text of starts) {
    assert.deepEqual(count(read({ criteria: [{ id: 'c1', text }], order: { key: 'WO-4', asked: 'x', outOfScope: `x\n${text}\n---\n===` } })), count(plain), text)
  }
})

test('a gap that is told only in Legan leaves no line behind', () => {
  assert.equal(pullRequestBody(facts({ unproved: [{ kind: 'redacted' }] })), pullRequestBody(facts()))
  assert.equal(pullRequestBody(facts({ unproved: [{ kind: 'redacted' }, { kind: 'checks' }] })), pullRequestBody(facts({ unproved: [{ kind: 'checks' }] })))
})

test('links to other Legan pages and review notes stay out', () => {
  const body: Block[] = [paragraph('Do it.'), { id: 'i', type: 'issue', ref: 'MKT-9' }, { id: 'd', type: 'doc', ref: 'doc_secret' }]
  assert.deepEqual(publicBlocks(body), [paragraph('Do it.')])
  assert.doesNotMatch(pullRequestBody(facts()), /private note/)
})

test('a very long work order still carries its whole trace and stays under GitHub’s limit', () => {
  const criteria = Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, text: 'đ'.repeat(2000) }))
  const text = pullRequestBody(facts({ order: { key: 'WO-4', asked: 'w '.repeat(60_000), outOfScope: '' }, criteria, verdicts: criteria.map(({ id }) => ({ id, verdict: 'met' })) }))
  assert.ok(text.length < 65_536, String(text.length))
  assert.match(text, /^WO-4 is too long to repeat here\. Its full text is in Legan\./)
  assert.equal(text.match(/\*\*Met\*\*/g)?.length, 100)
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
  assert.match(text, /## Accepted without proof\n\n- The attempt sent no evidence\.\n- No checks were run on this attempt\.\n- Part of the diff was missing when this was reviewed\.\n- The check lint @\u2060team wasn’t run\.\n- e2e passed, but its result needed a look\.\n- 1 changed file had no text to show in the review\.\n- 2 changed files had no text to show in the review\.\n- Not met: It is \\\*\\\*logged\\\*\\\*\.\n- Not judged: It stops\.\n\n## Built from/)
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

test('code keeps its own text, except words that would close an issue once a body becomes a commit message', () => {
  assert.equal(quietMarkdown('Run `npm i @types/node #1`.\n\n```\n@decorator() // #1\n```'), 'Run `npm i @types/node #1`.\n\n```\n@decorator() // #1\n```')
  assert.equal(quietMarkdown('Say `fixes #12`, @octocat.'), 'Say `fixes #\u206012`, @\u2060octocat.')
})
