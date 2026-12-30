import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import known from './moduleKeys.json' with { type: 'json' }
import { keysBuiltIn } from './testing/moduleKeys.ts'

const MODULES = join(import.meta.dirname, 'modules')
const listed = known as Record<string, Record<string, string[]>>

test('every key a module keeps is listed with the ids of a page in it', () => {
  const files = globSync('**/*.ts', { cwd: MODULES }).filter(file => !/\.test\.ts$|(?:^|\/)testing\//.test(file)).toSorted()
  assert.ok(files.length > 100)
  const built = files.map(file => [file, keysBuiltIn(file, readFileSync(join(MODULES, file), 'utf8'))] as const).filter(([, keys]) => keys.length)
  assert.deepEqual(Object.fromEntries(built), Object.fromEntries(Object.entries(listed).map(([file, keys]) => [file, Object.keys(keys).toSorted()])))
})

test('a listed id of a page stands in its key', () => {
  for (const [file, keys] of Object.entries(listed)) for (const [key, ids] of Object.entries(keys)) for (const id of ids) assert.ok(key.includes(id), `${file}: ${key} holds no ${id}`)
})

test('a new key is found wherever a module builds it', () => {
  const found: [string, string[]][] = [
    ['records.mutate(a, o, [{ mutationId: `runs:${id}`, id }])', ['`runs:${id}`']],
    ['const mutationId = `runs:${id}`; const target = { mutationId, id }', ['`runs:${id}`']],
    ['const write = async (mutationId: string) => records.mutate(a, o, [{ mutationId }]); write(`runs:${id}`)', ['`runs:${id}`']],
    ['store.once(a, `press:${id}`, make)', ['`press:${id}`']],
    ['async function f(c) { const key = `press:${id}`; return () => store.once(a, key, make) }', ['`press:${id}`']],
    ['store.once(a, input.requestId, make)', ['input.requestId']],
    ['store.remember(tx, a, keyOf(id), 1)', ['keyOf(id)']],
    ['stored.put(a, { name, idempotencyKey: text => `runs:${text}` })', ['`runs:${text}`']],
    ['runs.start(a, { requestId: `try:${id}` })', ['`try:${id}`']],
    ['const { requestId: request } = body; later(`links:${id}:${request}`)', ['`links:${id}:${request}`']],
  ]
  for (const [text, keys] of found) assert.deepEqual([text, keysBuiltIn('a.ts', text)], [text, keys])
})

test('an id that is only passed on, a type, a schema, a list of rows, an event and a sentence are not keys', () => {
  for (const text of ['go({ mutationId: write.mutationId, requestId: input.requestId ?? null })', 'type A = { mutationId: string }', 'const { mutationId } = m', 'say(`About ${requestId} now`)', 'mail.send({ idempotencyKey: `mail:${id}` })', 'const requestId = z.string().regex(/^a$/); z.object({ requestId, mutationId: z.string() })', 'remember(tx, a, [rowOf(m)], now)', "child.once('exit', () => done())"]) assert.deepEqual([text, keysBuiltIn('a.ts', text)], [text, []])
})
