import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const SERVER = join(import.meta.dirname, '../../../..')
const D = 'src/modules/documents/'
const T = 'src/modules/mcp/tools/documents.ts'
const MUTANTS: [name: string, file: string, from: string, to: string][] = [
  ['none', T, '', ''],
  ['no keepsAll', `${D}agentWrites.ts`, 'if (seen) keepsAll(read.body, seen)', ''],
  ['no withUnseen', `${D}agentWrites.ts`, 'seen ? withUnseen(read.body, seen) : read.body', 'read.body'],
  ['no rev check in change', `${D}agentWrites.ts`, 'if (doc.rev !== read.rev) throw moved(doc.rev, read.rev)', ''],
  ['no rev check in open', `${D}agentWrites.ts`, 'if (doc.rev !== revision) throw moved(doc.rev, revision)', ''],
  ['no writer check', `${D}agentWrites.ts`, "await store.requireWriter(tx, reader, read.id, 'write')", ''],
  ['no document lock', T, 'await forAgents.hold(tx, reader, known)', ''],
  ['not kept', `${D}agentWrites.ts`, "title, kept: true, outside: true })\n      if", "title, outside: true })\n      if"],
  ['not outside', `${D}agentWrites.ts`, "title, kept: true, outside: true })\n      if", "title, kept: true })\n      if"],
  ['version of create not outside', `${D}agentWrites.ts`, 'content, kept: true, outside: true })\n      return', 'content, kept: true, outside: false })\n      return'],
  ['wasOutside forgotten', `${D}agentWrites.ts`, 'outside: wasOutside }', 'outside: false }'],
  ['no agent in allowWeb', `${D}store.ts`, " || version.agent)", ')'],
  ['no startsAnew', `${D}markdownText.ts`, 'startsAnew(block, at) ? block : ', ''],
  ['no charts', `${D}agentWrites.ts`, "account: workspace }, true)", "account: workspace }, false)"],
  ['no EMPTY', `${D}agentWrites.ts`, 'next.length ? next : EMPTY', 'next'],
  ['links not asked', `${D}agentWrites.ts`, "links: { issues: refs('issue'), documents: refs('doc') } }\n    },\n\n    hold", "links: { issues: [], documents: [] } }\n    },\n\n    hold"],
  ['no parse of what is shown', `${D}agentWrites.ts`, 'if (!parseDocumentBody(previous).ok)', 'if (false)'],
  ['draft flag', `${D}agentWrites.ts`, "draft: scope.visibility === 'Only you'", 'draft: false'],
  ['person of the team ignored', `${D}visibility.ts`, 'person !== undefined && Array.isArray(members) ? members.includes(person) : ', ''],
  ['unseen in front', `${D}agentWrites.ts`, "else if (left.has(block.id)) last = block.id", ''],
  ['id of an unseen block taken', `${D}agentWrites.ts`, 'if (!unseen.has(block.id)) return block', 'if (block) return block'],
  ['old version agent cleared on replace', `${D}versions.ts`, 'used_web = $20, agent = $21', 'used_web = $20, agent = coalesce($21, agent)'],
  ['scope not asked before open', T, "await scope.require({ documents: [known] })\n        return forAgents.open", 'return forAgents.open'],
]

test('mutants', { timeout: 1_700_000 }, () => {
  const out: string[] = []
  for (const [name, file, from, to] of MUTANTS) {
    const path = join(SERVER, file)
    const was = readFileSync(path, 'utf8')
    if (from && was.split(from).length !== 2) { out.push(`${name}: NOT APPLIED (${was.split(from).length - 1})`); continue }
    writeFileSync(path, from ? was.replace(from, () => to) : was)
    const { NODE_TEST_CONTEXT: _context, ...env } = process.env
    const ran = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'src/modules/documents/agentWrites.test.ts', T.replace('.ts', '.test.ts')], { cwd: SERVER, env, encoding: 'utf8', timeout: 240_000 })
    writeFileSync(path, was)
    const red = [...ran.stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(m => (m[1] ?? '').slice(0, 70))
    out.push(`${name}: ${ran.status === 0 ? 'ALL GREEN' : `red ${red.length}: ${red.slice(0, 3).join(' / ')}`}`)
  }
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
