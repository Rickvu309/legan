import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { describeExpected, measuredAt, readFactorySpec, readSpec, readTable, resolveLooks, resolveRoles } from './linear-roles.mjs'

const spec = await readSpec()
const table = await readTable()
const built = new URL('../storybook-static/index.json', import.meta.url)
const cliStories = readFileSync(new URL('../../cli/test/stories-examples.js', import.meta.url), 'utf8')

test('every role in the table names a measured value in linear-spec.json', () => {
  const roles = resolveRoles(spec, table)
  assert.equal(roles.length, table.roles.length)
  for (const role of roles.filter(r => !r.unmeasured)) {
    assert.ok(measuredAt(spec, role.role) !== undefined, role.role)
    assert.ok(describeExpected(role).length > 2, role.selector)
  }
})

test('the Factory look is held to its own values, and no threshold is looser', async () => {
  const factory = await readFactorySpec()
  const looks = resolveLooks(spec, factory, table)
  const expected = (look, selector, check) => looks[look].roles.find(role => role.selector === selector && role.check === check).expected
  assert.equal(expected('factory', '.panel-head', 'height'), 45.6)
  assert.equal(expected('', '.panel-head', 'height'), 44)
  assert.equal(expected('factory', '.type-title', 'type').size, 24.7)
  assert.equal(expected('factory', '.board-col', 'width'), expected('', '.board-col', 'width'))
  assert.equal(looks.factory.roles.length, table.roles.length + factory.roles.length)
  const { railWidth, panelRadius, ...rest } = looks.factory.thresholds
  assert.equal(railWidth, null)
  assert.deepEqual(panelRadius, { min: 0, max: 0 })
  for (const [name, value] of Object.entries(rest)) assert.deepEqual(value, spec.thresholds[name], name)
})

test('the Router look is held to the same values as Office, only without the icon strip', async () => {
  const looks = resolveLooks(spec, await readFactorySpec(), table)
  assert.deepEqual(looks.router, { ...looks[''], source: 'Router', thresholds: { ...spec.thresholds, railWidth: null } })
  assert.notEqual(spec.thresholds.railWidth, null)
})

test('the table refuses a role that is not in the spec', () => {
  const entry = { ...table.roles[0], role: 'typography.unmeasured' }
  assert.throws(() => resolveRoles(spec, { ...table, roles: [entry] }), /typography\.unmeasured is not under measured/)
  const height = { ...table.roles.find(r => r.check === 'height' && r.role), role: 'typography.body' }
  assert.throws(() => resolveRoles(spec, { ...table, roles: [height] }), /must be one measured number/)
  const both = { ...table.roles.find(r => r.unmeasured), role: 'typography.body' }
  assert.throws(() => resolveRoles(spec, { ...table, roles: [both] }), /give a role from linear-spec.json, or unmeasured/)
})

test('an unmeasured variant owns its elements, sits above the rule it narrows and checks nothing', () => {
  const roles = resolveRoles(spec, table)
  for (const variant of roles.filter(r => r.unmeasured)) {
    assert.equal(variant.expected, null)
    assert.equal(describeExpected(variant), 'not measured')
    assert.equal(variant.scope, 'page', variant.selector + ' narrows a part for one page, so it is a page entry')
  }
  const at = (selector, check) => roles.findIndex(r => r.selector === selector && r.check === check)
  assert.ok(at('.row.tri-row', 'height') < at('.row', 'height'))
  assert.ok(at('.s-table .group-head', 'height') < at('.group-head', 'height'))
  assert.ok(at('.iss-inline .proplist-row', 'height') < at('.proplist-row', 'height'))
  assert.ok(at('.s-table .list-head .list-label', 'type') < at('.list-head .list-label', 'type'))
})

test('a generic part rule expects what the page rule for the same role expects', () => {
  const roles = resolveRoles(spec, table)
  const expect = (selector, check) => roles.find(r => r.selector === selector && r.check === check).expected
  assert.deepEqual(expect('.type-title', 'type'), expect('.iss-title', 'type'))
  assert.deepEqual(expect('.type-reading', 'type'), expect('.iss-desc', 'type'))
  assert.deepEqual(expect('.type-editor-heading', 'type'), spec.measured.typography.editorHeading)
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
    assert.match(witness, /^pages(-[a-z0-9-]+)?--[a-z0-9-]+$/, selector)
    if (index) assert.equal(index[witness]?.title.split('/')[0], 'Pages', selector + ' witness ' + witness + ' is not a Pages story in storybook-static')
  }
})
