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
  const table = (cells: [string, string | null][]): Block => ({ id: 'T', type: 'table', rows: [['Việc', 'Link'], cells.map(([text]) => text)], cellHtml: [[null, null], cells.map(([, html]) => html)] })
  const link: [string, string] = ['bản đồ', '<a href="https://a.b/?q=x|y">bản đồ</a>']
  for (const [name, first] of [['bold ends with a space', ['Giá sau', '<b>Giá </b>sau']], ['bold in the middle of a word', ['Giátiền,x', '<b>Giá</b>tiền<b>,</b>x']], ['bold and italic', ['Giá sau', '<b>Giá</b> <i>sau</i>']], ['plain', ['Giá', null]]] as [string, [string, string | null]][]) {
    await run(`TABLE beside ${name}`, [para('A', 'Một'), table([first, link])], { edits: [{ find: 'Một', replace: 'Hai' }] })
  }
  const pic = { id: 'P', type: 'picture', file: 'f', alt: '', width: 3, height: 4 } as Block
  await run('hidden after a picture and a changed table', [para('A', 'Một'), pic, table([['x', null], ['y', null]]), shut('S'), para('B', 'Cuối')], { edits: [{ find: '| x |', replace: '| z |' }] })
  await run('hidden between two changed', [para('A', 'Một'), shut('S'), para('B', 'Hai'), shut('S2'), para('C', 'Ba')], { edits: [{ find: 'Một', replace: 'Một!' }, { find: 'Hai', replace: 'Hai!' }, { find: 'Ba', replace: 'Ba!' }] })
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
