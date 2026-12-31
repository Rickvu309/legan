// @ts-nocheck
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { para } from './fixtures.testkit.ts'
import { markdownOf } from './markdownText.ts'
import { setup } from './testing/documents.ts'

const col = (id, text, colour = 'red', type = 'p') => ({ id, type, text, html: `<span style="color:${colour}">${text}</span>` })
const shut = id => ({ id, type: 'issue', ref: `SHUT-${id}` })

test('cases', { timeout: 900_000 }, async () => {
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const reader = { workspace: browser.accountId, person: browser.accountId }
  const { forAgents } = s.documents
  const out = { push: (...l) => l.forEach(x => console.log(`CASE ${x}`)), join: () => '' }
  let n = 0
  const run = async (name, body, change, brief) => {
    const id = `d${++n}`
    await s.newDocument(browser, id, { title: 'T', body })
    const { rev } = await s.doc(browser.accountId, id)
    const parts = []; let last = performance.now(); const step = n => { parts.push(`${n} ${Math.round(performance.now() - last)}`); last = performance.now() }
    const began = performance.now()
    let text
    try {
      const seen = await s.platform.db.tx(tx => forAgents.open(tx, reader, id, rev, async links => links.filter(({ ref }) => !/shut/i.test(ref))))
      text = (await markdownOf(reader.workspace, [seen.shown])).join('')
      step('read')
      const asked = change(text)
      step('edit')
      const draft = await forAgents.draft(reader, seen, typeof asked === 'string' ? { text: asked } : asked)
      step('draft')
      const saved = await s.platform.db.tx(async tx => { await forAgents.hold(tx, reader, id); return forAgents.change(tx, reader, { id: 'g', name: 'Codex' }, seen, draft) })
      step('save')
      const now = (await s.doc(browser.accountId, id)).data.body
      const ms = Math.round(performance.now() - began)
      const lost = (set => body.filter(b => !set.has(JSON.stringify(b))))(new Set(now.map(b => JSON.stringify(b))))
      out.push(`${name}: ${saved.change} ${ms}ms [${parts}] dropped=${JSON.stringify(draft.dropped)} ` + (brief ? `was ${body.length} now ${now.length} gone ${lost.length} ${JSON.stringify(lost.slice(0, 3)).slice(0, 300)} ${brief(now, body)}` : `read=${JSON.stringify(text)}\n   ${JSON.stringify(now)}`))
    } catch (error) { out.push(`${name}: REFUSED ${Math.round(performance.now() - began)}ms ${String(error).slice(0, 400)}`) }
  }
  const one = (find, replace) => () => ({ edits: [{ find, replace }] })
  const kept = t => t
  const pic = alt => ({ id: 'P', type: 'picture', file: 'f', alt, width: 3, height: 4 })
  const nfd = 'Ảnh kho hàng'.normalize('NFD')
  await run('1a plain spaces after line break', [para('A', 'Một'), para('L', 'Mục:\n   thụt vào')], one('Một', 'Hai'))
  await run('1b bold', [para('A', 'Một'), { id: 'L', type: 'p', text: 'Mục:\n   thụt vào nhé', html: '<b>Mục:\n   thụt </b>vào nhé' }], one('Một', 'Hai'))
  await run('1c the block itself changes', [para('L', 'Mục:\n   thụt vào')], one('vào', 'ra'))
  const tab = { id: 'T', type: 'table', rows: [['H', 'K'], ['Giá sau', 'xem']], cellHtml: [[null, null], ['<b>Giá </b>sau', '<a href="https://a.b/?q=x|y">xem</a>']] }
  await run('2a table link with a bar, elsewhere', [para('A', 'Một'), tab], one('Một', 'Hai'))
  await run('2b in the table', [para('A', 'Một'), tab], t => t.replace('sau', 'trước'))
  const twins = [col('t1', 'Như nhau', 'blue'), col('t2', 'Như nhau')]
  await run('3a first of equals changed', twins, t => t.replace('Như nhau', 'Khác'))
  await run('3b plain first changed, red second', [para('t1', 'Như nhau'), col('t2', 'Như nhau')], t => t.replace('Như nhau', 'Khác'))
  await run('3c plain first deleted', [para('t1', 'Như nhau'), col('t2', 'Như nhau')], t => t.replace('Như nhau\n\n', ''))
  await run('3d plain second deleted by edits', [col('t1', 'Như nhau'), para('t2', 'Như nhau'), para('t3', 'Cuối')], () => ({ edits: [{ find: 'Như nhau\n\nCuối', replace: 'Cuối' }] }))
  await run('3e text put between equals', [para('t1', 'Như nhau'), col('t2', 'Như nhau')], t => t.replace('Như nhau\n', 'Như nhau\n\nGiữa\n'))
  await run('4a hidden after edited', [para('a', 'Một'), para('b', 'Hai'), shut('S'), para('c', 'Ba')], one('Hai', 'Hai rưỡi'))
  await run('4b two headings', [{ id: 'h1', type: 'h', level: 1, text: 'Đầu' }, shut('S'), { id: 'h2', type: 'h', level: 2, text: 'Sau' }, shut('U'), para('c', 'Ba')], () => ({ edits: [{ find: 'Đầu', replace: 'Đầu tiên' }, { find: 'Sau', replace: 'Sau đó' }] }))
  await run('4c whole new text', [para('a', 'Một'), shut('S'), para('b', 'Hai'), shut('U'), para('c', 'Ba')], () => 'X\n\nY\n\nZ\n\nV')
  await run('4d neighbour deleted', [para('a', 'Một'), para('b', 'Hai'), shut('S'), para('c', 'Ba')], t => t.replace('Hai\n\n', ''))
  await run('4e everything taken', [para('a', 'Một'), shut('S'), para('b', 'Hai')], () => '')
  await run('5a nfd unchanged', [para('A', 'Một'), pic(nfd)], kept)
  await run('5b nfd word elsewhere', [para('A', 'Một'), pic(nfd)], one('Một', 'Hai'))
  await run('6a start 35', [{ id: 'a', type: 'ol', text: 'Một' }, shut('S'), { id: 'b', type: 'ol', start: 35, text: 'Ba lăm' }], one('lăm', 'mươi lăm'))
  await run('6b start 2 then 3', [{ id: 'a', type: 'ol', text: 'Một' }, shut('S'), { id: 'b', type: 'ol', start: 2, text: 'Hai' }, { id: 'c', type: 'ol', text: 'Ba' }], one('Hai', 'Hai rưỡi'))
  await run('6c unchanged', [{ id: 'a', type: 'ol', text: 'Một' }, shut('S'), { id: 'b', type: 'ol', start: 2, text: 'Hai' }, { id: 'c', type: 'ol', text: 'Ba' }], kept)
  await run('8 red reworded and moved', [col('r', 'Lời đỏ ở đây'), para('b', 'Hai'), para('c', 'Ba')], () => 'Hai\n\nBa\n\nLời đỏ ở đó')
  await run('8b red reworded in place', [col('r', 'Lời đỏ ở đây'), para('b', 'Hai')], one('đây', 'đó'))
  await run('9a empty body', [], kept)
  await run('9b empty body, title only text', [], () => 'Chữ')
  await run('10 image rule note html', [para('a', 'Một')], t => `${t}\n![x](https://a.b/c.png)\n\n---\n\nChữ[^1]\n\n[^1]: chú thích\n\n<div>khối</div>\n\n<!-- c -->\n\n[l](javascript:alert)\n\n\`\`\`js\nx\n\`\`\``)
  await run('10b plain saves nothing dropped', [para('a', 'Một'), { id: 'c', type: 'code', text: 'x' }, tab], t => `${t}\nHai`)
  const tb = { id: 'T', type: 'table', rows: [['H', 'K'], ['a|b', 'c'], ['d', 'e']] }
  await run('bar in a cell decoded', [para('A', 'Một'), tb], t => t.replace(/&#124;|\\\|/g, '|'))
  await run('row with more cells', [para('A', 'Một'), tb], t => `${t.trimEnd()}\n| một | hai | BA |\n`)
  await run('space decoded, plain', [para('A', ' Một '), para('B', 'Hai')], t => t.replace(/&#32;/g, ' '))
  await run('space decoded, red', [{ id: 'A', type: 'p', text: ' Một ', html: ' <span style="color:red">Một</span> ' }, para('B', 'Hai')], t => t.replace(/&#32;/g, ' '))
  await run('space decoded, bold', [{ id: 'A', type: 'p', text: ' Một ', html: ' <b>Một</b> ' }, para('B', 'Hai')], t => t.replace(/&#32;/g, ' '))
  const colours = ['red', 'blue', 'green', 'orange', 'purple']
  const at = now => { const reds = now.filter(b => b.html); return `coloured ${reds.length}` }
  const inOrderOf = (now, body) => `${at(now)} order kept ${JSON.stringify(now.map(b => b.id).filter(i => body.some(b => b.id === i))) === JSON.stringify(body.map(b => b.id).filter(i => now.some(b => b.id === i)))}`
  const li = (k, make) => Array.from({ length: k }, (_, i) => make(i))
  const list = li(50, i => col(`l${i}`, 'mục', colours[i % 5], 'li'))
  await run('50 equal items, one added in the middle', list, t => t.split('\n').toSpliced(25, 0, '- mới').join('\n'), inOrderOf)
  await run('50 equal items, 26th reworded', list, t => t.split('\n').map((l, i) => (i === 25 ? '- khác' : l)).join('\n'), inOrderOf)
  await run('50 equal items, 26th deleted', list, t => t.split('\n').toSpliced(25, 1).join('\n'), (now, body) => `${at(now)} missing ${body.filter(b => !now.some(o => o.id === b.id)).map(b => b.id)}`)
  await run('50 equal items, half plain, plain one reworded', li(50, i => (i % 2 ? col(`l${i}`, 'mục', 'red', 'li') : { id: `l${i}`, type: 'li', text: 'mục' })), t => t.split('\n').map((l, i) => (i === 24 ? '- khác' : l)).join('\n'), inOrderOf)
  await run('50 equal items, crlf', list, t => t.replace(/\n/g, '\r\n'), inOrderOf)
  const empties = [para('a', 'Đầu'), ...li(100, i => para(`e${i}`, '')), shut('S'), col('r', 'đỏ'), ...li(100, i => para(`f${i}`, '')), para('z', 'Cuối')]
  await run('100 empty lines, unchanged', empties, kept, inOrderOf)
  await run('100 empty lines, ends changed', empties, t => t.replace('Đầu', 'Đầu tiên').replace('Cuối', 'Sau cùng'), inOrderOf)
  await run('100 empty lines squeezed by a client', empties, t => t.replace(/(\n\s*(&nbsp;|<br\s*\/?>|\\)?\s*)+\n/g, '\n\n'), inOrderOf)
  const mixed = li(60, i => (i % 6 === 5 ? shut(`${i}`) : i % 4 === 0 ? col(`m${i}`, `đỏ ${i}`, colours[i % 5]) : para(`m${i}`, `dòng ${i}`)))
  const parts = t => t.trimEnd().split('\n\n')
  await run('mixed, backwards', mixed, t => parts(t).toReversed().join('\n\n'), now => `hidden ${now.filter(b => b.type === 'issue').map(b => b.id)} ${at(now)} first ${now.slice(0, 12).map(b => b.id)}`)
  await run('mixed, first third', mixed, t => parts(t).slice(0, 17).join('\n\n'), now => `hidden ${now.filter(b => b.type === 'issue').length} ${at(now)}`)
  await run('mixed, first third and new words', mixed, t => `${parts(t).slice(0, 17).join('\n\n')}\n\nMới`, now => `hidden ${now.filter(b => b.type === 'issue').length} ${at(now)}`)
  await run('empty step trimmed', [para('a', 'Một'), { id: 'o', type: 'ol', text: '' }, { id: 'h', type: 'h', level: 2, text: '' }, { id: 'l', type: 'li', text: '' }, para('z', 'Cuối')], t => t.replace(/[ \t]+$/gm, ''))
  await run('empty step trimmed 2', [para('a', 'Một'), { id: 'o', type: 'ol', text: 'x' }, { id: 'o2', type: 'ol', text: '' }, para('z', 'Cuối')], t => t.replace(/[ \t]+$/gm, ''))
  const long = (k, words) => li(k, i => (i % 100 === 50 ? shut(`${i}`) : i % 100 === 20 ? col(`g${i}`, words ? `đỏ ${i}` : 'đỏ', colours[(i / 20) % 5]) : para(`g${i}`, words ? `d ${i}` : 'd')))
  const hidden = (now, body) => { const before = l => new Map(l.map((b, i) => [b.id, l[i - 1]?.id])); const [x, y] = [before(body), before(now)]; const ids = body.filter(b => b.type === 'issue').map(b => b.id); return `hidden ${now.filter(b => b.type === 'issue').length}, after the same block ${ids.filter(i => x.get(i) === y.get(i)).length} of ${ids.length}; places ${now.flatMap((b, i) => (b.type === 'issue' ? [i] : [])).slice(0, 8)}` }
  const ends = t => { const l = t.trimEnd().split('\n'); l[0] += ' đầu'; l[l.length - 1] += ' cuối'; return l.join('\n') }
  for (const k of [3_000, 5_000, 8_000]) {
    await run(`${k} different lines, both ends`, long(k, true), ends, hidden)
    await run(`${k} equal lines, both ends`, long(k, false), ends, hidden)
    await run(`${k} different lines, one word`, long(k, true), t => t.replace('d 77', 'd 77 mới'), hidden)
    await run(`${k} lines, both ends and one line added in the middle`, long(k, true), t => ends(t).replace('d 1501\n', 'd 1501\n\nthêm\n'), hidden)
  }
  throw new Error(`REPORT\n${out.join('\n')}\nEND`)
})
