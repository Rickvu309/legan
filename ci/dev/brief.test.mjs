import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { brief, entryOf, headingSection, packOf, packText, readSection, ruleFileOf, targets } from './brief.mjs'
import { AREAS, FIND, LAND, areaOf } from './brief/areas.mjs'
import { commandsIn, problemsIn } from '../checks/commands.mjs'

const root = resolve(import.meta.dirname, '../..')

test('every guide section an area reads exists, so renaming a heading fails here instead of going quiet', () => {
  const missing = AREAS.flatMap(area => area.read.filter(reference => !readSection(root, reference)).map(reference => `${area.name}: ${reference}`))
  assert.deepEqual(missing, [])
})

test('every node ci command an area prints names a script, command and flags that exist', () => {
  const lines = [FIND, ...LAND, ...AREAS.flatMap(area => [...area.find, ...area.check, ...area.prove])]
  const problems = commandsIn(lines.map(line => `\`${line}\``).join('\n')).flatMap(command => problemsIn(root, 'ci/dev/brief/areas.mjs', command))
  assert.deepEqual(problems, [])
})

test('every area brief includes the root scoping and engineering-judgment norms', () => {
  for (const area of AREAS) {
    const text = brief(root, area.paths.map(path => path.replace(/\/$/, '')))
    assert.match(text, /## How to scope and finish work \(AGENTS\.md\)/, area.name)
    assert.match(text, /Own a whole problem, not one symptom at a time/, area.name)
  }
})

test('a brief for each area stays short enough to read in one call', () => {
  const cases = [...AREAS.map(area => area.paths.map(path => path.replace(/\/$/, ''))), ['app/src/pages/workspace/documents'], ['app/src/design-system/overlays/Menu']]
  for (const paths of cases) {
    const text = brief(root, paths)
    assert.ok(text.split('\n').length <= 300, `${paths} brief has ${text.split('\n').length} lines`)
    assert.ok(text.length <= 30000, `${paths} brief has ${text.length} characters`)
  }
})

test('a path belongs to the first area that covers it', () => {
  assert.equal(areaOf('app/src/design-system/overlays/Menu/Menu.jsx').name, 'design system')
  assert.equal(areaOf('app/src/pages/issue/IssuePage.jsx').name, 'app')
  assert.equal(areaOf('server/src/modules/runs/index.ts').name, 'server')
  assert.equal(areaOf('.github/workflows/ci.yml').name, 'ci')
  assert.equal(areaOf('server').name, 'server')
  assert.equal(areaOf('docs/LEGAN-DEPLOY.md'), null)
})

test('a section runs to the next heading of its level, keeps its subsections and skips headings in code', () => {
  const markdown = '# Top\n\n## Run\n\nrun it\n\n```sh\n# not a heading\n```\n\n### Deeper\n\nmore\n\n## Next\n\nother\n'
  assert.equal(headingSection(markdown, 'Run'), 'run it\n\n```sh\n# not a heading\n```\n\n### Deeper\n\nmore')
  assert.equal(headingSection(markdown, 'Missing'), null)
})

test('a pack is the nearest pack.yml above a path, and its door list folds to one line', () => {
  assert.equal(packOf(root, 'app/src/pages/workspace/documents/Doc.jsx'), 'app/src/pages/workspace/documents')
  assert.equal(packOf(root, 'server/src/modules/runs'), 'server/src/modules/runs')
  assert.equal(packOf(root, 'ci/dev/brief.mjs'), null)
  assert.deepEqual(packText('layer: feature\ndoor:\n  index.js:\n    A.jsx: [A]\n  pages.js:\n    B.jsx: [B]\nmax_public_names: 3\n'), [
    'layer: feature',
    'max_public_names: 3',
    'door: 2 files, written by npx ts-packwerk generate <pack>',
  ])
})

test('a ci file leads to its command and its rule file', () => {
  assert.equal(entryOf('ci/dev/land.mjs'), 'node ci/dev.mjs land')
  assert.equal(entryOf('ci/dev/land/areas.mjs'), 'node ci/dev.mjs land')
  assert.equal(entryOf('ci/pr-body.test.mjs'), 'node ci/pr-body.mjs')
  assert.equal(entryOf('ci/checks/commands.mjs'), 'node ci/checks.mjs')
  assert.equal(entryOf('app/src/App.jsx'), null)
  assert.equal(ruleFileOf(root, 'ci/pr-body.mjs'), 'ci/pr-body.rule.md')
  assert.equal(ruleFileOf(root, 'ci/title.mjs'), null)
})

test('a ci brief carries the rule file and the COMMANDS.md rows of the script', () => {
  const text = brief(root, ['ci/pr-body.mjs'])
  assert.match(text, /^# Brief: ci$/m)
  assert.match(text, /## The rule of ci\/pr-body\.mjs \(ci\/pr-body\.rule\.md\)/)
  assert.match(text, /Every lane runs because ci\/pr-body\.mjs matches the ci row/)
  assert.match(text, /^- find: `node ci\/dev\.mjs find "<anything>"`$/m)
})

test('an app brief names the stories next to the files and puts the first in the proof command', () => {
  const text = brief(root, ['app/src/pages/workspace/documents'])
  assert.match(text, /^- stories next to these files: `[a-z0-9-]+--[a-z0-9-]+`/m)
  assert.match(text, /`node ci\/proof\.mjs --ci --story [a-z0-9-]+--[a-z0-9-]+`/)
  assert.match(text, /`node ci\/dev\.mjs land --no-wait`, `node ci\/dev\.mjs land --follow \(in the background\)`/)
})

test('a server brief names its module pack, its tables and the server guide', () => {
  const text = brief(root, ['server/src/modules/runs/index.ts'])
  assert.match(text, /server\/src\/modules\/runs\/pack\.yml:/)
  assert.match(text, /owns_tables:/)
  assert.match(text, /## Add to a module \(server\/AGENTS\.md\)/)
  assert.match(text, /server, image, journeys\./)
})

test('an area name stands for its folders, and a path outside the repository is refused', () => {
  assert.deepEqual(targets(root, ['server']), ['server'])
  assert.deepEqual(targets(root, ['ci']), ['ci', '.github'])
  assert.deepEqual(targets(root, ['app/src/pages/issue']), ['app/src/pages/issue'])
  assert.throws(() => targets(root, ['../elsewhere']), /outside this repository/)
})
