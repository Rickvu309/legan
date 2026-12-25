import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import told from './told.json' with { type: 'json' }

const PAGES = join(import.meta.dirname, '../../../../docs-site/content/docs')

function objectAt(source: string, start: number): string[] {
  const fields: string[] = []
  let depth = 0
  for (let at = start; at < source.length; at++) {
    const char = source[at] ?? ''
    if ('([{'.includes(char)) depth++
    if (')]}'.includes(char)) depth--
    if (!depth) break
    const field = depth === 1 && '{,'.includes(char) ? /^[{,]\s*(\w+)\s*[:,}]/.exec(source.slice(at))?.[1] : undefined
    if (field) fields.push(field)
  }
  return fields
}

function fieldsOf(source: string, name: string): string[] {
  const statement = new RegExp(`^(?:export )?const ${name}\\b[^]*?(?=\\n(?:const|export|type|function|async)\\b|$(?![^]))`, 'm').exec(source)?.[0] ?? ''
  const list = /= \[(.*)\] as const/.exec(statement)?.[1]
  if (list) return [...list.matchAll(/'(\w+)'/g)].map(([, word = '']) => word)
  const starts = [...statement.matchAll(/\.object\(/g)].map(({ index }) => index + '.object('.length)
  assert.ok(starts.length, `${name} is not there any more, so say in told.json where its fields are now`)
  return [...new Set((statement.includes('= z.union([') ? starts : starts.slice(0, 1)).flatMap(start => objectAt(statement, start)))]
}

test('the reader of fields finds each one once, and none of what lies inside it', () => {
  const source = 'const a = z.object({ x: z.string().regex(/^[a-z]{1,3}$/), y: z.object({ inner: b }).optional(),\n  z: list })'
  assert.deepEqual(fieldsOf(source, 'a'), ['x', 'y', 'z'])
  assert.deepEqual(fieldsOf('const b = z.union([z.object({ x, y: one }), z.object({ x, z: two })])\nconst c = z.object({ no: x })', 'b'), ['x', 'y', 'z'])
  assert.deepEqual(fieldsOf("const D = ['one', 'two'] as const\n", 'D'), ['one', 'two'])
})

test('told.json names every body a computer sends to this module', () => {
  const sent = readdirSync(import.meta.dirname).filter(file => /^[\w-]+\.ts$/.test(file)).flatMap(file => {
    const source = readFileSync(join(import.meta.dirname, file), 'utf8')
    return [...source.matchAll(/\b(?:asMachine|fromMachine)\(c, (\w+)\)/g)].map(([, name = '']) => `${file} ${new RegExp(`const ${name} = (\\w+)\\(`).exec(source)?.[1] ?? name}`)
  })
  assert.ok(sent.length >= 7, sent.join(', '))
  assert.deepEqual(sent.filter(schema => !Object.hasOwn(told, schema)), [])
})

test('told.json names every object a computer reports with a result, also one inside another', () => {
  const source = readFileSync(join(import.meta.dirname, '../runs/work.ts'), 'utf8')
  const objects = source.split(/\n(?=(?:export )?(?:const|type|function|async)\b)/).filter(statement => statement.includes('z.object('))
  assert.ok(objects.length >= 9, String(objects.length))
  assert.deepEqual(objects.filter(statement => statement.split('z.object(').length !== 2), [], 'Give each object its own name, so that its fields can be named here')
  assert.deepEqual(objects.map(statement => /const (\w+) =/.exec(statement)?.[1]).filter(name => !Object.hasOwn(told, `../runs/work.ts ${name}`)), [])
})

for (const [schema, { page, says }] of Object.entries(told)) {
  test(`the docs have words for every field of ${schema}`, () => {
    const [file = '', name = ''] = schema.split(' ')
    const fields = fieldsOf(readFileSync(join(import.meta.dirname, file), 'utf8'), name)
    assert.deepEqual(Object.keys(says).toSorted(), fields.toSorted(), `Say what a new field is on ${page}.mdx, then name those words in told.json`)
    const text = readFileSync(join(PAGES, `${page}.mdx`), 'utf8')
    assert.deepEqual(Object.entries(says).filter(([, words]) => !text.includes(words)), [])
  })
}
