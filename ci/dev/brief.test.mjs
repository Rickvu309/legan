import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { brief, entryOf, headingSection, packOf, packText, readSection, ruleFileOf, targets } from './brief.mjs'
import { AREAS, FIND, LAND, areaOf } from './brief/areas.mjs'
import { commandsIn, problemsIn } from '../checks/commands.mjs'

const root = resolve(import.meta.dirname, '../..')

test('brief renders every area without failing regardless of trimmed guide sections', () => {
  for (const area of AREAS) {
    const text = brief(root, area.paths.map(path => path.replace(/\/$/, '')))
    assert.match(text, new RegExp(`^# Brief: ${area.name}$`, 'm'), area.name)
    assert.match(text, /## Commands, in order/, area.name)
  }
})

test('every node ci command an area prints names a script, command and flags that exist', () => {
  const lines = [FIND, ...LAND, ...AREAS.flatMap(area => [...area.find, ...area.check, ...area.prove])]
  const problems = commandsIn(lines.map(line => `\`${line}\``).join('\n')).flatMap(command => problemsIn(root, 'ci/dev/brief/areas.mjs', command))
  assert.deepEqual(problems, [])
})

test('every area brief includes the root scoping norms when present in AGENTS.md', () => {
  const hasScope = readSection(root, 'AGENTS.md#How to scope and finish work') !== null
  for (const area of AREAS) {
    const text = brief(root, area.paths.map(path => path.replace(/\/$/, '')))
    if (hasScope) {
      assert.match(text, /## How to scope and finish work \(AGENTS\.md\)/, area.name)
    } else {
      assert.match(text, new RegExp(`^# Brief: ${area.name}$`, 'm'), area.name)
    }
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

test('a ci file leads to its command and its rule file when present', () => {
  assert.equal(entryOf('ci/dev/land.mjs'), 'node ci/dev.mjs land')
  assert.equal(entryOf('ci/dev/land/areas.mjs'), 'node ci/dev.mjs land')
  assert.equal(entryOf('ci/pr-body.test.mjs'), 'node ci/pr-body.mjs')
  assert.equal(entryOf('ci/checks/commands.mjs'), 'node ci/checks.mjs')
  assert.equal(entryOf('app/src/App.jsx'), null)
  const scratch = mkdtempSync(join(tmpdir(), 'brief-rule-'))
  try {
    mkdirSync(join(scratch, 'ci'), { recursive: true })
    writeFileSync(join(scratch, 'ci/example.rule.md'), '# Rule\n\nBody.\n')
    assert.equal(ruleFileOf(scratch, 'ci/example.mjs'), 'ci/example.rule.md')
    assert.equal(ruleFileOf(scratch, 'ci/other.mjs'), null)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})

test('a ci brief carries the CI lanes and find command, plus any rule file when present', () => {
  const text = brief(root, ['ci/pr-body.mjs'])
  assert.match(text, /^# Brief: ci$/m)
  if (existsSync(join(root, 'ci/pr-body.rule.md'))) {
    assert.match(text, /## The rule of ci\/pr-body\.mjs \(ci\/pr-body\.rule\.md\)/)
  }
  assert.match(text, /Every lane runs because ci\/pr-body\.mjs matches the ci row/)
  assert.match(text, /^- find: `node ci\/dev\.mjs find "<anything>"`$/m)
})

test('an app brief names the stories next to the files and puts the first in the proof command', () => {
  const text = brief(root, ['app/src/pages/workspace/documents'])
  assert.match(text, /^- stories next to these files: `[a-z0-9-]+--[a-z0-9-]+`/m)
  assert.match(text, /`node ci\/proof\.mjs --ci --story [a-z0-9-]+--[a-z0-9-]+`/)
  assert.match(text, /`node ci\/dev\.mjs land --no-wait`, `node ci\/dev\.mjs land --follow \(in the background\)`/)
})

test('a server brief names its module pack, its tables and its CI lanes', () => {
  const text = brief(root, ['server/src/modules/runs/index.ts'])
  assert.match(text, /server\/src\/modules\/runs\/pack\.yml:/)
  assert.match(text, /owns_tables:/)
  assert.match(text, /server, image, journeys\./)
})

test('an area name stands for its folders, and a path outside the repository is refused', () => {
  assert.deepEqual(targets(root, ['server']), ['server'])
  assert.deepEqual(targets(root, ['ci']), ['ci', '.github'])
  assert.deepEqual(targets(root, ['app/src/pages/issue']), ['app/src/pages/issue'])
  assert.throws(() => targets(root, ['../elsewhere']), /outside this repository/)
})
