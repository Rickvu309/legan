import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { describeExpected, measuredAt, readSpec, readTable, resolveRoles } from './linear-roles.mjs'

const spec = await readSpec()
const table = await readTable()
const built = new URL('../storybook-static/index.json', import.meta.url)
const cliStories = readFileSync(new URL('../../cli/test/stories.test.js', import.meta.url), 'utf8')

test('every role in the table names a measured value in linear-spec.json', () => {
  const roles = resolveRoles(spec, table)
  assert.equal(roles.length, table.roles.length)
  for (const role of roles) {
    assert.ok(measuredAt(spec, role.role) !== undefined, role.role)
    assert.ok(describeExpected(role).length > 2, role.selector)
  }
})

test('the table refuses a role that is not in the spec', () => {
  const entry = { ...table.roles[0], role: 'typography.unmeasured' }
  assert.throws(() => resolveRoles(spec, { ...table, roles: [entry] }), /typography\.unmeasured is not under measured/)
  const height = { ...table.roles.find(r => r.check === 'height'), role: 'typography.body' }
  assert.throws(() => resolveRoles(spec, { ...table, roles: [height] }), /must be one measured number/)
})

test('a generic part rule expects what the page rule for the same role expects', () => {
  const roles = resolveRoles(spec, table)
  const expect = (selector, check) => roles.find(r => r.selector === selector && r.check === check).expected
  assert.deepEqual(expect('.type-title', 'type'), expect('.iss-title', 'type'))
  assert.deepEqual(expect('.type-reading', 'type'), expect('.iss-desc', 'type'))
  assert.deepEqual(expect('.type-editor-heading', 'type'), expect('.ws-doc-panel .ws-b.wx-h', 'type'))
  assert.deepEqual(expect('.type-card-id', 'type'), { ...spec.measured.typography.id, size: 12, letterSpacing: -.24 })
  assert.equal(expect('.row', 'height'), spec.measured.list.row.height)
  assert.equal(expect('.proplist-row', 'height'), spec.measured.detail.issue.propertyRow.height)
})

test('each selector and check appears once, so the first match owns an element', () => {
  const keys = table.roles.map(r => r.selector + ' ' + r.check)
  assert.deepEqual(keys.filter((key, i) => keys.indexOf(key) !== i), [])
})

test('each witness is a Pages story, and a template witness is one the cli lane builds', () => {
  const index = existsSync(built) ? JSON.parse(readFileSync(built, 'utf8')).entries : null
  for (const { selector, witness } of table.roles) {
    if (witness.startsWith('pages-feature-')) {
      assert.ok(cliStories.includes(witness.split('--')[0].replace('pages-feature-', "'")), selector + ' witness ' + witness + ' is not a template the cli lane creates')
      continue
    }
    assert.match(witness, /^pages--[a-z0-9-]+$/, selector)
    if (index) assert.equal(index[witness]?.title.split('/')[0], 'Pages', selector + ' witness ' + witness + ' is not a Pages story in storybook-static')
  }
})
