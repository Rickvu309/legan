import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, posix, resolve } from 'node:path'
import test from 'node:test'
import { pollReport } from '../runner/report.mjs'
import { REPORT } from '../runner/test/whole-report.mjs'
import { changes } from './changes.mjs'

const { parseSync } = createRequire(join(import.meta.dirname, '../app/package.json'))('oxc-parser')

const POLL = 'server/src/modules/machines/poll.ts'
const HUBS = 'server/src/modules/machines/hubs.ts'
const HUB_USES = 'server/src/modules/machines/hub-uses.ts'
const READERS = [
  POLL, HUBS, HUB_USES,
  'server/src/modules/machines/accounts.ts', 'server/src/modules/machines/left.ts', 'server/src/modules/machines/network.ts', 'server/src/modules/machines/own-sources.ts', 'server/src/modules/machines/sources.ts', 'server/src/modules/machines/stays-on.ts',
]
const LEFT_OUT = ['agents.messagesStay']

const OBJECTS = new Set(['object', 'looseObject', 'strictObject', 'extend', 'safeExtend'])
const TYPES = new Set(['typeAnnotation', 'returnType', 'typeArguments', 'typeParameters'])

function readerOf(read) {
  const files = new Map()
  const used = new Set()

  function open(file) {
    if (files.has(file)) return files.get(file)
    const found = { names: new Map(), imports: new Map() }
    files.set(file, found)
    const { program, errors } = parseSync(file, read(file))
    assert.deepEqual(errors, [], file)
    for (const line of program.body) {
      if (line.type === 'ImportDeclaration' && line.source.value.startsWith('.')) {
        const from = posix.join(posix.dirname(file), line.source.value)
        for (const { local, imported } of line.specifiers) if (imported) found.imports.set(local.name, [from, imported.name])
      }
      const said = line.declaration ?? line
      if (said.type === 'FunctionDeclaration') found.names.set(said.id.name, said.body)
      if (said.type === 'VariableDeclaration') for (const { id, init } of said.declarations) if (id.type === 'Identifier' && init) found.names.set(id.name, init)
    }
    return found
  }

  function objectsOf(file, node, seen) {
    if (Array.isArray(node)) return node.flatMap(item => objectsOf(file, item, seen))
    if (!node || typeof node !== 'object') return []
    if (node.type === 'Identifier') return named(file, node.name, seen)
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && OBJECTS.has(node.callee.property.name)) {
      used.add(file)
      return [...objectsOf(file, node.callee.object, seen), [file, node.arguments[0]]]
    }
    return Object.entries(node).flatMap(([key, item]) => TYPES.has(key) || (!node.computed && ((node.type === 'MemberExpression' && key === 'property') || (node.type === 'Property' && key === 'key'))) ? [] : objectsOf(file, item, seen))
  }

  function named(file, name, seen = new Set()) {
    const place = `${file} ${name}`
    if (seen.has(place)) return []
    seen.add(place)
    const { names, imports } = open(file)
    if (names.has(name)) return objectsOf(file, names.get(name), seen)
    const [from, there] = imports.get(name) ?? []
    return from?.endsWith('.ts') ? named(from, there, seen) : []
  }

  function fieldsOf(objects, path = '') {
    return objects.flatMap(([file, fields]) => {
      assert.equal(fields?.type, 'ObjectExpression', `${file} names the fields of ${path || 'the form'} in the call itself`)
      return fields.properties.flatMap(property => {
        assert.ok(property.type === 'Property' && !property.computed, `${file} names each field of ${path || 'the form'} by itself`)
        const name = path + (property.key.name ?? property.key.value)
        return [name, ...fieldsOf(objectsOf(file, property.value, new Set()), `${name}.`)]
      })
    })
  }

  return { used, fields: (file, name, path) => fieldsOf(named(file, name), path) }
}

const readServer = () => {
  const reader = readerOf(path => readFileSync(resolve(import.meta.dirname, '..', path), 'utf8'))
  const fields = [...reader.fields(POLL, 'pollBody'), ...reader.fields(HUBS, 'fieldSchema', 'hub.'), ...reader.fields(HUBS, 'reportSchema', 'hub.state.'), ...reader.fields(HUB_USES, 'fieldSchema', 'hub.')]
  return { used: [...reader.used], fields: [...new Set([...fields, ...hubFields()])].sort() }
}
const hubFields = () => [...readFileSync(resolve(import.meta.dirname, '..', HUBS), 'utf8').matchAll(/\bfield\.data(?:\.(\w+)|\['(\w+)'\])/g)].map(([, name, quoted]) => `hub.${name ?? quoted}`)
const namesIn = (value, path = '') => Array.isArray(value) ? value.flatMap(item => namesIn(item, path)) : value && typeof value === 'object' ? Object.entries(value).flatMap(([key, item]) => [path + key, ...namesIn(item, `${path}${key}.`)]) : []

test('the reader follows a form through its lists, functions and other files', () => {
  const files = {
    'a.ts': "import { inner as other, type Kind } from './b.ts'\nimport { z } from 'zod'\nconst list = z.object({ x: z.string(), deep: z.array(z.object({ y: z.number() })) }).transform(({ x, ...rest }) => ({ ...rest, made: x }))\nfunction readable(value: unknown): Kind { return list.parse(value) }\nexport const form = (on: boolean) => z.object({ one: z.unknown().transform(readable), two: other.nullable(), three: z.string() }).extend({ four: z.boolean() })\n",
    'b.ts': "import { z } from 'zod'\nexport const inner: z.ZodType<{ no: string }> = z.union([z.object({ p: z.string() }), z.looseObject({ q: z.string() })])\n",
  }
  const reader = readerOf(file => files[file])
  assert.deepEqual(reader.fields('a.ts', 'form').sort(), ['four', 'one', 'one.deep', 'one.deep.y', 'one.x', 'three', 'two', 'two.p', 'two.q'])
  assert.deepEqual([...reader.used].sort(), ['a.ts', 'b.ts'])
})

test('every field the server reads of a poll is one the runner sends, or is left out on purpose', () => {
  assert.deepEqual(pollReport(REPORT, []), REPORT, 'pollReport in runner/report.mjs names every field of runner/test/whole-report.mjs')
  const { used, fields } = readServer()
  const sent = new Set(namesIn(REPORT))
  assert.deepEqual(fields.filter(name => !sent.has(name) && !LEFT_OUT.includes(name)), [], 'Name a new field in pollReport of runner/report.mjs and in runner/test/whole-report.mjs, or in LEFT_OUT here')
  assert.deepEqual([...sent].filter(name => !fields.includes(name)), [], 'The server doesn’t read these')
  assert.deepEqual(LEFT_OUT.filter(name => sent.has(name) || !fields.includes(name)), [], 'These are sent, or the server doesn’t read them any more')
  assert.deepEqual(used.filter(file => !READERS.includes(file)), [], 'Name the file in READERS, so that a change of it runs this test')
})

test('a change of only one side of the report runs this test', () => {
  for (const path of [...READERS, 'runner/report.mjs', 'runner/test/whole-report.mjs']) assert.ok(changes([path]).lanes.includes('static'), `${path} selects no static lane in ci/changes.mjs`)
})
