import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beforeOpenId, withoutDocumentIds } from './documentIds.ts'
import { chat, CLAUDE } from './testing/chat.ts'

const RULES = 'doc-adss7zcu88o0n4'
const PRICES = 'doc-b1c2d3e4f5g6h7'
const DECK = 'deck-run_01KD3M9Q2W8E4R6T0Y7V5B1N3C'
const SHUT = 'doc-shut7zcu88o0n4'
const TITLES = new Map([[RULES, 'Office rules'], [PRICES, 'Price list'], [DECK, 'Board deck (Q4)'], [SHUT, null], ['doc-1', 'Memo'], ['doc-1-b', 'Memo B'], ['doc-2', 'An'], ['doc-3', 'Rules'], ['doc-4', 'Rules'], ['doc-5', 'Hợp đồng (2026)']])

for (const [written, shown] of [
  [`In your document Office rules (${RULES}), I would cut Rule 3.`, 'In your document Office rules, I would cut Rule 3.'],
  [`I would cut Rule 3 in ${RULES}.`, 'I would cut Rule 3 in Office rules.'],
  [`I would cut Rule 3 (${RULES}).`, 'I would cut Rule 3 (Office rules).'],
  [`${RULES} Office rules: cut Rule 3.`, 'Office rules: cut Rule 3.'],
  [`- (${RULES}) Office rules\n- **Price list** (id: \`${PRICES}\`)`, '- Office rules\n- **Price list**'],
  [`- ${RULES}: “Office rules”\n- “Price list” – ${PRICES}`, '- “Office rules”\n- “Price list”'],
  [`Office rules (ISS-1, ${RULES}) and Price list (${PRICES}, updated today)`, 'Office rules (ISS-1) and Price list (updated today)'],
  [`Both (${RULES} and ${PRICES}) say eight.`, 'Both (Office rules, Price list) say eight.'],
  [`(${RULES}) says eight.`, 'Office rules says eight.'],
  [`See [Office rules](${RULES}) and [this](/document/${PRICES}).`, 'See Office rules and this.'],
  [`Look at \`${DECK}\` first.`, 'Look at Board deck (Q4) first.'],
  [`${SHUT} says eight. ${SHUT} says nine in ${SHUT}.`, 'A document says eight. A document says nine in a document.'],
  [`The salaries (${SHUT}) and the document ${SHUT} stay.`, 'The salaries and the document stay.'],
  [`Tôi sẽ sửa một điều trong ${SHUT}.`, 'Tôi sẽ sửa một điều trong một tài liệu.'],
  ['_doc-1_ and __doc-1-b__', '_Memo_ and __Memo B__'],
  ['It is longer than doc-2 is', 'It is longer than An is'],
  ['doc-3, doc-4 stay', 'Rules, Rules stay'],
  ['Hợp đồng (2026) (doc-5) có 3 trang.', 'Hợp đồng (2026) có 3 trang.'],
  ['Hợp đồng (2026) (doc-5).', 'Hợp đồng (2026).'],
  ['Memo (ISS-1) (doc-1) is long', 'Memo (ISS-1) is long'],
  [`The salaries (ISS-1) (${SHUT}) stay`, 'The salaries (ISS-1) stay'],
  ['- [ ] (doc-1) Memo', '- [ ] Memo'],
  ['- Hợp đồng (2026) (id: doc-5): 3 trang', '- Hợp đồng (2026): 3 trang'],
  ['Both of them (doc-1) (doc-3) stay', 'Both of them (Memo) (Rules) stay'],
  ['(document id doc-1) and the first (mã tài liệu doc-1-b)', 'Memo and the first (Memo B)'],
  [`I would cut Rule 2 from ${RULES} ("Office rules").`, 'I would cut Rule 2 from Office rules.'],
  [`Rule 2 of ${DECK} (**Board deck (Q4)**) and ${PRICES} (the old one)`, 'Rule 2 of Board deck (Q4) and Price list (the old one)'],
  ['doc-1, doc-1-b and ISS-1-doc-1', 'Memo, Memo B and ISS-1-doc-1'],
  [`Open https://legan.app/document/${RULES} to see it.`, `Open https://legan.app/document/${RULES} to see it.`],
  ['A doc-level rule in ISS-1 (ABC-2), - [ ] todo (or not)', 'A doc-level rule in ISS-1 (ABC-2), - [ ] todo (or not)'],
] as const) test(`a person sees “${shown.split('\n')[0]}” for “${written.split('\n')[0]}”`, () => {
  assert.equal(withoutDocumentIds(written, TITLES), shown)
  assert.equal(withoutDocumentIds(shown, TITLES), shown)
})

test('ids of closed documents do not decide the language, and a very long line is read at once', () => {
  assert.equal(withoutDocumentIds(`Tôi sửa ${SHUT} và xóa ${SHUT}.`, TITLES), 'Tôi sửa một tài liệu và xóa một tài liệu.')
  const began = performance.now()
  for (const part of ['a', 'a.', 'a+', ' ', '(doc-', 'doc-', '(', '(id ', 'doc-1 ("Memo']) for (const text of [`${part.repeat(50_000)} doc-1`, `${part.repeat(50_000)})`, `(${part.repeat(50_000)}) doc-1`, `(${part.repeat(50_000)} doc-1)`]) beforeOpenId(withoutDocumentIds(text, TITLES))
  assert.ok(performance.now() - began < 2000)
})

test('while an answer is written, an id is held back until it is whole, wherever the text stops', () => {
  const written = `In Office rules (ISS-1, ${RULES}), I would cut Rule 3 of ${PRICES} and stop.`
  for (let at = 0; at <= written.length; at++) {
    const shown = withoutDocumentIds(beforeOpenId(written.slice(0, at)), TITLES)
    assert.doesNotMatch(shown, /doc-/, written.slice(0, at))
  }
  for (const inside of [RULES, `id: ${RULES}`, `mã tài liệu ${RULES}`, `\`${DECK}\``, `/document/${RULES}`]) {
    const line = `In Office rules (${inside}`
    for (let at = line.indexOf('('); at <= line.length; at++) assert.equal(withoutDocumentIds(beforeOpenId(line.slice(0, at)), TITLES), at === line.indexOf('(') ? 'In Office rules ' : 'In Office rules', line.slice(0, at))
  }
  for (const plain of ['Rule 3 (the first', 'Rule 3 (both, ', 'Rule 3 (decided', 'Rule 3 (ISS-1', 'Rule 3 (old)', '- [x] d']) assert.equal(beforeOpenId(plain), plain)
  assert.equal(beforeOpenId('I would cut'), 'I would cut')
})

test('every document that a line names is recorded as it was written, also more than three', async t => {
  const c = await chat(t, { ownRuns: true })
  const computer = await c.computer('Office Mac', [CLAUDE], '1.0.0')
  const ids = ['a', 'b', 'c', 'd'].map(letter => `doc-${letter}-1`)
  for (const id of ids) await c.records.mutate(c.accountId, 'browser', [{ mutationId: id, op: 'put', collection: 'documents', id, data: { title: `Rules ${id.at(4)?.toUpperCase()}`, issue: null, owner: null, body: [] } }])
  await c.write('Look at my rules')
  c.at(1000)
  await c.handle.look()
  const [run] = await computer.poll()
  assert.ok(run)
  await computer.report(run, [{ type: 'started' }, { type: 'done', text: `Cut one rule in ${ids.join(', ')}.`, files: [] }])
  assert.deepEqual(await c.said(), ['Cut one rule in Rules A, Rules B, Rules C, Rules D.'])
  const { rows } = await c.db.query<{ text: string; behind: string[] }>("select text, content->'behind' as behind from bot_entries where account_id = $1 and author = 'legan'", [c.accountId])
  assert.deepEqual(rows.map(({ text, behind }) => [text, behind.toSorted()]), [[`Cut one rule in ${ids.join(', ')}.`, ids]])
})
