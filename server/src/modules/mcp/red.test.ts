import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const M = new URL('../', import.meta.url)
const F = 'mcp/kinds/factory.ts'
const R = 'factory/actions/read.ts'
const U = 'mcp/kinds/runs.ts'
const W = 'mcp/kinds/waiting.ts'
const [tf, tc, tr, tw, ts] = ['mcp/kinds/factory.test.ts', 'mcp/kinds/cases.test.ts', 'mcp/kinds/runs.test.ts', 'mcp/kinds/waiting.test.ts', 'mcp/served.test.ts']
const CASES: [string, string, string, string, string, string][] = [
  ['1 version of an attempt is always the same', R, 'results: attempt.evidence && contentMark([attempt.evidence, verdicts])', "results: 'first'", ts, 'while it was building|until the commit'],
  ['2 page text only in content', F, 'characters, text, ...(next', 'characters, ...(next', tf, 'a patch of plain'],
  ['3a order gives its text', R, 'outside: found.outside, hasSteps: tellsSteps(found.data)', 'outside: found.outside, hasSteps: false', tc, 'made with the steps'],
  ['3b attempt and review give theirs', R, 'order: order.key, hasSteps: tellsSteps(order)', 'order: order.key, hasSteps: false', tc, 'made with the steps'],
  ['3c run of such an attempt', 'factory/caseWords.ts', 'if (orders.size)', 'if (orders.size < 0)', tc, 'made with the steps'],
  ['3d find tells held words', U, '(held.has(sessionId) && runId !== asked.words.trim() ? [] : inText)', 'inText', tc, 'find tells nothing'],
  ['3e patch pages of a held attempt', F, 'patch: hasSteps ? null : evidence?.patch ?? null', 'patch: evidence?.patch ?? null', tc, 'made with the steps'],
  ['4 no index', 'workspace/migrations/010_factory_changes.sql', readFileSync(new URL('workspace/migrations/010_factory_changes.sql', M), 'utf8'), 'select 1;\n', 'workspace/lastChanges.test.ts', 'last change'],
  ['5a newest 50 chats only', U, 'chats.flatMap(({ sessionId, titleFrom', 'chats.slice(-50).flatMap(({ sessionId, titleFrom', tr, 'by project and status'],
  ['5b one word is enough', U, ']).size === words', ']).size > 0', tr, 'by project and status'],
  ['5c runs have no project', U, 'place !== null && projects.has(place) ? place : null', 'null', tr, 'by project and status'],
  ['6a a cut answer counts', 'mcp/call.ts', 'if (made.isWhole) await', 'await', ts, 'cut by its size'],
  ['6b a text that could not be opened counts', F, 'sent && !notes &&', 'sent && (notes || true) &&', ts, 'could not be opened'],
  ['6c each piece starts at 0', 'mcp/kinds/pieces.ts', 'starts: placed(start)', 'starts: 0', ts, 'only the later pieces'],
  ['6d find gives a title that is not open', U, 'const isTitled = !!titleFrom && open.has(titleFrom)', 'const isTitled = !!titleFrom', tr, 'began in another project'],
  ['6e read gives a title that is not open', U, 'const isTitled = !!chat?.titleFrom && (await inScope(scope, [chat.titleFrom])).length > 0', 'const isTitled = !!chat', tr, 'began in another project'],
  ['6f gaps between pages count', 'mcp/served.ts', 'if (starts <= end) end', 'if (starts >= 0) end', ts, 'each of its pages'],
  ['6g rows of an ended connection stay', 'mcp/served.ts', 'if (!(await grants.look(tx, connection))) await', 'if (tx === null) await', ts, 'forgotten after 24'],
  ['6h archived is found unasked', F, '(asked.archived || !row.isArchived) &&', '', tf, 'archived record'],
  ['6i links ignore the scope', F, 'const open = await openIn(scope, kind, await reads.list(tx, actor, kind, ids))', 'const open = await reads.list(tx, actor, kind, ids)', tf, 'connection of one project'],
  ['6j waiting ignores the scope', W, 'await scope.keep(all.filter(need => !chatsClosed || !isOfChat(need)), namedBy)', '(void namedBy, all.filter(need => !chatsClosed || !isOfChat(need)))', tw, 'inside the scope'],
  ['7a unreadable is a fault', F, 'if (!isClosed(error) && !isUnreadable(error)) throw', 'if (!isClosed(error) && (isUnreadable(error) || true)) throw', tf, 'can’t be read'],
  ['7b parts are not looked at', R, 'requireReadable({ ...found.data })', 'void requireReadable', tf, 'can’t be read'],
  ['8a blocker of another project is named', R, '(open.has(one.id) ? one : { ...one, key: null, ended: false })', '(open.has(one.id) ? one : one)', tf, 'names no order'],
  ['8b block of another project stays', F, 'if (links.every(link => open.has(nameOf(link))))', 'if (links.length >= 0)', tf, 'issue of another project'],
  ['8c a text without its block counts', F, '!text.isWhole && LINKED', "text.isWhole && ''", tf, 'issue of another project'],
  ['9 id of a criterion outside the marks', F, 'line: lineOf(`Criterion ${at + 1}`', 'line: lineOf(`Criterion ${at + 1} ${id}`', tf, 'id of a criterion'],
  ['10 cursor past the end', 'mcp/kinds/pieces.ts', ' || Number(offset) >= part.text.length', '', tf, 'past the end'],
  ['M1 stored mark', 'factory/origins.ts', "data['outside'] === true || SIGNS.some(sign => !!data[sign]) || ", '', tf, 'text of the person'],
  ['M2 accepted suggestion', 'factory/origins.ts', "if (of && idsIn(changes)", 'if (of && !of && idsIn(changes)', tf, 'text of the person'],
  ['M3 feedback', 'factory/origins.ts', "for (const id of [...idsIn(data?.['requirements']), ...idsIn(data?.['workOrders'])]) known.add(id)", 'void data', tf, 'came from feedback'],
  ['M4 note of an agent', F, 'review.note, !!review.agent)', 'review.note, false)', tf, 'text of the person'],
  ['M5 everything marked', R, '(await othersWords(records, tx, accountId))(id, { ...found.data }) }', 'true }', tf, 'text of the person'],
  ['W1 assignee me', W, "asked.assignee === 'me' ? null : asked.assignee", 'asked.assignee', tw, 'assignee me'],
  ['W2 question of a chat', W, 'all.filter(need => !chatsClosed || !isOfChat(need))', 'all.filter(need => !chatsClosed || !isOfChat(need) || true)', tw, 'other chats'],
  ['W3 ids of a chat', W, 'run && !chatsClosed &&', 'run &&', tw, 'other chats'],
]

test('each rule alone, with pdf', { timeout: 1_500_000 }, () => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const green: string[] = []
  for (const [name, file, from, to, tests, pattern] of CASES) {
    const at = new URL(file, M)
    const before = readFileSync(at, 'utf8')
    assert.equal(before.split(from).length, 2, name)
    writeFileSync(at, before.replace(from, () => to))
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', `--test-name-pattern=${pattern}`, new URL(tests, M).pathname], { env, encoding: 'utf8' })
    writeFileSync(at, before)
    const out = `${stdout}${stderr}`
    const why = /(?:AssertionError|Error)[^\n]*(?:\n[^\n]*){0,6}/.exec(out)?.[0].replace(/\s+/g, ' ').slice(0, 200)
    process.stdout.write(`RED? ${name}: ${status === 0 ? 'GREEN' : 'red'} | ${[...new Set([...out.matchAll(/✖ ([^\n]*?) \(/g)].map(m => m[1]))].join(' ; ').slice(0, 200)} | ${why}\n`)
    if (status === 0) green.push(name)
  }
  assert.deepEqual(green, [])
})
