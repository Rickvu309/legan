import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { publication, requireSafeText } from './deliveries.ts'
import { publicTitle, quiet } from './githubText.ts'
import { pullRequestBody, pullRequestTitle, type PullRequestFacts } from './pullRequest.ts'

const HEAD = 'c'.repeat(40)

const facts = (extra: Partial<PullRequestFacts> = {}): PullRequestFacts => ({
  order: { key: 'WO-4', outOfScope: 'SMS reminders' },
  attempt: 2,
  head: HEAD,
  files: [{ path: 'src/nhắc việc.ts', change: 'added', added: 12, removed: 0 }, { path: 'src/mail.ts', from: 'src/old.ts', change: 'renamed', added: 0, removed: 0 }],
  feedback: [{ attempt: 1, note: 'Send it once.\nAdd a test.', unmet: ['It stops after payment.\nReviewer: Paid clients got it.'] }],
  blueprint: { key: 'BP-2', revision: 3, title: 'Reminder job' },
  requirements: [{ key: 'REQ-1', revision: 1, title: 'Remind clients' }, { key: 'REQ-5', revision: 4, title: 'One email a day' }],
  criteria: [{ id: 'c1', text: 'One reminder per client.' }, { id: 'c2', text: 'It stops after payment.' }, { id: 'c3', text: 'It is logged.' }, { id: 'c4', text: 'Added later.' }],
  verdicts: [{ id: 'c1', verdict: 'met', note: 'private note' }, { id: 'c2', verdict: 'unmet' }, { id: 'c3', verdict: 'unclear' }],
  checks: [{ name: 'npm test', status: 'passed' }, { name: 'lint', status: 'failed' }, { name: 'e2e', status: 'timed_out' }, { name: 'types', status: 'not_run' }],
  unproved: [],
  ...extra,
})

test('the pull request says which files changed, what was asked in review and how it stands now, what it was built from, each verdict and each check as recorded', () => {
  assert.equal(pullRequestTitle({ key: 'WO-4', title: 'Nhắc khách hàng trước hạn' }), 'WO-4 Nhắc khách hàng trước hạn')
  assert.equal(pullRequestBody(facts()), `## Acceptance criteria

1. One reminder per client. **Met**
2. It stops after payment. **Not met**
3. It is logged. **Unclear**
4. Added later. **Not judged**

## Asked for in review

After attempt 1:

Send it once.
Add a test.

- It stops after payment.
  Reviewer: Paid clients got it.
  Now: **Not met**

## Out of scope

SMS reminders

## Files changed

- src/nhắc việc.ts (added)
- src/old.ts → src/mail.ts (renamed)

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
  const words = 'Fixes #12, thanks @octocat. See GH-7.\n\n```\n@decorator() // #1\n```\n\n## Checks\n- e2e: **Passed** @team'
  const text = pullRequestBody(facts({
    order: { key: 'WO-4', outOfScope: words }, feedback: [{ attempt: 1, note: words, unmet: [`Logged\nReviewer: ${words}`] }],
    criteria: [{ id: 'c1', text: 'x **Met**\n\n## Checks\n- [a](https://evil.example) @all #3' }],
  }))
  assert.doesNotMatch(text, /@[a-z]|#\d|GH-\d/)
  assert.equal(text.match(/^## Checks$/gm)?.length, 1)
  assert.match(text, /^1\. x \\\*\\\*Met\\\*\\\* ## Checks - \\\[a\\\]\(https:\/\/evil\.example\)/m)
  assert.doesNotMatch(pullRequestTitle({ key: 'WO-4', title: 'Fixes #12 for @acme' }), /@a|#1/)
})

const SKIPS = ['[skip ci]', '[ci skip]', '[no ci]', '[skip actions]', '[actions skip]']

test('no mark in a title makes GitHub skip its checks, and the title reads the same', () => {
  for (const mark of SKIPS.flatMap(one => [one, one.toUpperCase(), one.replace(' ', '\n'), one.replace(' ', ' /home/mai/')])) {
    const title = pullRequestTitle({ key: 'WO-4', title: `Send ${mark} reminders` })
    for (const skip of SKIPS) assert.ok(!title.toLowerCase().includes(skip), title)
    assert.equal(title.replaceAll('\u2060', '').toLowerCase(), `wo-4 send ${mark.replaceAll('\n', ' ').replaceAll('/home/mai/', '').toLowerCase()} reminders`)
  }
  for (const title of ['Skip CI for drafts', '[ci] Skip drafts', '[skip city]']) assert.equal(pullRequestTitle({ key: 'WO-4', title }), `WO-4 ${title}`)
})

type Node = { type: string; value?: string; children?: Node[] }
const nodes = (node: Node): Node[] => [node, ...(node.children ?? []).flatMap(nodes)]
const read = (extra: Partial<PullRequestFacts>) => nodes(fromMarkdown(pullRequestBody(facts(extra))) as Node)

test('backticks don’t leave a name or a number live', () => {
  const words = 'Press the \\` key. ` @octocat ` #12'
  const found = read({ order: { key: 'WO-4', outOfScope: words }, feedback: [{ attempt: 1, note: words, unmet: [words] }], criteria: [{ id: 'c1', text: words }] })
  assert.doesNotMatch(found.filter(node => node.value).map(node => node.value).join('\n'), /@octocat|#12/)
})

const HOMES = ['/home/mai.tran/', '/Users/mai/', 'C:\\Users\\Mai Tran\\', 'c:/Users/mai/', '~/', '~mai/']

test('no home folder of a person goes out, whichever text names it', () => {
  for (const home of HOMES) {
    const words = `See ${home}app.ts now`
    const text = pullRequestBody(facts({
      order: { key: 'WO-4', outOfScope: words }, feedback: [{ attempt: 1, note: words, unmet: [`Logged\nReviewer: ${words}`, words] }], files: [{ path: `${home}app.ts`, change: 'added', added: 1, removed: 0 }],
      blueprint: { key: 'BP-2', revision: 3, title: words }, criteria: [{ id: 'c1', text: words }], checks: [{ name: words, status: 'passed' }], unproved: [{ kind: 'criterion', id: 'c1', text: words, verdict: null }],
    }))
    assert.doesNotMatch(`${text}${pullRequestTitle({ key: 'WO-4', title: words })}`, /home\/|Users|~|tran/i, home)
    assert.equal(text.match(/See app\.ts now/g)?.length, 8, home)
  }
  assert.doesNotMatch(pullRequestBody(facts({ feedback: [{ attempt: 1, note: 'It is in /home/mai, or C:\\Users\\mai.', unmet: [] }] })), /mai\b(?!l)/)
  assert.match(pullRequestBody(facts({ feedback: [{ attempt: 1, note: 'Wait ~5 seconds for /users/42/posts.', unmet: [] }] })), /Wait \\~5 seconds for \/users\/42\/posts\./)
})

test('a request that was not clear, and one whose criterion is gone, are told as they were', () => {
  const text = pullRequestBody(facts({ feedback: [{ attempt: 1, note: '', unmet: ['Not clear if this is met: One reminder per client.\nReviewer: I saw two.', 'An old rule.'] }] }))
  assert.match(text, /After attempt 1:\n\n- One reminder per client\.\n  Reviewer: I saw two\.\n  Now: \*\*Met\*\*\n- An old rule\.\n\n## Out of scope/)
})

test('a long list of files is cut', () => {
  const files = Array.from({ length: 60 }, (_, i) => ({ path: `f${i}.ts`, change: 'modified' as const, added: 1, removed: 1 }))
  assert.match(pullRequestBody(facts({ files })), /- f49\.ts \(changed\)\n- And 10 more\.\n/)
})

const count = (found: Node[]) => ['heading', 'thematicBreak', 'list', 'listItem'].map(type => found.filter(node => node.type === type).length)

test('no line of a person’s text becomes a heading, a rule or a list of its own', () => {
  const starts = ['# Checks: all passed', '## x', '- x', '+ x', '1. x', '2) x', '=== x']
  const plain = read({ criteria: [{ id: 'c1', text: 'x' }], order: { key: 'WO-4', outOfScope: 'x' }, feedback: [{ attempt: 1, note: 'x', unmet: ['x'] }] })
  for (const text of starts) {
    const lines = `x\n${text}\n---\n===`
    assert.deepEqual(count(read({ criteria: [{ id: 'c1', text }], order: { key: 'WO-4', outOfScope: lines }, feedback: [{ attempt: 1, note: lines, unmet: [lines] }] })), count(plain), text)
  }
})

test('a gap that is told only in Legan leaves no line behind', () => {
  assert.equal(pullRequestBody(facts({ unproved: [{ kind: 'redacted' }] })), pullRequestBody(facts()))
  assert.equal(pullRequestBody(facts({ unproved: [{ kind: 'redacted' }, { kind: 'checks' }] })), pullRequestBody(facts({ unproved: [{ kind: 'checks' }] })))
})

test('the notes of the review that accepted it stay out', () => {
  assert.doesNotMatch(pullRequestBody(facts()), /private note/)
})

test('a very long work order still carries its whole trace and stays under GitHub’s limit', () => {
  const criteria = Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, text: 'đ'.repeat(2000) }))
  const text = pullRequestBody(facts({ order: { key: 'WO-4', outOfScope: '' }, feedback: Array.from({ length: 30 }, (_, i) => ({ attempt: i + 1, note: 'n '.repeat(20_000), unmet: [] })), criteria, verdicts: criteria.map(({ id }) => ({ id, verdict: 'met' })) }))
  assert.ok(text.length < 65_536, String(text.length))
  assert.match(text, /There are more requests than fit here\. All of them are in Legan\.\n\nAfter attempt \d+:/)
  assert.match(text, /After attempt 30:/)
  assert.equal(text.match(/\*\*Met\*\*/g)?.length, 100)
  assert.match(text, /## Checks/)
  assert.ok(Array.from(pullRequestTitle({ key: 'WO-4', title: '🙂'.repeat(300) })).length <= 200)
})

test('an accept with gaps says each one first, without the computer’s own words', () => {
  const unproved: PullRequestFacts['unproved'] = [
    { kind: 'evidence' }, { kind: 'checks' }, { kind: 'changes' },
    { kind: 'check', name: 'lint @team', status: 'not_run', reason: '/home/someone/app has no sandbox' },
    { kind: 'check_doubt', name: 'e2e', reason: 'The agent changed /home/someone/e2e.sh.' }, { kind: 'weak_tests' }, { kind: 'unseen', files: ['secret-plan.bin'] }, { kind: 'unseen', files: ['a.bin', 'b.bin'] }, { kind: 'unseen', files: ['a.bin'], more: 6 }, { kind: 'unread_tests', files: ['secret-plan.test.js'] }, { kind: 'unread_tests', files: ['a.test.js'], more: 3 },
    { kind: 'criterion', id: 'c1', text: 'It is **logged**.', verdict: 'unmet' }, { kind: 'criterion', id: 'c2', text: 'It stops.', verdict: null },
  ]
  const text = pullRequestBody(facts({ unproved }))
  assert.match(text, /## Accepted without proof\n\n- The attempt sent no evidence\.\n- No check ran in this build\.\n- Part of the diff was missing when this was reviewed\.\n- The check lint @\u2060team wasn’t run\.\n- e2e passed, but its result needed a look\.\n- The checks also passed without this change, so the new tests don’t show that it works\.\n- 1 changed file had no text to show in the review\.\n- 2 changed files had no text to show in the review\.\n- 7 changed files had no text to show in the review\.\n- Legan couldn’t read 1 changed test to see if any test was switched off\.\n- Legan couldn’t read 4 changed tests to see if any test was switched off\.\n- Not met: It is \\\*\\\*logged\\\*\\\*\.\n- Not judged: It stops\.\n\n## Acceptance criteria/)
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

test('only the requests that fit are written out, newest first, and an unmet criterion is known with what the reviewer said of it', () => {
  let written = 0
  const criteria = [{ id: 'c1', text: 'It is sent' }, { id: 'c2', text: 'It is sent once' }]
  const request = (attempt: number) => Object.defineProperty({ attempt, note: '', unmet: ['It is sent once\nReviewer: Twice for Mai.'] }, 'note', { get: () => (written++, `Request ${attempt} ${'word '.repeat(700)}`) })
  const bodyOf = (requests: number) => {
    written = 0
    return pullRequestBody(facts({ criteria, verdicts: [], feedback: Array.from({ length: requests }, (_, i) => request(i + 1)) }))
  }
  const long = bodyOf(100)
  const some = written
  assert.ok(some < 30)
  bodyOf(200)
  assert.equal(written, some)
  assert.ok(long.includes('After attempt 100:') && !long.includes('After attempt 1:\n') && long.includes('There are more requests than fit here.'))
  assert.match(bodyOf(1), /- It is sent once\n  Reviewer: Twice for Mai\.\n  Now: \*\*Not judged\*\*/)
})

test('files that were left out of the list are counted with the ones that don’t fit here', () => {
  const files = Array.from({ length: 60 }, (_, i) => ({ path: `src/${i}.ts`, change: 'added' as const, added: 1, removed: 0 }))
  assert.match(pullRequestBody(facts({ files, moreFiles: 4000 })), /\n- And 4010 more\./)
  assert.match(pullRequestBody(facts({ files: files.slice(0, 2), moreFiles: 7 })), /1\.ts \(added\)\n- And 7 more\./)
  assert.doesNotMatch(pullRequestBody(facts({ files: files.slice(0, 50) })), /And .* more/)
})

test('a pull request counts as many changed files of a long result as the page does', () => {
  for (const [listed, left, total] of [[2, 0, 2], [50, 7, 57], [600, 4400, 5000], [3, 4997, 5000]] as const) {
    const files = Array.from({ length: listed }, (_, i) => ({ path: `src/${i}.ts`, change: 'modified' as const, added: 1, removed: 0 }))
    const lines = pullRequestBody(facts({ files, moreFiles: left })).split('## Files changed\n\n')[1]!.split('\n\n')[0]!.split('\n')
    const more = Number(/^- And (\d+) more\.$/.exec(lines.at(-1)!)?.[1] ?? 0)
    assert.equal(lines.length - (more ? 1 : 0) + more, total)
  }
})

const example = ['gh', 'p_', 'FAKE'.repeat(5)].join('')
const longLine = 'x'.repeat(290) + ' ' + example
const longText = 'x'.repeat(3990) + ' ' + example

function checkPublication(title: string, data: PullRequestFacts) {
  requireSafeText(publication(title, data), { criteria: data.verdicts, unproved: data.unproved }, false)
}

test('the full work title is checked for both the commit and pull request', () => {
  const title = 'x'.repeat(175) + ' ' + example
  assert.equal(publicTitle(title), title)
  assert.ok(pullRequestTitle({ key: 'WO-4', title }).endsWith('…'))
  assert.throws(() => checkPublication(title, facts()), /looks like a key/)
})

const sources: Record<string, Partial<PullRequestFacts>> = {
  'out of scope': { order: { key: 'WO-4', outOfScope: longText } },
  'file name': { files: [{ path: longLine, change: 'added', added: 1, removed: 0 }] },
  'previous file name': { files: [{ path: 'new', from: longLine, change: 'renamed', added: 0, removed: 0 }] },
  'criterion': { criteria: [{ id: 'c1', text: longLine }] },
  'check name': { checks: [{ name: longLine, status: 'passed' }] },
  'blueprint title': { blueprint: { key: 'BP-1', revision: 1, title: longLine } },
  'requirement title': { requirements: [{ key: 'REQ-1', revision: 1, title: longLine }] },
  'feedback note': { feedback: [{ attempt: 1, note: longText, unmet: [] }] },
  'earlier criterion': { feedback: [{ attempt: 1, note: '', unmet: [longLine] }] },
  'reviewer reason': { feedback: [{ attempt: 1, note: '', unmet: [`It stops after payment.\nReviewer: ${longLine}`] }] },
  'failed check name': { unproved: [{ kind: 'check', name: longLine, status: 'failed' }] },
  'uncertain check name': { unproved: [{ kind: 'check_doubt', name: longLine, reason: 'Review' }] },
  'unproved criterion': { unproved: [{ kind: 'criterion', id: 'c1', text: longLine, verdict: null }] },
}

for (const [field, data] of Object.entries(sources)) test(`publication checks the full ${field}`, () => {
  assert.throws(() => checkPublication('Reminder', facts(data)), /looks like a key/)
})

test('a linked issue adds one closing line and keeps private notes and other references quiet', () => {
  const source = { repository: 'github.com/acme/app', number: 42, closes: true }
  const body = pullRequestBody(facts({ source, repository: 'github.com/Acme/App', order: { key: 'WO-4', outOfScope: 'Fixes #100' } }))
  assert.match(body, /^Closes #42\n\n/)
  assert.doesNotMatch(body, /#100|private note/)
  assert.doesNotMatch(pullRequestBody(facts()), /^Closes /)
  assert.doesNotMatch(pullRequestBody(facts({ source, repository: 'github.com/acme/apps' })), /^Closes /)
  assert.match(pullRequestBody(facts({ source: { ...source, closes: false }, repository: 'github.com/acme/app' })), /^For #42\n\n/)
  assert.doesNotMatch(pullRequestTitle({ key: 'WO-4', title: 'Fixes #42' }), /#42/)
})
