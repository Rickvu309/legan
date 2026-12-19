import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { item, whole } from './fixtures/look.mjs'
import { LOOK_FORMAT } from './core/look-text.mjs'
import { pairLooks, run } from './look.mjs'

const lookOf = (name, fields = {}) => ({ format: LOOK_FORMAT, role: 'button', name, target: whole({ x: 1234, y: 16, ...fields }), neighbours: [{ role: 'button', name: 'Filter', side: 'before', ...item({ x: 1200, y: 16 }) }], children: [] })

const io = () => {
  const out = []
  const err = []
  return { out: line => out.push(line), err: line => err.push(line), text: () => out.join('\n'), errors: () => err.join('\n') }
}

const save = (dir, file, look) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, file), JSON.stringify(look))
  return join(dir, file)
}

test('one saved look prints again as text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-look-cli-'))
  const file = save(dir, '04-look-button-Save.look.json', lookOf('Save'))
  const said = io()
  assert.equal(await run([file], said), 0)
  assert.match(said.text(), /^look button "Save"\n/)
  assert.match(said.text(), /^font {6}Inter Variable, 12 --text-xs/m)
})

test('two saved looks print only what differs, and exit 1 when something does', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-look-cli-'))
  const light = save(dir, 'light.look.json', lookOf('Save'))
  const dark = lookOf('Save', { colour: '#e3e4e6' })
  dark.target.theme = 'dark'
  dark.target.tokens = { ...dark.target.tokens, '--body': { value: '#e3e4e6' } }
  const darkFile = save(dir, 'dark.look.json', dark)
  const said = io()
  assert.equal(await run([light, darkFile], said), 1)
  assert.match(said.text(), /^compare button "Save": A light\.look\.json, B dark\.look\.json$/m)
  assert.match(said.text(), /^view\n {2}A 1440×900 light\n {2}B 1440×900 dark$/m)
  assert.match(said.text(), /^colour\n {2}A text #5c5c5e --muted on #f9f9fa --panel; contrast 6\.34:1 AA\n {2}B text #e3e4e6 --body on #f9f9fa --panel; contrast 1\.\d+:1 fails AA$/m)
  assert.doesNotMatch(said.text(), /^box$/m)
  const again = io()
  assert.equal(await run([light, light], again), 0)
  assert.match(again.text(), /no difference in \d+ facts/)
})

test('two evidence folders pair the looks of the same control in step order', async () => {
  const root = mkdtempSync(join(tmpdir(), 'legan-look-cli-'))
  save(join(root, 'before'), '03-look-button-Save.look.json', lookOf('Save'))
  save(join(root, 'before'), '05-look-button-Cancel.look.json', lookOf('Cancel'))
  save(join(root, 'after'), '03-look-button-Save.look.json', lookOf('Save', { height: 30 }))
  save(join(root, 'after'), '06-look-button-Delete.look.json', lookOf('Delete'))
  const said = io()
  assert.equal(await run([join(root, 'before'), join(root, 'after')], said), 1)
  assert.match(said.text(), /^box\n {2}A 28×28 at 1234,16 \(\.btn\)\n {2}B 28×30 at 1234,16 \(\.btn\)$/m)
  assert.match(said.text(), /^looks with no partner: .*05-look-button-Cancel\.look\.json, .*06-look-button-Delete\.look\.json$/m)
  assert.match(said.text(), /^1 pair compared, 1 differ$/m)
  const pairs = pairLooks([{ file: 'a1', look: lookOf('Save') }, { file: 'a2', look: lookOf('Save') }], [{ file: 'b1', look: lookOf('Save') }])
  assert.deepEqual(pairs.pairs.map(([a, b]) => [a.file, b.file]), [['a1', 'b1']])
  assert.deepEqual(pairs.alone, ['a2'])
})

test('a missing file, a file that is not a look, or no arguments is a setup problem', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-look-cli-'))
  const notLook = save(dir, 'steps.json', [{ step: 'go /inbox' }])
  for (const argv of [[], [join(dir, 'nothing.look.json')], [notLook], ['a', 'b', 'c']]) {
    const said = io()
    assert.equal(await run(argv, said), 2, argv.join(' '))
  }
  const help = io()
  assert.equal(await run(['--help'], help), 0)
  assert.match(help.text(), /^Usage:/)
})
