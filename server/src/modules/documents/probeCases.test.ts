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
  void same; void red; void shut
  const nfd = 'Ảnh kho hàng'.normalize('NFD')
  await run('picture with decomposed words, unchanged', [para('A', 'Một'), { id: 'P', type: 'picture', file: 'f', alt: nfd, width: 3, height: 4 }], same)
  await run('picture with decomposed words, a word elsewhere', [para('A', 'Một'), { id: 'P', type: 'picture', file: 'f', alt: nfd, width: 3, height: 4 }], { edits: [{ find: 'Một', replace: 'Hai' }] })
  await run('picture with composed words, a word elsewhere', [para('A', 'Một'), { id: 'P', type: 'picture', file: 'f', alt: nfd.normalize('NFC'), width: 3, height: 4 }], { edits: [{ find: 'Một', replace: 'Hai' }] })
  await run('step after a hidden link', [{ id: 'a', type: 'ol', text: 'Một' }, shut('S'), { id: 'b', type: 'ol', start: 35, text: 'Ba lăm' }], { edits: [{ find: 'lăm', replace: 'mươi lăm' }] })
  await run('steps numbered on after a hidden link', [{ id: 'a', type: 'ol', text: 'Một' }, shut('S'), { id: 'b', type: 'ol', start: 2, text: 'Hai' }, { id: 'c', type: 'ol', text: 'Ba' }], { edits: [{ find: 'Hai', replace: 'Hai rưỡi' }] })
  await run('bold line that begins with spaces, a word elsewhere', [para('A', 'Một'), { id: 'L', type: 'p', text: 'Mục:\n   thụt vào nhé', html: '<b>Mục:\n   thụt </b>vào nhé' }], { edits: [{ find: 'Một', replace: 'Hai' }] })
  await run('plain line that begins with spaces, a word elsewhere', [para('A', 'Một'), para('L', 'Mục:\n   thụt vào')], { edits: [{ find: 'Một', replace: 'Hai' }] })
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
