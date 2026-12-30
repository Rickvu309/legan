import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const here = import.meta.dirname
const LOCK_FIRST = "        lockFirst: ['select 1 from grants_grants where account_id = (select id from erasing) order by id for update'],\n"
const only = (name: string, order: string) => (text: string) => {
  const loop = "[['revoke', 'revoke'], ['second use', 'exchange']]"
  assert.ok(text.includes(loop))
  const one = text.replace(loop, name === 'revoke' ? "[['revoke', 'revoke']]" : "[['second use', 'exchange']]")
  const [first, second] = [one.indexOf('    const inside = await start()'), one.indexOf('    const before = await start()')]
  const end = one.indexOf("    await none('erase second')\n") + "    await none('erase second')\n".length
  assert.ok(first > 0 && second > first && end > second)
  return order === 'first' ? one.slice(0, second) + one.slice(end) : one.slice(0, first) + one.slice(second)
}
const M: [string, string, string, string, ((text: string) => string)?][] = [
  ['2 replaced twice ends at once', 'store.ts', "set replaced_at = $3 where grant_id = $1 and generation = $2'", "set replaced_at = case when generation = $2 then $3::timestamptz else to_timestamp(0) end where grant_id = $1'"],
  ...['revoke', 'second use'].flatMap(name => ['first', 'second'].flatMap(order => [
    [`kept: ${name}, erase ${order}`, 'index.ts', LOCK_FIRST, LOCK_FIRST, only(name, order)],
    [`no lockFirst: ${name}, erase ${order}`, 'index.ts', LOCK_FIRST, '', only(name, order)],
  ] as [string, string, string, string, (text: string) => string][])),
]

const run = (dir: string) => new Promise<string>(resolve => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  execFile(process.execPath, ['--test', '--test-reporter=tap', join(dir, 'tokens.test.ts'), join(dir, 'turns.test.ts')], { env, maxBuffer: 1e8, timeout: 120_000 }, (_error, out) => resolve(out))
})

function broken(name: string, text: string, from: string, to: string): string {
  const at = text.indexOf(from)
  assert.ok(at >= 0, `${name}: not found`)
  const changed = text.slice(0, at) + to + text.slice(at + from.length)
  if (!name.includes('clock before')) return changed
  const now = changed.indexOf('const now = clock.now()', at)
  return changed.slice(0, now) + 'const now = early' + changed.slice(now + 'const now = clock.now()'.length)
}

test('each break turns a test red', { timeout: 900_000 }, async () => {
  const left = M.map((one, i) => ({ one, i }))
  const lines: string[] = []
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let next = left.shift(); next; next = left.shift()) {
      const { one: [name, file, from, to, edit], i } = next
      const dir = `${here}m${i}`
      try {
        const text = broken(name, readFileSync(join(here, file), 'utf8'), from, to)
        cpSync(here, dir, { recursive: true })
        writeFileSync(join(dir, file), text)
        if (edit) writeFileSync(join(dir, 'tokens.test.ts'), edit(readFileSync(join(here, 'tokens.test.ts'), 'utf8')))
        const out = await run(dir)
        const why = out.match(/error: .{0,90}/g)?.slice(0, 1) ?? []
        const red = [...new Set([...out.matchAll(/^not ok \d+ - (.*)$/gm)].map(m => m[1]))]
        const ok = out.match(/^# pass (\d+)/m)?.[1]
        lines.push(`MUTATION ${String(i).padStart(2)} ${name}: ${ok} pass, ${red.length} red ${why}${red.slice(0, 4).map(r => `\n    MUTATION-RED ${i} ${r}`).join('')}`)
      } catch (error) {
        lines.push(`MUTATION ${String(i).padStart(2)} ${name}: NOT RUN ${String(error)}`)
      }
      rmSync(dir, { recursive: true, force: true })
    }
  }))
  assert.fail(`\n${lines.toSorted().join('\n')}`)
})
