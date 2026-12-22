import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { explain, issueOf, skeleton, storyIdOf, storyIds } from './body.mjs'
import { aiCredits, faults } from '../pr-body.mjs'

const repository = 'Rickvu309/legan'
const picture = side => `![${side}](https://github.com/${repository}/releases/download/proof/pr-1-${side}-a1b2c3d4e5.png)`

test('the issue comes from the branch name', () => {
  assert.equal(issueOf('minhquanvu3902/leg-121-pr-body-helper'), 'LEG-121')
  assert.equal(issueOf('someone/LEG-7'), 'LEG-7')
  assert.equal(issueOf('minhquanvu3902/ci-workflow'), null)
  assert.equal(issueOf('minhquanvu3902/pleg-12-x'), null)
})

test('a story id is the kebab title and the first story export, as Storybook names it', () => {
  const source = "import X from './X'\nexport default {\n  title: 'Pages/Document work',\n  component: X,\n  args: { title: 'Not this' },\n}\nexport const WideIdentifier = {}\nexport const Selected = {}\n"
  assert.equal(storyIdOf(source), 'pages-document-work--wide-identifier')
  assert.equal(storyIdOf('export const A = {}'), null)
  assert.equal(storyIdOf("export default {\n  title: 'Pages/Documents',\n  id: 'pages',\n}\nexport const Documents = { name: 'Recent' }\n"), 'pages--documents')
  assert.equal(storyIdOf("const meta = {\n  title: 'Pages/Documents',\n  id: 'pages',\n} satisfies Meta\n\nexport default meta\n\ntype Story = StoryObj<typeof meta>\n\nexport const Documents: Story = { name: 'Recent' }\n"), 'pages--documents')
  assert.equal(storyIdOf("const meta: Meta<typeof Editor> = {\n  title: 'Pages/Document editor',\n  component: Editor,\n}\n\nexport default meta\n\nexport const Empty: Story = {}\n"), 'pages-document-editor--empty')
})

test('stories next to the changed files a person sees are offered, and other files are not searched', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-body-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'app/src/pages/list'), { recursive: true })
  mkdirSync(join(root, 'server/src'), { recursive: true })
  writeFileSync(join(root, 'app/src/pages/list/List.stories.jsx'), "export default { title: 'Pages/List' }\nexport const Default = {}\n")
  writeFileSync(join(root, 'server/src/x.stories.jsx'), "export default { title: 'Never' }\nexport const Default = {}\n")
  assert.deepEqual(storyIds(root, ['app/src/pages/list/List.css', 'server/src/x.ts']), ['pages-list--default'])
  assert.deepEqual(storyIds(root, ['server/src/x.ts']), [])
})

test('a changed story comes first, then the story named like the changed file, then the rest of its folder', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-body-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'app/src/docs'), { recursive: true })
  for (const name of ['Archive', 'Docs', 'Pins']) writeFileSync(join(root, `app/src/docs/${name}.stories.jsx`), `export default { title: 'Pages/${name}' }\nexport const Default = {}\n`)
  assert.deepEqual(storyIds(root, ['app/src/docs/Docs.jsx']), ['pages-docs--default', 'pages-archive--default', 'pages-pins--default'])
  assert.deepEqual(storyIds(root, ['app/src/docs/Docs.jsx', 'app/src/docs/Pins.stories.jsx'], 2), ['pages-pins--default', 'pages-docs--default'])
})

test('an unfilled skeleton fails the pr-body check on every TODO line, has the lead, sections and issue, and credits no AI tool', () => {
  const body = skeleton({ branch: 'me/leg-121-x', paths: ['ci/dev/body.mjs'] })
  const found = faults({ body, paths: ['ci/dev/body.mjs'], repository })
  assert.ok(body.startsWith('**Now:** '))
  assert.match(body, /\n## Before \/ after\n/)
  assert.match(body, /\nNo visible change: TODO/)
  assert.match(body, /\nPart of LEG-121\.\n/)
  assert.ok(body.trimEnd().endsWith('Part of LEG-121.'))
  assert.deepEqual(aiCredits(body), [])
  assert.equal(found.length, 5)
  assert.ok(found.every(fault => /placeholder: TODO/.test(fault)))
})

test('a filled skeleton passes, so the skeleton itself carries no fault of its own', () => {
  const body = skeleton({ branch: 'me/leg-121-x', paths: ['ci/dev/body.mjs'] }).split('\n')
    .map(line => line.replace(/TODO /, '').replace(/what is true.*|what you ran.*|what changed instead.*/, 'the helper writes and checks the body here.'))
    .join('\n')
  assert.deepEqual(faults({ body, paths: ['ci/dev/body.mjs'], repository }), [])
})

test('a branch a person sees gets the proof command with the story, needs pictures, and passes once they are pasted', () => {
  const paths = ['app/src/pages/list/List.jsx']
  const body = skeleton({ branch: 'me/x', paths, stories: ['pages-list--default', 'pages-list--empty'] })
  assert.match(body, /`node ci\/proof\.mjs --ci --story pages-list--default --mark '<role> <name> = <what changed>'`/)
  assert.match(body, /`pages-list--empty`/)
  assert.doesNotMatch(body, /Part of|Generated with/)
  const filled = body.replace(/^TODO This branch.*$/m, `Look at the list rows.\n\n| Before | After |\n| --- | --- |\n| ${picture('before')} | ${picture('after')} |`)
    .replace(/TODO /g, '')
  assert.deepEqual(faults({ body: filled, paths, repository }), [])
})

test('before a PR exists, the screenshot fault says to leave out --pr and names the story', () => {
  const body = '**Now:** a list.\n**Proof:** a run.\n\n## Before / after\n\nPictures follow from CI.\n'
  const paths = ['app/src/pages/list/List.jsx']
  const [fault] = explain(faults({ body, paths, repository }), { stories: ['pages-list--default'] })
  assert.match(fault, /There is no PR yet, so leave out --pr: node ci\/proof\.mjs --ci --story pages-list--default prints the table to paste\.$/)
  assert.doesNotMatch(explain(faults({ body, paths, repository }), { pr: true })[0], /no PR yet/)
})
