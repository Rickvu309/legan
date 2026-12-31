// @ts-nocheck
import { test } from 'node:test'
import * as old from './markdownOld.ts'
import { given, isRed, isShut, make, same, save, show } from './probeGen.ts'
const say = (...l) => console.log(`CASE ${l.join(' ')}`)
test('last', async () => {
  for (const seed of [201888, 202582]) {
    const body = make(seed), shown = body.filter(b => !isShut(b)), text = given(shown), sent = text.replace(/[ \t]+$/gm, '')
    const next = await save(body, sent)
    const a = text.split('\n'), b = sent.split('\n')
    say(seed, 'lines', show(a.flatMap((l, i) => (l !== b[i] ? [[a[i - 1], l, a[i + 1]]] : []))))
    say(seed, 'gone', show(body.filter(x => !next.body.some(o => same(o, x)))), 'NEW', show(next.body.filter(x => !body.some(o => same(o, x)))), 'dropped', show(next.dropped), 'lost', show(next.lost))
  }
  const table = { id: 'T', type: 'table', rows: [['H', 'K'], ['Giá sau', 'xem']], cellHtml: [[null, null], ['<b>Giá </b>sau', '<a href="https://a.b/?q=x|y">xem</a>']] }
  const t = [{ id: 'A', type: 'p', text: 'Một' }, table]
  say('link bar decoded', show(await save(t, given(t).replace(/&#124;/g, '|'))))
  const redTable = { ...table, cellHtml: [[null, null], ['<span style="color:red">Giá</span> sau', '<a href="https://a.b/?q=x|y">xem</a>']] }
  say('link bar decoded, red', show(await save([redTable], given([redTable]).replace(/&#124;/g, '|'))))
  const more = '| H | K |\n| --- | --- |\n| một | hai | BA |\n| `a|b` | c |\n'
  say('more cells, new document', show(await save([], more)))
  say('more cells, old reader', show(old.markdownToBlocks(more, {}).value))
  const red = { id: 'r', type: 'p', text: 'Như nhau', html: '<span style="color:red">Như nhau</span>' }, plain = { id: 'n', type: 'p', text: 'Như nhau' }, z = { id: 'z', type: 'p', text: 'Cuối' }, y = { id: 'y', type: 'p', text: 'Giữa' }
  say('plain and red, one left', show(await save([plain, red, z], 'Như nhau\n\nCuối')))
  say('plain, middle, red: first taken', show(await save([plain, y, red, z], 'Giữa\n\nNhư nhau\n\nCuối')))
  say('plain and red, one left and new words', show(await save([plain, red, z], 'Như nhau\n\nCuối mới')))
  const li = Array.from({ length: 19_900 }, (_, i) => (i % 100 === 50 ? { id: `g${i}`, type: 'issue', ref: `SHUT-${i}` } : { id: `g${i}`, type: 'p', text: `d ${i}` }))
  for (const [how, change] of [['same', s => s], ['both ends', s => `đ ${s.trimEnd()} c`], ['4,100 long, both ends', null]]) {
    const body = change ? li : li.slice(0, 4_100), text = given(body.filter(b => !isShut(b)))
    const began = performance.now(), next = await save(body, (change ?? (s => `đ ${s.trimEnd()} c`))(text))
    const was = new Map(body.map((b, i) => [b.id, body[i - 1]?.id]))
    say('long', how, Math.round(performance.now() - began), 'ms hidden in place', next.body.filter((b, i) => isShut(b) && was.get(b.id) === next.body[i - 1]?.id).length, 'of', body.filter(isShut).length)
  }
  throw new Error('end')
})
