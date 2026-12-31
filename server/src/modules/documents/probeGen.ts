// @ts-nocheck
import { blocksToMarkdown, markdownToBlocks } from './markdown.ts'
import { readBack } from './markdownText.ts'
import { holdPictures, saidPictures } from './pictureWords.ts'
import { withUnseen } from './unseen.ts'
import { blockRuns, runsToHtml } from './inline.ts'
export function rng(seed: number) {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
export const NASTY = ['# ', '## x', '1. ', '12) ', '- ', '+ ', '* ', '> ', '\\', '|', '`', '``', '```', '~~~', '~', '~~', '*', '**', '***', '_', '__', '<b>', '</b>', '<br>', '&amp;', '&nbsp;', '&#32;', '[Picture: Kho]', '[Picture]', '![x](y)', '[a](b)', '[a]: http://b', '[x]', '[ ] ', '[!NOTE]', 'http://a.b/c_d_e?x=1&y=2', 'www.x.com', 'a@b.vn', '😀', '👩‍👩‍👧', '\u00a0', '\u2028', '\t', '  ', ' ', '\n', '\n\n', '---', '===', '$x$', '<!-- ', '-->', '<', '>', '&', '"', "'", '(', ')', '[', ']', '{', '}', ':', '^', '\u200b', '\u202e', 'שלום', '漢字', 'Đường', 'Tiếng Việt'.normalize('NFD'), 'ệ', '!', '.', ',', '0', '3.5', '\\n', '|---|', '| a | b |', 'legan:issue/A-1', '\u00ad', '\ufeff', '=', '+1', '#tag', '~x~', '  \n', '\\\n']
const WORDS = ['một', 'hai', 'ba', 'kho', 'giá', 'a', 'to', 'x', 'Doanh thu', '1.250']

export function make(seed: number) {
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
    const kind = pick(['p', 'p', 'p', 'h', 'li', 'li', 'ol', 'ol', 'check', 'quote', 'callout', 'code', 'table', 'table', 'chart', 'picture', 'issue', 'issue', 'doc', 'empty', 'empty', 'twin', 'red', 'red', 'redli', 'redli', 'redtable'])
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
      case 'picture': return { id, type: 'picture', file: `file_${pick(['a', 'b'])}`, alt: (r() < 0.6 ? pick(['', 'Kho', 'Kho [mới]', 'Ảnh kho'.normalize('NFD')]) : plain(true)).slice(0, 1900), width: 40 + Math.floor(r() * 9), height: 30 }
      case 'issue': return { id, type: 'issue', ref: pick(['OPEN-1', 'SHUT-1', 'SHUT-2', 'open 3/4']) }
      case 'doc': return { id, type: 'doc', ref: pick(['open-doc', 'shut-doc', 'open (x) [y]']) }
      case 'empty': return { id, type: pick(['p', 'li', 'ol', 'quote', 'callout', 'h', 'code'] as const), text: '' }
      case 'red': { const text = pick(['Tổng', 'Như nhau', `đỏ ${token()}`]); return { id, type: 'p', text, html: `<span style="color:${pick(['red', 'blue', 'green'])}">${text}</span>` } }
      case 'redli': { const text = pick(['mục', 'mục', `mục ${token()}`]); return { id, type: pick(['li', 'ol'] as const), text, html: `<span style="color:${pick(['red', 'blue', 'green'])}">${text}</span>` } }
      case 'redtable': return { id, type: 'table', rows: [['H'], ['ô']], cellHtml: [[null], [`<span style="color:${pick(['red', 'blue'])}">ô</span>`]] }
      case 'twin': return { id, type: 'p', text: pick(['Tổng', 'Như nhau']), ...(r() < 0.3 && { html: '<b>Tổng</b>', text: 'Tổng' }) }
      default: return { id, type: kind as 'p', ...formatted(true), ...by }
    }
  }
  return Array.from({ length: 1 + Math.floor(r() * 14) }, (_, i) => one(i % 5 === 4 ? `md${i}` : `b${i}`)) as DocumentBody
}

export const show = (value: unknown) => JSON.stringify(value).slice(0, 700)
const runsOf = (text: string, html?: string | null) => JSON.stringify(blockRuns({ text: text.normalize('NFC'), html: (html ?? undefined)?.normalize('NFC') }).map(run => run))
export const meaning = (block: Block): string => {
  if (block.type === 'table') return JSON.stringify([block.type, block.chartKind, block.rows.map((row, i) => row.map((cell, j) => runsOf(cell, block.cellHtml?.[i]?.[j])))])
  if ('text' in block) return JSON.stringify([block.type, 'level' in block && block.level === 2 ? undefined : 'level' in block ? block.level : undefined, 'done' in block ? block.done : undefined, block.type === 'code' ? block.text : runsOf(block.text, 'html' in block ? block.html : undefined)])
  return JSON.stringify(block)
}


export const isShut = b => (b.type === 'issue' || b.type === 'doc') && /shut/i.test(b.ref)
export const isRed = b => /<span/.test(JSON.stringify(b))
export const given = body => saidPictures(blocksToMarkdown(holdPictures(body).held))
export async function save(body, text) {
  const shown = body.filter(b => !isShut(b))
  const read = await readBack(text, shown, (t, previous) => markdownToBlocks(t, { previous, reportCharts: true }))
  if (!read.ok) return { refused: read.problems.join(' ') }
  const known = new Set(shown.map(b => b.id))
  if (read.lost.length && read.body.some(b => !known.has(b.id))) return { refused: `colour: ${read.lost[0]}`, colour: true }
  return { body: withUnseen(read.body, { body, shown }), dropped: read.dropped, lost: read.lost }
}
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export function notes() {
  const found = new Map()
  return {
    note(kind, seed, says) { const now = found.get(kind) ?? { count: 0, examples: [] }; now.count++; if (now.examples.length < 6) now.examples.push(`[${seed}] ${says}`); found.set(kind, now) },
    say: () => [...found].map(([kind, { count, examples }]) => `### ${kind}: ${count}\n${examples.map(e => '  ' + e).join('\n')}`).join('\n'),
  }
}
