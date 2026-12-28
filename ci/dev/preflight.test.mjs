import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const command = () => import('./preflight.mjs')

test('preflight checks a new app file for story reach and pack boundaries but skips both for prose', async () => {
  const { jobsFor } = await command()
  const jobs = path => jobsFor([{ path, status: 'A' }]).map(job => job.file)
  const story = jobs('app/src/Row.stories.tsx')
  assert.ok(story.includes('ci/stories.test.mjs'))
  assert.ok(story.includes('ci/nx/boundaries.mjs'))
  assert.ok(story.includes('app/scripts/check-overview.mjs'))
  assert.deepEqual(jobs('README.md'), ['ci/comments.mjs', 'ci/checks.mjs'])
})

test('preflight reports every failure together with the unmarked pair, body and title', async t => {
  const { preflight } = await command()
  const cwd = mkdtempSync(join(tmpdir(), 'preflight-'))
  t.after(() => rmSync(cwd, { recursive: true }))
  const proof = 'https://github.com/example/repo/releases/download/proof/'
  writeFileSync(join(cwd, 'body.md'), `## Before / after

| ![Before](${proof}before-aaaaaaaaaa.png) | ![After](${proof}after-bbbbbbbbbb.png) |`)
  const lines = []
  const result = await preflight({ cwd, out: line => lines.push(line) }, {
    diff: [{ path: 'app/src/Row.tsx', status: 'A' }], commits: [], repository: 'example/repo', file: 'body.md', title: 'bad',
  }, async file => { throw new Error('failed ' + file) })
  assert.equal(result, 1)
  const output = lines.join('\n')
  for (const expected of ['failed ci/comments.mjs', 'failed ci/checks.mjs', 'failed ci/stories.test.mjs', 'failed ci/nx/boundaries.mjs', 'body.md', 'no annotated picture', 'neither lead', 'type(scope)', 'whether the pictures can be opened']) assert.ok(output.includes(expected), output)
})

test('preflight without a body says what it skipped and still checks an explicit title', async () => {
  const { preflight } = await command()
  const lines = []
  const result = await preflight({ out: line => lines.push(line) }, { diff: [], commits: [], title: 'bad' })
  assert.equal(result, 1)
  assert.match(lines.join('\n'), /not checked: pull request body/)
})

test('Overview reports the missing List keys link and leaves unknown names to the browser', async () => {
  const { inventoryOf, linkFault } = await import('../../app/scripts/overview.mjs')
  const inventory = inventoryOf([{ type: 'docs', title: 'Foundations/List keys', id: 'foundations-list-keys--docs' }])
  assert.match(linkFault('Foundations', inventory, []), /foundations-list-keys--docs/)
  assert.equal(linkFault('Foundations', inventory, ['foundations-list-keys--docs']), '')
  const sources = new Map([['foundations-list-keys--docs', 'ListKeys.stories.tsx']])
  assert.match(linkFault('Foundations', inventory, ['unknown'], sources), /ListKeys.stories.tsx/)
  assert.equal(linkFault('Foundations', inventory, ['foundations-list-keys--docs', 'unknown'], sources), '')
  assert.match(linkFault('Foundations', inventory, ['unknown']), /unknown/)
})
