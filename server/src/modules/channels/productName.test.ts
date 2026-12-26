import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parseSync, Visitor } from 'oxc-parser'
import { setup, signIn } from './testing/support.ts'

function literalsOf(file: string, source: string): string[] {
  const said: string[] = []
  const { program, errors } = parseSync(file, source)
  assert.deepEqual(errors, [])
  new Visitor({
    Literal: node => { if (typeof node.value === 'string') said.push(node.value) },
    TemplateElement: node => { said.push(node.value.cooked ?? node.value.raw) },
  }).visit(program)
  return said
}

test('no text by mail or Telegram calls the product Task, and email that is off is only called Email', async t => {
  assert.deepEqual(literalsOf('a.ts', 'type Task = 1; `a ${b ? `Task ${Task}` : \'its Task\'} c`').filter(text => /\bTask\b/.test(text)), ['Task ', 'its Task'])
  const files = globSync('**/*.ts', { cwd: import.meta.dirname }).filter(file => !/\.test\.ts$|^testing\//.test(file))
  const said = files.flatMap(file => literalsOf(file, readFileSync(`${import.meta.dirname}/${file}`, 'utf8')).map(text => `${file}: ${text}`))
  assert.ok(said.some(text => text.startsWith('telegram/say.ts: Linked. Send a message here')))
  assert.deepEqual(said.filter(text => /\bTask\b/.test(text)), [])

  const s = await setup(t, { email: false })
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  await assert.rejects(s.handle.addSender(accountId, 'mai@khachhang.vn'), { message: 'Email isn’t available yet.' })
})
