import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { after, test } from 'node:test'
import { skipFixtureMaintenance } from '../git-fixture.mjs'
import { run } from './pull.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'legan-pull-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(args) + '\\n')
const plan = JSON.parse(fs.readFileSync(process.env.FAKE_PLAN, 'utf8'))
const writes = args.includes('PATCH') || args.includes('-f')
if (args[1] === 'rate_limit') process.exit(0)
if (writes && plan.refuse) { process.stderr.write(plan.refuse); process.exit(1) }
if (args.includes('PATCH')) process.exit(0)
if (writes) { process.stdout.write(JSON.stringify({ number: 8, url: 'https://github.com/o/r/pull/8' })); process.exit(0) }
const [, path] = args[1].split('repos/{owner}/{repo}/')
const one = path.match(/^pulls\\/(\\d+)$/)
if (one) {
  const found = plan.pulls.find(p => p.number === Number(one[1]))
  if (!found) { process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1) }
  process.stdout.write(JSON.stringify(found))
} else {
  const branch = decodeURIComponent(path.match(/head=\\{owner\\}%3A([^&]+)/)[1])
  const state = path.match(/state=(\\w+)/)[1]
  process.stdout.write(JSON.stringify(plan.pulls.filter(p => p.head.ref === branch && (state === 'all' || p.state === state))))
}
`

const BODY = `**Now:** One command opens a pull request.
**Proof:** 1 test passes.

## Before / after

No visible change: a command for developers.

## What changed

- One command.

## Verification

- The test passes.
`
const TITLE = 'feat(ci): open a pull request with one command'
const pull = (number, ref, more = {}) => ({ node_id: `P${number}`, number, html_url: `https://github.com/o/r/pull/${number}`, title: `feat(ci): number ${number}`, state: 'open', merged_at: null, draft: false, base: { ref: 'main' }, head: { ref, sha: 'a'.repeat(40) }, ...more })

let count = 0
function setup({ pulls = [], refuse, message = 'feat(ci): a change', file = 'ci/thing.mjs', body = BODY, moved, unrelated } = {}) {
  const dir = join(scratch, String(++count))
  const [work, bin, remote] = ['work', 'bin', 'remote.git'].map(name => join(dir, name))
  mkdirSync(bin, { recursive: true })
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  const git = (...args) => execFileSync('git', args, { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
  skipFixtureMaintenance(work, remote)
  git('config', 'user.email', 'pull@example.com')
  git('config', 'user.name', 'Pull Test')
  git('remote', 'add', 'origin', 'https://github.com/o/r.git')
  git('config', `url.${remote}.insteadOf`, 'https://github.com/o/r.git')
  if (moved) {
    mkdirSync(join(work, moved, '..'), { recursive: true })
    writeFileSync(join(work, moved), 'one\n')
    git('add', '-A')
  }
  git('commit', '-q', '--allow-empty', '-m', 'start')
  git('push', '-q', 'origin', 'main')
  git('switch', '-q', ...(unrelated ? ['--orphan'] : ['-c']), 'feat/other')
  mkdirSync(join(work, file, '..'), { recursive: true })
  if (moved) git('mv', moved, file)
  else writeFileSync(join(work, file), 'one\n')
  git('add', '-A')
  git('commit', '-q', '-m', message)
  git('push', '-q', 'origin', 'feat/other')
  git('switch', '-q', 'main')
  writeFileSync(join(bin, 'gh'), FAKE_GH)
  chmodSync(join(bin, 'gh'), 0o755)
  writeFileSync(join(dir, 'plan.json'), JSON.stringify({ pulls, refuse }))
  const bodyFile = join(dir, 'body.md')
  writeFileSync(bodyFile, body)
  const env = { ...process.env, PATH: bin + delimiter + process.env.PATH, FAKE_LOG: join(dir, 'gh.log'), FAKE_PLAN: join(dir, 'plan.json') }
  const calls = () => existsSync(env.FAKE_LOG) ? readFileSync(env.FAKE_LOG, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []
  return {
    body: bodyFile,
    calls,
    writes: () => calls().filter(c => c.includes('PATCH') || c.includes('-f')),
    pull: async (...argv) => {
      const lines = []
      const code = await run(argv, { out: l => lines.push(l), err: l => lines.push(l), env, cwd: work })
      return { code, text: lines.join('\n') }
    },
  }
}
const opens = s => ['open', '--head', 'feat/other', '--title', TITLE, '--body-file', s.body]

test('open sends one REST request for a branch that is not checked out', async () => {
  const s = setup()
  const r = await s.pull(...opens(s))
  assert.equal(r.code, 0, r.text)
  assert.equal(r.text, 'opened #8\nhttps://github.com/o/r/pull/8')
  assert.deepEqual(s.writes(), [['api', 'repos/{owner}/{repo}/pulls', '-f', `title=${TITLE}`, '-f', 'head=feat/other', '-f', 'base=main', '-F', `body=@${s.body}`, '--jq', '{number: .number, url: .html_url}']])
  assert.ok(s.calls().every(c => c[0] === 'api' && c[1] !== 'graphql'))
})

test('open --draft opens a draft and says how it leaves that state', async () => {
  const s = setup()
  const r = await s.pull(...opens(s), '--draft')
  assert.equal(r.code, 0, r.text)
  assert.match(r.text, /opened #8 as a draft\nTaking a pull request out of draft is not in the REST API: gh pr ready <n>\./)
  assert.ok(s.writes()[0].includes('draft=true'))
})

test('open sends nothing when the title, the text or a commit has a fault, and names each', async () => {
  const s = setup({ message: 'feat(ci): a change\n\nCo-Authored-By: Claude <a@example.com>', file: 'app/src/pages/Home.tsx', body: BODY.replace(/No visible change.*\n/, '') })
  const r = await s.pull('open', '--head', 'feat/other', '--title', 'a title', '--body-file', s.body)
  assert.equal(r.code, 1)
  assert.match(r.text, /app\/src\/pages\/Home\.tsx/)
  assert.match(r.text, /no screenshots/)
  assert.ok(r.text.split('\n').filter(l => l.startsWith('- ')).length >= 3, r.text)
  assert.match(r.text, /Nothing was sent to GitHub\.$/)
  assert.deepEqual(s.calls(), [])
})

for (const [what, more] of [
  ['a page that is moved away', { moved: 'app/src/pages/Home.tsx' }],
  ['a page whose name has an accent', { file: 'app/src/pages/Trợ lý.tsx' }],
]) {
  test(`open sees ${what}, as ci does`, async () => {
    const s = setup({ ...more, body: BODY.replace(/No visible change.*\n/, '') })
    const r = await s.pull(...opens(s))
    assert.equal(r.code, 1, r.text)
    assert.match(r.text, /This changes what a person sees \(app\/src\/pages\/[^)]+\.tsx\)/)
    assert.deepEqual(s.calls(), [])
  })
}

test('open stops when the changes of the branch cannot be read', async () => {
  const s = setup({ unrelated: true })
  await assert.rejects(s.pull(...opens(s)), /merge-base/)
  assert.deepEqual(s.calls(), [])
})

test('open names the pull request a branch already has, and a branch that was never pushed', async () => {
  const s = setup({ pulls: [pull(7, 'feat/other')] })
  const r = await s.pull(...opens(s))
  assert.equal(r.code, 1)
  assert.match(r.text, /^feat\/other already has an open pull request:\n#7 /)
  assert.deepEqual(s.writes(), [])
  const none = await s.pull('open', '--head', 'feat/none', '--title', TITLE, '--body-file', s.body)
  assert.equal(none.code, 1)
  assert.match(none.text, /Could not fetch feat\/none from origin/)
})

test('a request GitHub limits is sent once and never tried again', async () => {
  const s = setup({ refuse: 'gh: API rate limit exceeded for user ID 1. (HTTP 403)\n' })
  const r = await s.pull(...opens(s))
  assert.equal(r.code, 2)
  assert.match(r.text, /whether it applied is unknown\. Look with pull find before you try again\./)
  assert.equal(s.writes().length, 1)
})

test('a request GitHub refuses says why', async () => {
  const s = setup({ refuse: 'gh: Validation Failed (HTTP 422)\n' })
  const r = await s.pull(...opens(s))
  assert.equal(r.code, 1)
  assert.equal(r.text, 'Opening a pull request for feat/other did not work: gh: Validation Failed (HTTP 422)')
})

test('edit changes only what it is given', async () => {
  const s = setup({ pulls: [pull(7, 'feat/other')] })
  assert.equal((await s.pull('edit', '7', '--title', TITLE)).text, 'changed the title of #7\nhttps://github.com/o/r/pull/7')
  assert.equal((await s.pull('edit', '7', '--body-file', s.body)).text, 'changed the text of #7\nhttps://github.com/o/r/pull/7')
  assert.deepEqual(s.writes(), [
    ['api', '-X', 'PATCH', 'repos/{owner}/{repo}/pulls/7', '-f', `title=${TITLE}`, '--silent'],
    ['api', '-X', 'PATCH', 'repos/{owner}/{repo}/pulls/7', '-F', `body=@${s.body}`, '--silent'],
  ])
  assert.equal((await s.pull('edit', '9', '--title', TITLE)).text, 'There is no pull request #9.')
})

test('find takes a number or a branch and prefers the open one', async () => {
  const s = setup({ pulls: [pull(5, 'feat/other', { state: 'closed' }), pull(7, 'feat/other', { draft: true })] })
  const shown = '#7  open draft  feat/other at aaaaaaaaa  feat(ci): number 7\nhttps://github.com/o/r/pull/7'
  assert.equal((await s.pull('find', '7')).text, shown)
  assert.equal((await s.pull('find', 'feat/other')).text, shown)
  assert.equal(JSON.parse((await s.pull('find', '7', '--json')).text).draft, true)
  assert.deepEqual(await s.pull('find', 'feat/none'), { code: 1, text: 'No pull request for feat/none.' })
})

for (const [argv, says] of [
  [[], 'Say find, open or edit.'],
  [['find'], 'pull find takes one pull request.'],
  [['find', '7', '--draft'], 'pull find takes no --draft.'],
  [['open', '--head', 'x', '--title', TITLE], 'pull open needs --body-file.'],
  [['open', 'feat/other'], 'pull open names its branch with --head.'],
  [['edit', 'feat/other', '--title', TITLE], 'pull edit takes the number of the pull request.'],
  [['edit', '7'], 'pull edit needs --title or --body-file.'],
]) {
  test(`pull ${argv.join(' ')} is answered with the usage`, async () => {
    const s = setup()
    const r = await s.pull(...argv)
    assert.equal(r.code, 2)
    assert.equal(r.text.split('\n')[0], says)
    assert.deepEqual(s.calls(), [])
  })
}
