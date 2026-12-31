// @ts-nocheck
import { test } from 'node:test'
import { given, isRed, isShut, make, meaning, notes, rng, same, save, show } from './probeGen.ts'

const DOCS = 6000, SEED = 200_000
const noStart = b => { const { start: _s, ...rest } = b; return JSON.stringify(rest) }
const noId = b => { const { id: _i, start: _s, by: _b, ...rest } = b; return JSON.stringify(rest) }
const squash = s => s.normalize('NFC').replace(/&#(32|9|124);|&#32|<br\s*\/?>|\s|\\|\|/g, '')

test('edits', { timeout: 1_500_000 }, async () => {
  const { note, say } = notes()
  const tally = {}
  const count = k => { tally[k] = (tally[k] ?? 0) + 1 }
  const check = async (op, seed, body, text, { keep, want, order = true }) => {
    count(op)
    const next = await save(body, text)
    if (next.refused) { count(`${op} refused ${next.colour ? 'colour' : 'other'}`); if (!next.colour || !want?.colour) note(`${op}: refused`, seed, `${next.refused.slice(0, 250)}`); return }
    const ids = next.body.map(b => b.id)
    if (new Set(ids).size !== ids.length) note(`${op}: id twice`, seed, show(ids))
    const shut = body.filter(isShut)
    if (!same(next.body.filter(isShut), shut)) note(`${op}: HIDDEN lost or out of order`, seed, `${show(shut)} -> ${show(next.body.filter(isShut))}`)
    const back = given(next.body.filter(b => !isShut(b)))
    if (back !== text) note(`${op}: reads back otherwise`, seed, `sent ${show(text)} now ${show(back)}`)
    const reds = body.filter(isRed).filter(b => !next.body.some(o => noStart(o) === noStart(b)))
    if (reds.length && ids.some(id => !body.some(b => b.id === id))) note(`${op}: COLOUR lost beside new words`, seed, show(reds))
    if (keep) {
      const gone = keep.filter(b => !next.body.some(o => noStart(o) === noStart(b)))
      if (gone.length) note(`${op}: UNTOUCHED block changed`, seed, `${show(gone)} text ${show(text)}`)
      if (order) {
        const wanted = keep.map(b => b.id), kept = ids.filter(id => wanted.includes(id))
        if (!same(wanted, kept)) note(`${op}: ORDER`, seed, `${show(wanted)} -> ${show(ids)}`)
        body.forEach((b, i) => { if (!isShut(b)) return; let p = i - 1; while (p >= 0 && isShut(body[p])) p--; const before = body[p]; if (before && !wanted.includes(before.id)) return; let q = ids.indexOf(b.id) - 1; while (q >= 0 && isShut(next.body[q])) q--; if ((before?.id ?? undefined) !== (next.body[q]?.id ?? undefined)) note(`${op}: HIDDEN moved`, seed, `${b.id} after ${before?.id} -> after ${next.body[q]?.id}; ${show(body.map(x => x.id + x.type))} -> ${show(next.body.map(x => x.id + x.type))}`) })
      }
    }
    return next
  }
  for (let seed = SEED + 1; seed <= SEED + DOCS; seed++) {
    const body = make(seed), r = rng(seed + 9_000_000)
    const shown = body.filter(b => !isShut(b))
    const text = given(shown)
    if (/shut/i.test(text)) note('told', seed, text)
    const first = await save(body, text)
    count('unchanged')
    if (first.refused || !same(first.body, body)) { note('UNCHANGED', seed, `${first.refused ?? show(first.body.filter(b => !body.some(o => same(o, b))))} of ${show(body.filter(b => !first.body?.some(o => same(o, b))))}`); continue }
    const tokens = [...new Set([...text.matchAll(/zq\d+q/g)].map(m => m[0]))].filter(t => shown.find(b => JSON.stringify(b).includes(t))?.type !== 'picture')
    const of = t => body.find(b => JSON.stringify(b).includes(t))
    if (tokens.length > 1) {
      const a = tokens[Math.floor(r() * tokens.length)], b = tokens[Math.floor(r() * tokens.length)]
      const hit = [of(a), of(b)]
      await check('two changed', seed, body, text.replace(a, `${a}Ư`).replace(b, `${b}Ơ ơ`), { keep: body.filter(x => !hit.includes(x)), want: { colour: hit.some(isRed) } })
    }
    if (shown.length > 2) {
      const i = Math.floor(r() * shown.length), j = Math.floor(r() * shown.length)
      const list = shown.toSpliced(i, 1); list.splice(j, 0, shown[i])
      const next = await check('moved', seed, body, given(list), { keep: body, order: false })
      if (next && !same(next.body.filter(b => !isShut(b)).map(noId), list.map(noId))) note('moved: another formatting in the place', seed, `${show(list.map(noId))} -> ${show(next.body.filter(b => !isShut(b)).map(noId))}`)
      const at = shown.findIndex((b, n) => n && noId(b).replace(/"html":"(\\.|[^"])*",?/, '') === noId(shown[n - 1]).replace(/"html":"(\\.|[^"])*",?/, ''))
      const place = at > 0 ? at : Math.floor(r() * (shown.length + 1))
      await check(at > 0 ? 'inserted between equal ones' : 'inserted', seed, body, given(shown.toSpliced(place, 0, { id: 'zz', type: 'p', text: 'Mới zq999q' })), { keep: body })
      const k = shown[Math.floor(r() * shown.length)]
      if (k.type !== 'picture') await check('pasted', seed, body, given(shown.toSpliced(j, 0, { ...k, id: 'zz' })), { keep: undefined })
      const rev = await check('all in another order', seed, body, given(shown.toReversed()), { keep: body, order: false })
      const third = shown.filter(() => r() < 1 / 3)
      const less = await check('a third', seed, body, given(third), { keep: undefined })
      if (less && !same(less.body.filter(b => !isShut(b)).map(meaning), third.map(meaning))) note('a third: says something else', seed, `${show(third)} -> ${show(less.body)}`)
      const colours = l => l.filter(isRed).map(noId).toSorted()
      if (less && !same(colours(less.body), colours(third))) note('a third: another colour is kept than its place says', seed, `${show(colours(third))} -> ${show(colours(less.body))}`)
      void rev
    }
    const li = shown.find(b => ['li', 'ol', 'check'].includes(b.type) && /zq\d+q/.test(b.text) && !b.html)
    if (li) {
      const cut = li.text.search(/zq\d+q/)
      if (cut > 0 && li.text.slice(0, cut).trim()) { const n = shown.indexOf(li); const { start: _s, ...rest } = li; await check('item split', seed, body, given(shown.toSpliced(n, 1, { ...li, id: 'z1', text: li.text.slice(0, cut) }, { ...rest, id: 'z2', text: li.text.slice(cut) })), { keep: body.filter(b => b !== li) }) }
    }
    const table = shown.find(b => b.type === 'table' && !b.chartKind)
    if (table) {
      const n = shown.indexOf(table)
      const { cellHtml, ...rest } = table
      const row = table.rows[0].map((_, c) => `mới ${c}`)
      await check('row added', seed, body, given(shown.toSpliced(n, 1, { ...rest, id: 'z', rows: [...table.rows, row], ...(cellHtml && { cellHtml: [...cellHtml, row.map(() => null)] }) })), { keep: body.filter(b => b !== table), want: { colour: isRed(table) } })
    }
    const mangles = {
      crlf: t => t.replace(/\n/g, '\r\n'), 'spaces cut': t => t.replace(/[ \t]+$/gm, ''), 'last line end cut': t => t.trimEnd(), '&#32; decoded': t => t.replace(/&#32;/g, ' ').replace(/&#9;/g, '\t'),
      '&#32; decoded and cut': t => t.replace(/&#32;/g, ' ').replace(/&#9;/g, '\t').replace(/[ \t]+$/gm, ''), '&#124; decoded': t => t.replace(/&#124;/g, '|'), 'br slash': t => t.replace(/<br>/g, '<br/>'), 'more empty lines': t => t.replace(/\n\n/g, '\n\n\n'),
    }
    for (const [name, mangle] of Object.entries(mangles)) {
      const sent = mangle(text)
      if (sent === text && name !== 'crlf') continue
      count(name)
      const next = await save(body, sent)
      if (next.refused) { count(`${name} refused ${next.colour ? 'colour' : 'other'}`); if (!next.colour) note(`${name}: refused`, seed, next.refused.slice(0, 200)); continue }
      if (!same(next.body, body)) count(`${name} changes a block`)
      if (!same(next.body.filter(isShut), body.filter(isShut))) note(`${name}: HIDDEN lost`, seed, show(next.body))
      const lostRed = body.filter(isRed).filter(b => !next.body.some(o => noId(o) === noId(b)))
      if (lostRed.length) note(`${name}: COLOUR lost`, seed, show(lostRed))
      if (next.body.filter(b => b.type === 'picture').length !== body.filter(b => b.type === 'picture').length) note(`${name}: PICTURE lost`, seed, show(body))
      const steps = l => l.filter(b => b.type === 'ol').map(b => b.start ?? 0)
      if (!same(steps(next.body), steps(body))) note(`${name}: NUMBER`, seed, `${show(steps(body))} -> ${show(steps(next.body))} text ${show(sent)}`)
      const [was, now] = [squash(text), squash(given(next.body.filter(b => !isShut(b))))]
      if (was !== now) note(`${name}: WORDS lost`, seed, `dropped ${show(next.dropped)} ${show(body.filter(b => !next.body.some(o => same(o, b))))} -> ${show(next.body.filter(b => !body.some(o => same(o, b))))}`)
    }
  }
  throw new Error(`REPORT ${JSON.stringify(tally)}\n${say()}\nEND`)
})
