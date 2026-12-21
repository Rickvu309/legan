import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { checkout, fails, json, run } from './checkout.js'

const ALL_TEMPLATES = ['collection', 'issues', 'settings', 'table', 'detail', 'board']

test('all 6 generated templates pass strict checks, audit with score 100 and pack boundaries', t => {
  const { root, app, pages } = checkout(t)
  const slugs = []
  for (const template of ALL_TEMPLATES) {
    const slug = 'qa-' + template
    slugs.push(slug)
    const result = json(root, 'create', slug, '--template', template)
    assert.equal(result.template, template)
    assert.equal(result.feature.to, '/' + slug)
    assert.ok(existsSync(join(pages, slug, 'pack.yml')))
  }
  const boundaries = spawnSync(process.execPath, [join(app, 'node_modules/ts-packwerk/bin/ts-packwerk.js'), 'check'], { cwd: root, encoding: 'utf8' })
  assert.equal(boundaries.status, 0, boundaries.stdout + boundaries.stderr)
  assert.match(boundaries.stdout, / 0 new violations, 0 stale todos/)
  assert.deepEqual(json(root, 'check').checks, ['Tokens', 'Icons', 'Design system'])

  const auditResult = json(root, 'audit', ...slugs, '--strict')
  assert.equal(auditResult.passed, true, JSON.stringify(auditResult.findings, null, 2))
  assert.equal(auditResult.score, 100)
  assert.equal(auditResult.summary.total, 0)

  fails(root, /No Storybook build/, 'check', 'qa-collection', '--no-build')
  fails(root, /No feature metadata/, 'check', 'missing')
  const path = join(pages, 'qa-issues', 'index.tsx')
  writeFileSync(path, "import { Button } from '../../design-system/components/actions/Button/Button.tsx'\n")
  fails(root, /Missing route/, 'check', 'qa-issues')
  fails(root, /deep import/, 'check')

  const helper = "import { expectNoReplay } from '../../design-system/testing/motion.js'\n"
  writeFileSync(join(pages, 'qa-table', 'Motion.stories.jsx'), helper + "export default { title: 'QA/Motion' }\nexport const Plays = { play: () => expectNoReplay }\n")
  writeFileSync(join(pages, 'qa-table', 'motion.js'), helper + 'export const plays = expectNoReplay\n')
  const audit = run(root, 'audit', 'qa-table', '--json')
  const deep = JSON.parse(audit.stdout).findings.filter(f => f.rule === 'ds/entry-only-imports').map(f => f.file.split('/').pop())
  assert.deepEqual(deep, ['motion.js'])
})
