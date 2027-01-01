import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { inputOf } from '../call.ts'
import { listed } from '../door.ts'
import { factoryDesk } from '../testing/factoryDesk.ts'
import { deskOf } from '../testing/office.ts'
import type { AgentTool } from '../types.ts'

const BOUNDS = ['maxItems', 'maxLength', 'maximum', 'minItems', 'minLength', 'minimum', 'pattern'] as const
const IN_WORDS = /one line|ISO date|with its offset|letters, digits|Leave \w+ out/

type Node = Partial<Record<Exclude<(typeof BOUNDS)[number], 'pattern'>, number>> & {
  type?: string; pattern?: string; format?: string; const?: unknown; enum?: unknown[]; anyOf?: Node[]; items?: Node; properties?: Record<string, Node>; required?: string[]
}
type Past = { bound: string; limit: number | string; path: string; given: unknown }

function unbound(node: Node): unknown {
  return JSON.parse(JSON.stringify(node, (key, value: unknown) => (BOUNDS.some(bound => bound === key) ? undefined : value)), (_key, value) => {
    const { anyOf, ...rest } = (value ?? {}) as Node
    return anyOf?.every(one => Object.keys(one).join() === 'type') ? { ...rest, type: anyOf.map(({ type }) => type) } : value as unknown
  })
}

function fitting(node: Node): unknown {
  if (node.anyOf?.[0]) return fitting(node.anyOf[0])
  if (node.const !== undefined) return node.const
  if (node.enum) return node.enum[0]
  if (node.type === 'array') return Array.from({ length: node.minItems ?? 0 }, () => fitting(node.items ?? {}))
  if (node.type === 'object') return Object.fromEntries((node.required ?? []).map(name => [name, fitting(node.properties?.[name] ?? {})]))
  if (node.type === 'integer') return 1
  return node.format === 'date' ? '2027-01-31' : 'x'
}

function pastOf(node: Node, path: string): Past[] {
  const { maxLength, minLength, maxItems, minItems, maximum, minimum, pattern, items, properties = {} } = node
  const many = (length: number) => Array.from({ length }, () => fitting(items ?? {}))
  const own: [string, number | string | undefined, () => unknown][] = [
    ['maxLength', maxLength, () => 'x'.repeat(Number(maxLength) + 1)],
    ['minLength', minLength, () => 'x'.repeat(Number(minLength) - 1)],
    ['maxItems', maxItems, () => many(Number(maxItems) + 1)],
    ['minItems', minItems, () => many(Number(minItems) - 1)],
    ['maximum', maximum, () => Number(maximum) + 1],
    ['minimum', minimum, () => Number(minimum) - 1],
    ['pattern', pattern, () => 'one\ntwo'],
  ]
  return [
    ...own.flatMap(([bound, limit, given]) => (limit === undefined ? [] : [{ bound, limit, path, given: given() }])),
    ...(node.anyOf ?? []).flatMap(one => pastOf(one, path)),
    ...(items ? pastOf(items, `${path}.0`).map(one => ({ ...one, given: [one.given] })) : []),
    ...Object.entries(properties).flatMap(([name, inner]) => pastOf(inner, path ? `${path}.${name}` : name).map(one => ({ ...one, given: { ...(fitting(node) as object), [name]: one.given } }))),
  ]
}

test('the listing leaves out only the bounds, and a call past any of them is refused with the field and the bound', { timeout: 120_000 }, async t => {
  const [office, line] = [await deskOf(t), await factoryDesk(t)]
  const { use } = await office.connect(office.owner)
  const desks: [readonly AgentTool[], typeof use][] = [[office.tools, use], [line.tools.filter(({ name }) => !office.tools.some(one => one.name === name)), line.full.use]]
  const met = new Set<string>()
  const tried = new Set<string>()
  for (const [tools, call] of desks) {
    for (const tool of tools) {
      const { $schema: _, ...strict } = z.toJSONSchema(inputOf(tool), { io: 'input' }) as Node & { $schema?: string }
      assert.deepEqual(listed(tool).inputSchema, unbound(strict), tool.name)
      for (const { bound, limit, path, given } of pastOf(strict, '')) {
        met.add(bound)
        tried.add(tool.name)
        const { isError, content } = await call(tool.name, given as Record<string, unknown>)
        const told = content[0].text.split('\n').filter(one => one.startsWith(`${path}: `)).join('\n')
        const label = `${tool.name} ${path} ${bound} ${limit}: ${content[0].text.slice(0, 300)}`
        assert.equal(isError, true, label)
        assert.ok(told && (IN_WORDS.test(told) || (bound !== 'pattern' && told.includes(String(limit)))), label)
      }
    }
  }
  assert.deepEqual([...met].toSorted(), BOUNDS)
  assert.deepEqual(['suggest_text', 'suggest_record', 'take_back', 'save_record', 'set_order', 'save_document', 'save_issue', 'save_project', 'comment', 'find', 'read', 'wait'].filter(name => !tried.has(name)), [])
})
