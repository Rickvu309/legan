import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { para } from './fixtures.testkit.ts'
import { markdownOf } from './markdownText.ts'
import type { Block, DocumentBody } from './model.ts'
import { setup } from './testing/documents.ts'

const red = (id: string, text: string): Block => ({ id, type: 'p', text, html: `<span style="color:red">${text}</span>` })
const shut = (id: string): Block => ({ id, type: 'issue', ref: `SHUT-${id}` })

test('cases', async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const reader = { workspace: browser.accountId, person: browser.accountId }
  const { forAgents } = s.documents
  const out: string[] = []
  let n = 0
  const run = async (name: string, body: DocumentBody, asked: { text?: string; edits?: { find: string; replace: string }[] } | ((text: string) => { text: string })) => {
    const id = `d${++n}`
    await s.newDocument(browser, id, { title: 'T', body })
    const { rev } = await s.doc(browser.accountId, id)
    try {
      const seen = await s.platform.db.tx(tx => forAgents.open(tx, reader, id, rev, async links => links.filter(({ ref }) => !/shut/i.test(ref))))
      const text = (await markdownOf(reader.workspace, [seen.shown])).join('')
      const draft = await forAgents.draft(reader, seen, typeof asked === 'function' ? asked(text) : asked)
      const saved = await s.platform.db.tx(async tx => { await forAgents.hold(tx, reader, id); return forAgents.change(tx, reader, { id: 'g', name: 'Codex' }, seen, draft) })
      out.push(`${name}: ${saved.change} read=${JSON.stringify(text)}\n   ${JSON.stringify((await s.doc(browser.accountId, id)).data['body'])}`)
    } catch (error) { out.push(`${name}: THREW ${String(error)}`) }
  }
  const same = (text: string) => ({ text })
  await run('empty body, unchanged', [], same)
  await run('twins: first of two changed, second is red', [para('A', 'Tổng'), para('M', 'Giữa'), red('B', 'Tổng')], { edits: [{ find: 'Tổng\n\nGiữa', replace: 'Tổng cộng\n\nGiữa' }] })
  await run('twins: first of two removed, second is red', [para('A', 'Tổng'), para('M', 'Giữa'), red('B', 'Tổng')], { edits: [{ find: 'Tổng\n\nGiữa', replace: 'Giữa' }] })
  await run('twins plain: first changed', [para('A', 'Tổng'), para('M', 'Giữa'), para('B', 'Tổng')], { edits: [{ find: 'Tổng\n\nGiữa', replace: 'Tổng cộng\n\nGiữa' }] })
  await run('a red one is rewritten and moved', [para('A', 'Một'), red('R', 'Đỏ'), para('C', 'Ba')], { text: 'Một\n\nBa\n\nĐỏ hơn' })
  await run('a red one joined into its neighbour', [para('A', 'Một'), red('R', 'Đỏ'), para('C', 'Ba')], { edits: [{ find: 'Một\n\nĐỏ', replace: 'Một Đỏ' }] })
  await run('hidden after the changed one', [para('A', 'Xem issue này:'), shut('S'), para('B', 'Hết')], { edits: [{ find: 'này', replace: 'sau' }] })
  await run('hidden after the changed one, further down', [para('O', 'Đầu'), para('A', 'Xem issue này:'), shut('S'), para('B', 'Hết')], { edits: [{ find: 'này', replace: 'sau' }] })
  await run('hidden after a heading that is renamed', [{ id: 'H1', type: 'h', text: 'Việc của Ann' }, shut('S1'), shut('S2'), { id: 'H2', type: 'h', text: 'Việc của Bình' }, shut('S3')], { edits: [{ find: 'Bình', replace: 'Cúc' }] })
  await run('hidden after a heading, all rewritten one by one', [{ id: 'H1', type: 'h', text: 'Việc của Ann' }, shut('S1'), { id: 'H2', type: 'h', text: 'Việc của Bình' }, shut('S3')], { edits: [{ find: 'Ann', replace: 'An' }, { find: 'Bình', replace: 'Cúc' }] })
  await run('hidden in the middle of a list of twins', [{ id: 'l1', type: 'li', text: 'x' }, shut('S'), { id: 'l2', type: 'li', text: 'x' }], { edits: [{ find: '- x\n- x', replace: '- x\n- x\n- y' }] })
  await run('html of the page with other words than text', [{ id: 'A', type: 'p', text: 'Một hai', html: '<b>Một</b> ba' }], { edits: [{ find: 'hai', replace: 'bốn' }] })
  await run('agent text: rule, footnote, image, nested, details, comment', [para('A', 'Một')], { text: 'Một\n\n---\n\n![Sơ đồ](https://a.b/c.png)\n\n- a\n  - b\n\n<details><summary>S</summary>D</details>\n\n<!-- giữ -->\n\nxem [t](legan:issue/OPEN-1) nhé[^1]\n\n[^1]: chú' })
  await run('picture words in a persons text', [para('A', '[Picture: Kho]'), { id: 'c', type: 'code', text: '[Picture: Kho]' }, { id: 'P', type: 'picture', file: 'f', alt: 'Kho', width: 3, height: 4 }], { edits: [{ find: '```\n[Picture', replace: '```\nx [Picture' }] })
  await run('invalid block in the document', [para('A', 'Một'), { id: 'z', type: 'future', text: 'x' } as unknown as Block], { edits: [{ find: 'Một', replace: 'Hai' }] })
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
