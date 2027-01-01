import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ALL, doorway, heard } from './testing/doorway.ts'

test('the guide lists each tool at the first level that offers it', async t => {
  const guide = readFileSync(new URL('../../../../docs-site/content/docs/connect-an-agent/levels-and-limits.mdx', import.meta.url), 'utf8')
  const d = await doorway(t)
  const person = await d.person()
  const names: string[] = []
  for (const [level, label] of [['read', 'Read'], ['suggest', 'Suggest'], ['act', 'Act'], ['full', 'Full control']] as const) {
    const row = guide.split('\n').find(line => line.startsWith(`| **${label}** |`))
    assert.ok(row, label)
    names.push(...Array.from(row.matchAll(/`([a-z_]+)`/g), match => match[1]!))
    const { token } = await d.connect(person, { ...ALL, level })
    const { result } = await heard(await d.post(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }))
    const tools = result?.['tools']
    assert.ok(Array.isArray(tools))
    assert.deepEqual(tools.map(tool => tool.name).toSorted(), names.toSorted(), label)
  }
})
