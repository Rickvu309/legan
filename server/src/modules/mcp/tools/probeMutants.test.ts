import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const SERVER = join(import.meta.dirname, '../../../..')
const D = 'src/modules/documents/'
const T = 'src/modules/mcp/tools/documents.ts'
const MUTANTS: [name: string, file: string, from: string, to: string][] = [
  ['none', T, '', ''],
  ['first version of create not outside', `${D}agentWrites.ts`, "content, kept: true, outside: true })\n      return", "content, kept: true, outside: false })\n      return"],
  ['wasOutside forgotten in change', `${D}agentWrites.ts`, 'outside: wasOutside }', 'outside: false }'],
  ['wasOutside only of the document', `${D}agentWrites.ts`, '(seen.doc.outside || (await store.outside(workspace, seen.doc.content)))', 'seen.doc.outside'],
  ['no document lock', T, 'await forAgents.hold(tx, reader, known)', ''],
  ['no EMPTY', `${D}agentWrites.ts`, 'next.length || seen?.body.length === 0 ? next : EMPTY', 'next'],
  ['EMPTY always', `${D}agentWrites.ts`, 'next.length || seen?.body.length === 0 ? next : EMPTY', 'next.length ? next : EMPTY'],
  ['no parse of what is shown', `${D}agentWrites.ts`, 'if (!parseDocumentBody(previous).ok)', 'if (false)'],
  ['lost not refused', `${D}agentWrites.ts`, 'if (lost && read.body', 'if (false && lost && read.body'],
  ['lost refused always', `${D}agentWrites.ts`, 'if (lost && read.body.some(({ id }) => !known.has(id)))', 'if (lost)'],
  ['no withUnseen', `${D}agentWrites.ts`, 'seen ? withUnseen(read.body, seen) : read.body', 'read.body'],
  ['unseen: only equal ids give a place', `${D}unseen.ts`, '[...instead, ...same]', '[...same]'],
  ['unseen: id taken', `${D}unseen.ts`, 'if (!unseen.has(block.id)) return block', 'if (block) return block'],
  ['dropped not told', T, '...Object.fromEntries(dropped.map(kind => [`no_${kind}`, true]))', ''],
  ['alt not composed', `${D}pictureWords.ts`, "nfc(withoutControls(text))", 'withoutControls(text)'],
  ['start of a step kept from before', `${D}markdownText.ts`, 'startsAnew(block) ? block : ', ''],
  ['no rev check in change', `${D}agentWrites.ts`, 'if (doc.rev !== read.rev) throw moved(doc.rev, read.rev)', ''],
]

test('mutants', { timeout: 1_700_000 }, () => {
  const out: string[] = []
  for (const [name, file, from, to] of MUTANTS) {
    const path = join(SERVER, file)
    const was = readFileSync(path, 'utf8')
    if (from && was.split(from).length < 2) { out.push(`${name}: NOT APPLIED (${was.split(from).length - 1})`); continue }
    writeFileSync(path, from ? was.replaceAll(from, () => to) : was)
    const { NODE_TEST_CONTEXT: _context, ...env } = process.env
    const ran = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'src/modules/documents/agentWrites.test.ts', 'src/modules/documents/comesBack.test.ts', T.replace('.ts', '.test.ts')], { cwd: SERVER, env, encoding: 'utf8', timeout: 240_000 })
    writeFileSync(path, was)
    const red = [...ran.stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(m => (m[1] ?? '').slice(0, 70))
    out.push(`${name}: ${ran.status === 0 ? 'ALL GREEN' : `red ${red.length}: ${red.slice(0, 3).join(' / ')}`}`)
  }
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
