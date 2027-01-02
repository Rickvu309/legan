import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ALL, doorway, heard } from './testing/doorway.ts'
import { finalOf } from './tools/undo.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const folder = '../../../../docs-site/content/docs/connect-an-agent/'

test('the guide lists each tool at the first level that offers it', async t => {
  const guide = read(folder + 'levels-and-limits.mdx')
  const d = await doorway(t)
  const person = await d.person()
  const names: string[] = []
  for (const [level, label] of [['read', 'Read'], ['suggest', 'Suggest'], ['act', 'Act'], ['full', 'Full control']] as const) {
    const row = guide.split('\n').find(line => line.startsWith(`| **${label}** |`))
    assert.ok(row, label)
    const cells = row.split('|')
    assert.equal(cells.length, 5, row)
    for (const entry of cells[3]!.split(',')) {
      const name = /^`([a-zA-Z0-9_.-]+)`$/.exec(entry.trim())
      assert.ok(name, entry)
      names.push(name[1]!)
    }
    const { token } = await d.connect(person, { ...ALL, level })
    const { result } = await heard(await d.post(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }))
    const tools = result?.['tools']
    assert.ok(Array.isArray(tools))
    assert.deepEqual(tools.map(tool => tool.name).toSorted(), names.toSorted(), label)
  }
})

test('every tool that changes something can be undone or has a name of its own in Settings', async t => {
  const d = await doorway(t)
  const { token } = await d.connect(await d.person(), ALL)
  const { result } = await heard(await d.post(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }))
  const tools = result?.['tools'] as { name: string; annotations: { readOnlyHint: boolean } }[]
  const unnamed = finalOf('no_such_tool')?.label
  const labels = tools.flatMap(({ name, annotations }) => annotations.readOnlyHint ? [] : finalOf(name)?.label ?? [])
  assert.ok(labels.includes('Asked for a pull request'))
  assert.ok(!labels.includes(unnamed!))
  assert.equal(new Set(labels).size, labels.length)
})

test('the guide and Privacy give the limits the server applies', () => {
  const guide = read(folder + 'levels-and-limits.mdx')
  const from = (file: string, pattern: RegExp) => {
    const match = pattern.exec(read(file))
    assert.ok(match, file + ' ' + pattern.source)
    return match.slice(1)
  }
  const says = (words: string) => assert.ok(guide.includes(words), words)
  const [chosen] = from('../grants/choice.ts', /const MAX_CHOSEN = (\d+)/)
  says(`select up to ${chosen}.`)
  says(`repositories separately, all or up to ${chosen},`)
  const [orders] = from('tools/work.ts', /const MOST_IDS = (\d+)/)
  says(`up to ${orders} in line`)
  const [hours] = from('served.ts', /const KEPT = "interval '(\d+) hours'"/)
  assert.deepEqual(guide.match(/last \d+ hours/g), [`last ${hours} hours`, `last ${hours} hours`])
  const [minutes] = from('limits.ts', /const FIVE_MINUTES_MS = (\d+) \* 60_000/)
  const [each, all] = from('limits.ts', /\[upTo\((\d+)\), upTo\((\d+)\)\]/)
  says(`In ${minutes} minutes Legan takes up to ${each} calls per connection and ${all} across your connections.`)
  const [writes, calls, total] = from('limits.ts', /const AT_ONCE = \{ writes: (\d+), ofConnection: (\d+), ofPerson: (\d+) \}/)
  says(`make ${calls} calls at once, including ${writes} change.`)
  says(`limit across your connections is ${total} calls at once.`)
  const [waits, combined] = from('limits.ts', /const WAITS = \{ ofConnection: (\d+), ofPerson: (\d+) \}/)
  says(`Waits have a separate limit of ${waits} per connection and ${combined} across your connections.`)
  const [ms] = from('tools/wait.ts', /const WAIT_MS = ([\d_]+)/)
  says(`Each wait lasts up to ${Number(ms!.replaceAll('_', '')) / 1000} seconds.`)
  const [registrations] = from('../grants/clients.ts', /const EACH_HOUR = (\d+)/)
  says(`register up to ${registrations} times an hour`)
  const [requests] = from('../grants/tries.ts', /const EACH_HOUR = (\d+)/)
  says(`allows ${requests} requests to connect per hour`)
  const [actions] = from('pages.ts', /order by done_at desc, request_id limit (\d+)/)
  for (const file of [folder + 'index.mdx', '../../../../site/src/privacy.html']) assert.ok(read(file).includes(`last ${actions} actions`), file)
})
