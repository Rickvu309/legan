import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { p, setup, SLIDES } from './testing/documents.ts'

for (const [kind, file, called, data] of [
  ['document', 'report.md', 'the document', { body: [p('b1', 'Ngân sách là 12.400.000 đ, lãi 4,5 %.')] }],
  ['deck', 'deck.json', 'the slides', { kind: 'deck', slides: SLIDES }],
] as const) {
  test(`asked for an earlier version of a ${kind}, Legan knows that it is not here and where the person can restore it`, async () => {
    const s = await setup()
    const browser = await testSignIn(s.app, s.platform)
    const runner = s.runner(await s.pair(browser.accountId))
    await s.newDocument(browser, 'plan', { title: 'Kế hoạch tháng 1', ...data })
    await s.ask(browser, 'plan', { message: 'Đưa lại bản đầu tiên' })
    const { prompt, inputs } = await runner.claim()
    assert.ok(inputs.some(({ path }) => path === file))
    const rules = prompt.split('\n').filter(line => line.includes('Version history'))
    assert.equal(rules.length, 1)
    assert.ok(rules[0]!.startsWith(`Earlier versions of ${called} are not in this folder.`))
    assert.ok(rules[0]!.includes(`do not try to rebuild it in ${file}`) && rules[0]!.includes('from Version history in Document options'))
  })
}
