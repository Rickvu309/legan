export const norm = (s: unknown): string => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')

const HIDE = 0xE000
const hide = (text: string) => text.replace(/\\([\\`*_{}[\]()#+\-.!~|>])/g, (_: string, c: string) => String.fromCharCode(HIDE + c.charCodeAt(0)))
const show = (text: string) => text.replace(/[\uE000-\uE07F]/g, c => String.fromCharCode(c.charCodeAt(0) - HIDE))

const FENCE = /^\s*(```|~~~)/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const TABLE_RULE = /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-*:?\s*$/
const LEAD = /^\s*(>\s?|#{1,6}(\s+|$)|[-*+]\s+|\d+[.)]\s+|\[[ xX]\]\s+)/

function cells(line: string) {
  if (!line.trim().startsWith('|')) return line
  if (TABLE_RULE.test(line)) return ''
  return line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()).filter(Boolean).join(', ')
}

function unlead(line: string) {
  let rest = line
  for (let before = ''; before !== rest;) { before = rest; rest = rest.replace(LEAD, '') }
  return rest
}

const inline = (text: string) => text
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
  .replace(/(`+)(.+?)\1/g, '$2')
  .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
  .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '$1')
  .replace(/(^|[^\w*])\*(?=\S)([^*]+?)(?<=\S)\*(?!\w)/g, '$1$2')
  .replace(/(^|[^\w])_(?=\S)([^_]+?)(?<=\S)_(?!\w)/g, '$1$2')

export function plainLine(line: unknown): string {
  const text = hide(String(line ?? ''))
  if (FENCE.test(text) || RULE.test(text)) return ''
  return show(inline(unlead(cells(text)))).replace(/\s+/g, ' ').trim()
}

const AROUND = 24

export function matchedLine(lines: readonly unknown[] | null | undefined, toks: readonly string[]): string | undefined {
  const plain = (lines ?? []).flatMap(text => String(text).split('\n')).map(plainLine).filter(Boolean)
  const found = plain.map(line => ({ line, folded: norm(line) })).map(x => ({ ...x, n: toks.filter(t => x.folded.includes(t)).length })).filter(x => x.n > 0)
  if (!found.length) return undefined
  const best = found.reduce((a, b) => (b.n > a.n ? b : a))
  const at = Math.min(...toks.map(t => best.folded.indexOf(t)).filter(i => i >= 0))
  const start = at > AROUND ? best.line.lastIndexOf(' ', at - AROUND) + 1 : 0
  return (start > 0 ? '…' : '') + best.line.slice(start)
}
