// @ts-nocheck
import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { markdownOf } from './markdownText.ts'
import { blockRuns, htmlToRuns, runsToHtml } from './inline.ts'
import type { Block, DocumentBody } from './model.ts'
import { setup } from './testing/documents.ts'

const DOCS = Number(process.env['DOCS'] ?? 900)
function rng(seed: number) {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
const NASTY = ['# ', '## x', '1. ', '12) ', '- ', '+ ', '* ', '> ', '\\', '|', '`', '``', '```', '~~~', '~', '~~', '*', '**', '***', '_', '__', '<b>', '</b>', '<br>', '&amp;', '&nbsp;', '&#32;', '[Picture: Kho]', '[Picture]', '![x](y)', '[a](b)', '[a]: http://b', '[x]', '[ ] ', '[!NOTE]', 'http://a.b/c_d_e?x=1&y=2', 'www.x.com', 'a@b.vn', '😀', '👩‍👩‍👧', '\u00a0', '\u2028', '\t', '  ', ' ', '\n', '\n\n', '---', '===', '$x$', '<!-- ', '-->', '<', '>', '&', '"', "'", '(', ')', '[', ']', '{', '}', ':', '^', '\u200b', '\u202e', 'שלום', '漢字', 'Đường', 'Tiếng Việt'.normalize('NFD'), 'ệ', '!', '.', ',', '0', '3.5', '\\n', '|---|', '| a | b |', 'legan:issue/A-1', '\u00ad', '\ufeff', '=', '+1', '#tag', '~x~', '  \n', '\\\n']
const WORDS = ['một', 'hai', 'ba', 'kho', 'giá', 'a', 'to', 'x', 'Doanh thu', '1.250']

function make(seed: number) {
  const r = rng(seed)
  const pick = <T>(all: readonly T[]) => all[Math.floor(r() * all.length)] as T
  let n = 0
  const nastiness = pick([0, 0.15, 0.5])
  const piece = () => (r() < nastiness ? pick(NASTY) : pick(WORDS) + (r() < 0.8 ? ' ' : ''))
  const token = () => `zq${++n}q`
  const plain = (withToken: boolean) => {
    const parts = Array.from({ length: Math.floor(r() * 7) }, piece)
    if (withToken) parts.splice(Math.floor(r() * (parts.length + 1)), 0, token())
    if (r() < 0.01) parts.push('dài '.repeat(400))
    return parts.join('')
  }
  const formatted = (withToken: boolean): { text: string; html?: string } => {
    if (r() < 0.45) return { text: plain(withToken) }
    const count = 1 + Math.floor(r() * 4)
    const at = withToken ? Math.floor(r() * count) : -1
    const runs = Array.from({ length: count }, (_, i) => ({
      text: plain(i === at) || 'y',
      ...(r() < 0.35 && { b: 1 as const }), ...(r() < 0.3 && { i: 1 as const }), ...(r() < 0.2 && { u: 1 as const }), ...(r() < 0.2 && { s: 1 as const }), ...(r() < 0.15 && { code: 1 as const }),
      ...(r() < 0.2 && { href: pick(['https://a.b/c_(d)?x=1&amp=2', 'https://x.y/[z]', 'mailto:a@b.vn', 'https://a.b/đường dẫn', '/issue/A-1', '#x', 'https://a.b/<c>']) }),
    }))
    const html = runsToHtml(runs)
    return { text: runs.map(one => one.text).join(''), ...(html.includes('<') && { html }) }
  }
  const one = (id: string): Block => {
    const kind = pick(['p', 'p', 'p', 'h', 'li', 'li', 'ol', 'ol', 'check', 'quote', 'callout', 'code', 'table', 'table', 'chart', 'picture', 'issue', 'doc', 'empty', 'twin'])
    const by = r() < 0.15 ? { by: 'legan' } : {}
    switch (kind) {
      case 'h': { const level = pick([1, 2, 3, undefined] as const); return { id, type: 'h', ...(level && { level }), ...formatted(true), ...by } }
      case 'ol': return { id, type: 'ol', ...(r() < 0.2 && { start: 2 + Math.floor(r() * 90) }), ...formatted(true), ...by }
      case 'check': return { id, type: 'check', done: r() < 0.5, ...formatted(true), ...by }
      case 'code': return { id, type: 'code', text: plain(true) + (r() < 0.3 ? '\n```\nx\n````' : ''), ...by }
      case 'table': {
        const [w, h] = [1 + Math.floor(r() * 4), 1 + Math.floor(r() * 4)]
        const cells = Array.from({ length: h }, () => Array.from({ length: w }, () => (r() < 0.25 ? { text: '' } : formatted(true))))
        const rows = cells.map(row => row.map(cell => cell.text))
        const isMarked = cells.some(row => row.some(cell => 'html' in cell))
        return { id, type: 'table', ...(r() < 0.3 && { text: '' as const }), rows, ...(isMarked && { cellHtml: cells.map(row => row.map(cell => ('html' in cell && cell.html) || null)) }), ...by }
      }
      case 'chart': return { id, type: 'table', chartKind: pick(['column', 'bar', 'line'] as const), rows: [['', `Dãy ${token()}`], ['Q1 | `', '12'], ['Q2', ''], ['Q2', '-3.5']] }
      case 'picture': return { id, type: 'picture', file: `file_${pick(['a', 'b'])}`, alt: r() < 0.5 ? pick(['', 'Kho', 'Kho [mới]']) : plain(true), width: 40 + Math.floor(r() * 9), height: 30 }
      case 'issue': return { id, type: 'issue', ref: pick(['OPEN-1', 'SHUT-1', 'SHUT-2', 'open 3/4']) }
      case 'doc': return { id, type: 'doc', ref: pick(['open-doc', 'shut-doc', 'open (x) [y]']) }
      case 'empty': return { id, type: pick(['p', 'li', 'ol', 'quote', 'callout', 'h', 'code'] as const), text: '' }
      case 'twin': return { id, type: 'p', text: pick(['Tổng', 'Như nhau']), ...(r() < 0.3 && { html: '<b>Tổng</b>', text: 'Tổng' }) }
      default: return { id, type: kind as 'p', ...formatted(true), ...by }
    }
  }
  return Array.from({ length: 1 + Math.floor(r() * 14) }, (_, i) => one(i % 5 === 4 ? `md${i}` : `b${i}`)) as DocumentBody
}

const show = (value: unknown) => JSON.stringify(value).slice(0, 700)
const runsOf = (text: string, html?: string | null) => JSON.stringify(blockRuns({ text: text.normalize('NFC'), html: (html ?? undefined)?.normalize('NFC') }).map(run => run))
const meaning = (block: Block): string => {
  if (block.type === 'table') return JSON.stringify([block.type, block.chartKind, block.rows.map((row, i) => row.map((cell, j) => runsOf(cell, block.cellHtml?.[i]?.[j])))])
  if ('text' in block) return JSON.stringify([block.type, 'level' in block && block.level === 2 ? undefined : 'level' in block ? block.level : undefined, 'done' in block ? block.done : undefined, block.type === 'code' ? block.text : runsOf(block.text, 'html' in block ? block.html : undefined)])
  return JSON.stringify(block)
}

test('generated documents', { timeout: 1_500_000 }, async () => {
  void htmlToRuns
  const s = await setup()
  const browser = await testSignIn(s.app, s.platform)
  const reader = { workspace: browser.accountId, person: browser.accountId }
  const { forAgents } = s.documents
  const found = new Map<string, { count: number; seeds: number[]; examples: string[] }>()
  const note = (kind: string, seed: number, says: string) => {
    const now = found.get(kind) ?? { count: 0, seeds: [], examples: [] }
    now.count += 1
    if (now.examples.length < 9) { now.examples.push(says); now.seeds.push(seed) }
    found.set(kind, now)
  }
  const seenOf = (body: DocumentBody) => {
    const shown = body.filter(block => !((block.type === 'issue' || block.type === 'doc') && /shut/i.test(block.ref)))
    return { doc: { id: 'x', rev: 1, kind: 'document', title: 'T', issue: null, outside: true, data: {}, content: { body } }, body, shown } as Parameters<typeof forAgents.draft>[1] & object
  }
  const draft = async (body: DocumentBody, asked: object) => {
    try { return { body: (await forAgents.draft(reader, seenOf(body), asked)).body } } catch (error) { return { refused: String((error as Error).message) } }
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const tally = { docs: 0, blocks: 0, edits: 0, whole: 0, deletes: 0, swaps: 0 }
  const reread = async (body: DocumentBody) => {
    const text = (await markdownOf(reader.workspace, [seenOf(body).shown])).join('')
    return { text, ...(await draft(body, { text })) }
  }

  const work = async (seed: number) => {
    const body = make(seed)
    const r = rng(seed + 1_000_000)
    tally.docs++
    tally.blocks += body.length
    const back = await reread(body)
    if (/shut/i.test(back.text)) note('hidden told', seed, show(back.text))
    if (!('body' in back)) { note('unchanged refused', seed, back.refused + ' <- ' + show(body)); return }
    if (!same(back.body, body)) {
      const order = back.body.map(b => b.id).join() !== body.map(b => b.id).join()
      const odd = body.find(b => !back.body!.some(o => same(o, b)))
      const alone = odd && await reread([odd])
      note(odd ? 'UNCHANGED changes a block' : order ? 'UNCHANGED changes order' : 'UNCHANGED other', seed, odd ? `alone=${alone && 'body' in alone ? same(alone.body, [odd]) : 'refused'} ${show(odd)} MD ${show(alone?.text)} -> ${show(back.body.filter(b => !body.some(o => same(o, b))))}` : show(body.map(b => b.id)) + show(back.body.map(b => b.id)))
      return
    }
    const lines = seenOf(body).shown
    if (lines.length > 2) {
      const kill = lines[Math.floor(r() * lines.length)] as Block
      const without = (await markdownOf(reader.workspace, [lines.filter(b => b !== kill)])).join('')
      tally.deletes++
      const less = await draft(body, { text: without })
      if (!less.body) note('DELETE refused', seed, less.refused + show(kill))
      else if (!same(less.body, body.filter(b => b !== kill))) note(same(less.body.map(b => meaning(b)), body.filter(b => b !== kill).map(b => meaning(b))) ? 'DELETE keeps the wrong twin' : 'DELETE changes others', seed, `${show(kill)} :: ${show(body.filter(b => b !== kill).filter(b => !less.body!.some(o => same(o, b))))} -> ${show(less.body.filter(b => !body.some(o => same(o, b))))} order ${show(less.body.map(b => b.id))} of ${show(body.map(b => b.id))}`)
    }
    const tokens = [...back.text.matchAll(/zq\d+q/g)].map(m => m[0])
    for (let k = 0; k < 3 && tokens.length; k++) {
      const token = tokens[Math.floor(r() * tokens.length)] as string
      const at = body.findIndex(b => JSON.stringify(b).includes(token))
      const target = body[at] as Block
      const asked = k === 1 ? { text: back.text.replace(token, `${token}Ư`) } : { edits: [{ find: token, replace: `${token}Ư` }] }
      tally[k === 1 ? 'whole' : 'edits']++
      const next = await draft(body, asked)
      if (!('body' in next)) { note(target.type === 'picture' ? 'edit refused, picture (expected)' : 'EDIT refused', seed, next.refused + ' <- ' + show(target)); continue }
      if (next.body.length !== body.length) { note('EDIT changes the number of blocks', seed, `${show(target)} -> ${show(next.body.filter(b => !body.some(o => same(o, b))))}`); continue }
      const place = next.body.findIndex(b => JSON.stringify(b).includes(`${token}Ư`))
      if (place !== at) { note('EDIT moves something', seed, `target ${at}->${place} ${show(body.map(b => [b.id, b.type, 'ref' in b ? b.ref : '']))} => ${show(next.body.map(b => [b.id, b.type]))}`); continue }
      const others = body.flatMap((b, i) => (i !== at && !same(b, next.body![i]) ? [[b, next.body![i]]] : []))
      if (others.length) note('EDIT changes another block', seed, `target ${show(target)} other ${show(others[0])}`)
      const want = JSON.parse(JSON.stringify(target).replaceAll(token, `${token}Ư`)) as Block
      if (meaning(want) !== meaning(next.body[at] as Block)) note('EDITED block says something else', seed, `${show(want)} -> ${show(next.body[at])}`)
      if (want.type === 'ol' && (next.body[at] as { start?: number }).start !== want.start && body[at - 1]?.type !== 'ol') note('EDITED ol start', seed, `${show(want)} -> ${show(next.body[at])}`)
    }
  }
  let next = 0
  await Promise.all(Array.from({ length: 6 }, async () => { while (next < DOCS) await work(Number(process.env['SEED'] ?? 5000) + ++next) }))
  const report = [...found].map(([kind, { count, seeds, examples }]) => `### ${kind}: ${count}\n${examples.map((e, i) => `  [${seeds[i]}] ${e}`).join('\n')}`).join('\n')
  throw new Error(`REPORT ${JSON.stringify(tally)}\n${report}\nEND`)
})
