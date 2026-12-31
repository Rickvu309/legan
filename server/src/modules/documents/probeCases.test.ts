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
  const t = (id: string, href: string): Block => ({ id, type: 'table', rows: [['Việc', 'Link'], ['Gọi', 'bản đồ']], cellHtml: [[null, null], [null, `<a href="${href}">bản đồ</a>`]] })
  for (const href of ['https://a.b/?q=x|y', 'https://a.b/\\d', 'https://a.b/x*y*z', 'https://a.b/(x|y)', 'https://a.b/a%7Cb', 'https://a.b/a_b_c?x=&lt;1&gt;|2']) {
    await run(`table link ${href}, a word elsewhere`, [para('A', 'Một'), t('T', href)], { edits: [{ find: 'Một', replace: 'Hai' }] })
    await run(`paragraph link ${href}, a word elsewhere`, [para('A', 'Một'), { id: 'L', type: 'p', text: 'bản đồ', html: `<a href="${href}">bản đồ</a>` }], { edits: [{ find: 'Một', replace: 'Hai' }] })
  }
  const cell = (id: string, text: string, html?: string): Block => ({ id, type: 'table', rows: [['H'], [text]], ...(html && { cellHtml: [[null], [html]] }) })
  await run('table code with a pipe', [para('A', 'Một'), cell('T', 'a | b', '<code>a | b</code>')], { edits: [{ find: 'Một', replace: 'Hai' }] })
  await run('table code with an escaped pipe', [para('A', 'Một'), cell('T', 'a \\| b', '<code>a \\| b</code>')], { edits: [{ find: 'Một', replace: 'Hai' }] })
  await run('table text with an escaped pipe', [para('A', 'Một'), cell('T', 'a \\| b')], { edits: [{ find: 'Một', replace: 'Hai' }] })
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
