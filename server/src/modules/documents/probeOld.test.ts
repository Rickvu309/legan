// @ts-nocheck
import { test } from 'node:test'
import * as now from './markdown.ts'
import * as old from './markdownOld.ts'
import { isRed, isShut, make, meaning, NASTY, notes, rng, same, show } from './probeGen.ts'
import { blocksIn } from './markdownText.ts'

const deep = b => { const { id: _i, by: _b, ...rest } = b; return JSON.stringify(rest, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).toSorted()) : v) }
const number = l => { let n = 0; return l.map(b => (n = b.type !== 'ol' ? 0 : n ? n + 1 : b.start ?? 1)) }

test('old and new', { timeout: 1_500_000 }, async () => {
  const { note, say } = notes()
  const tally = {}
  const count = (k, n = 1) => { tally[k] = (tally[k] ?? 0) + n }
  for (let seed = 300_001; seed <= 306_000; seed++) {
    const body = make(seed).filter(b => !isShut(b)), r = rng(seed + 5)
    if (!body.length) continue
    const token = [...JSON.stringify(body.filter(b => b.type !== 'picture')).matchAll(/zq\d+q/g)].map(m => m[0])
    const t = token[Math.floor(r() * token.length)] ?? 'none'
    const change = b => (JSON.stringify(b).includes(t) && b.type !== 'picture' ? { ...JSON.parse(JSON.stringify(b).replaceAll(t, `${t}Ư`)), id: 'NEW' } : b)
    const spot = Math.floor(r() * body.length)
    const wants = { unchanged: body, word: body.map(change), inserted: body.toSpliced(spot, 0, { id: 'NEW', type: 'p', text: 'Mới zq999q' }), removed: body.toSpliced(spot, 1) }
    for (const [op, want] of Object.entries(wants)) for (const [mode, options] of [['report', { by: 'legan', reportCharts: true }], ['factory', {}]]) {
      const write = side => side.blocksToMarkdown(want)
      const read = side => { const began = performance.now(); const text = write(side); const done = side.markdownToBlocks(text, { previous: body, ...options }); count(`${side === old ? 'old' : 'new'} ms`, performance.now() - began); return done }
      const [was, is] = [read(old), read(now)]
      count(`${mode} ${op}`)
      if (was.ok && !is.ok) { note('NEW REFUSAL', seed, `${mode} ${op} ${show(is.problems)}`); continue }
      if (!was.ok || !is.ok) { count('old refused'); continue }
      const kept = l => want.filter(b => b.id !== 'NEW').filter(b => l.value.some(o => o.id === b.id && deep({ ...o, start: 0 }) === deep({ ...b, start: 0 }))).length
      const says = l => same(l.value.map(meaning), want.map(b => meaning(b)))
      count('kept old', kept(was)); count('kept new', kept(is))
      if (kept(is) < kept(was)) note(`${mode} ${op}: keeps fewer`, seed, `${kept(was)} -> ${kept(is)} ${show(body)} new ${show(is.value.map(b => b.id))} old ${show(was.value.map(b => b.id))}`)
      if (!(mode === 'factory' && want.some(b => b.chartKind))) {
        count(`says it: old ${says(was)} new ${says(is)}`)
        if (says(was) && !says(is)) note(`${mode} ${op}: NEW says something else`, seed, show(is.value))
        const [a, b, c] = [number(was.value), number(is.value), number(want)]
        if (same(a, c) && !same(b, c)) note(`${mode} ${op}: NUMBERS worse`, seed, `${show(c)} -> ${show(b)}`)
        if (!same(a, c) && same(b, c)) count('numbers better')
      }
      const marks = l => l.value.filter(b => b.id.startsWith('md') && !body.some(o => o.id === b.id) && options.by && b.by !== 'legan').length
      if (marks(is)) note('new words without the mark of Legan', seed, show(is.value))
      if (is.lost?.length || is.dropped?.length) count('says lost or dropped')
    }
    const free = Array.from({ length: 3 + Math.floor(r() * 30) }, () => (r() < 0.5 ? ['một hai ', 'ba ', '\n', '\n\n', '| a | b |\n| --- | --- |\n| c | d |\n', '- mục\n', '  - con\n', '1. bước\n', '> trích\n', '**đậm** ', '```\nx\n```\n', '<u>x</u>'][Math.floor(r() * 12)] : NASTY[Math.floor(r() * NASTY.length)])).join('')
    for (const [mode, options] of [['report', { by: 'legan', reportCharts: true }], ['chat', {}]]) {
      const [was, is] = [old.markdownToBlocks(free, options), now.markdownToBlocks(free, options)]
      count(`free ${mode}`)
      if (was.ok && !is.ok) note('NEW REFUSAL free', seed, `${show(free)} ${show(is.problems)}`)
      else if (was.ok && !same(was.value, is.value)) note('free text read in another way', seed, `${show(free)} OLD ${show(was.value.filter((b, i) => !same(b, is.value[i])))} NEW ${show(is.value.filter((b, i) => !same(b, was.value[i])))}`)
    }
  }
  const out = []
  const li = (n, make) => Array.from({ length: n }, (_, i) => make(i))
  const big = {
    '20,000 short lines': li(20_000, i => ({ id: `b${i}`, type: 'p', text: `Dòng ${i}` })),
    '20,000 empty lines': li(20_000, i => ({ id: `b${i}`, type: 'p', text: '' })),
    '20,000 equal items': li(20_000, i => ({ id: `b${i}`, type: 'li', text: 'mục' })),
    '4,000 marked lines, 490 KB': li(4_000, i => ({ id: `b${i}`, type: 'p', text: `Dòng ${i} ${'chữ '.repeat(20)}`, html: `<b>Dòng </b>${i} <i>${'chữ '.repeat(20)}</i>` })),
    '3,900 lines': li(3_900, i => ({ id: `b${i}`, type: 'p', text: `Dòng ${i} ${'x'.repeat(100)}` })),
    'one table of 5,000 rows': [{ id: 't', type: 'table', rows: li(5_000, i => [`Kiện ${i}`, 'Đã kiểm tra', `${i}.000`]) }],
    'one table of 5,000 rows, marked': [{ id: 't', type: 'table', rows: li(5_000, i => [`Kiện ${i} `, 'Đã kiểm tra', `${i}.000`]), cellHtml: li(5_000, i => [`<b>Kiện ${i} </b>`, null, null]) }],
    '490 KB of code': [{ id: 'c', type: 'code', text: 'x = 1\n'.repeat(80_000) }],
  }
  for (const [name, body] of Object.entries(big)) {
    const text = now.blocksToMarkdown(body)
    const both = name.includes('table') || name.includes('code') ? `${text}\nThêm` : `Đầu ${text.trimEnd()} cuối`
    const all = name.includes('table') || name.includes('code') ? text.replace(/a/g, 'e') : now.blocksToMarkdown(body.map((b, i) => ({ id: b.id, type: b.type, text: `Khác hẳn ${i}` })))
    const line = [`${name}, ${Math.round(Buffer.byteLength(text) / 1000)} KB:`]
    for (const [how, sent] of [['same', text], ['both ends', both], ['all other', all]]) {
      const time = side => { let best = Infinity, ok; for (let i = 0; i < 2; i++) { const began = performance.now(); ok = side.markdownToBlocks(sent, { previous: body, by: 'legan', reportCharts: true }); best = Math.min(best, performance.now() - began) } return [Math.round(best), ok.ok ? 'ok' : ok.problems[0].message, ok] }
      const [was, is] = [time(old), time(now)]
      const began = performance.now()
      const real = await blocksIn(sent, body, { line: 'starts', account: 'acc' }, true).catch(e => ({ ok: false, problems: [String(e)] }))
      line.push(`${how}: old ${was[0]} ${was[1]}, new ${is[0]} ${is[1]}, in the converter ${Math.round(performance.now() - began)} ${real.ok ? 'ok' : real.problems[0]};`)
      if (was[2].ok && is[2].ok) { const k = l => l.value.filter((b, i) => body.some && b.id === body[i]?.id).length; line.push(`kept in place ${k(was[2])}->${k(is[2])}`) }
    }
    const began = performance.now(); old.blocksToMarkdown(body); const mid = performance.now(); now.blocksToMarkdown(body); line.push(`write old ${Math.round(mid - began)} new ${Math.round(performance.now() - mid)}`)
    out.push(line.join(' '))
  }
  throw new Error(`REPORT ${JSON.stringify(tally)}\n${say()}\n${out.join('\n')}\nEND`)
})
