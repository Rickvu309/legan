export const START = '<!-- proof:ci -->'
export const END = '<!-- /proof:ci -->'
const HEADING = /^#{1,6}\s*Before\s*\/?\s*after\s*$/i
const MACHINE = [/^\s*\|/, /^\s*!\[[^\]]*\]\([^)]*\)\s*$/, /^\s*No visible change:/i, /^\s*<img\b/i]

const short = sha => String(sha).slice(0, 7)

export function tableOf(pairs, urls) {
  const rows = []
  const alone = []
  for (const pair of pairs) {
    const after = urls.get(pair.after)
    const before = urls.get(pair.before)
    if (before && after) rows.push(`| ![Before: ${pair.label}](${before}) | ![After: ${pair.label}](${after}) |`)
    else if (after) alone.push(`![After only: ${pair.label}](${after})`)
  }
  const marked = pairs.filter(pair => urls.get(pair.marked)).flatMap(pair => ['', `Where ${pair.label} differs, numbered as in the list below:`, '', `![Where it differs: ${pair.label}](${urls.get(pair.marked)})`])
  return [...(rows.length ? ['| Before | After |', '| --- | --- |', ...rows] : []), ...alone, ...marked]
}

export function noteOf(pair) {
  if (pair.difference) return `- ${pair.label}: ${pair.difference}.${pair.marked ? ' The marked picture boxes and numbers each area on the after picture.' : ''}`
  return `- ${pair.label}: ${[pair.beforeError && `no before picture, ${pair.beforeError}`, pair.afterError && `no after picture, ${pair.afterError}`].filter(Boolean).join('; ')}.`
}

export function blockOf(manifest, urls) {
  const { base, head, pairs } = manifest
  const where = `on \`main\` at ${short(base)} and this branch at ${short(head)}`
  const lines = [START]
  if (pairs.length && pairs.every(pair => pair.identical)) {
    lines.push(`No visible change: CI captured ${pairs.map(pair => pair.label).join('; ')} ${where}, at the same viewport and theme, and every pair is identical, pixel for pixel.`)
  } else {
    lines.push(...tableOf(pairs, urls), '', `Captured by \`node ci/proof.mjs --ci\` ${where}, each pair at the same viewport and theme:`, '', ...pairs.map(noteOf))
  }
  lines.push(END)
  return lines.join('\n')
}

export function replaceSection(body, block) {
  const lines = String(body ?? '').split(/\r?\n/)
  const start = lines.findIndex(line => HEADING.test(line.trim()))
  if (start === -1) {
    const lead = lines.findIndex(line => line.trim().startsWith('**Proof:**'))
    const at = lead === -1 ? lines.length : lead + 1
    return [...lines.slice(0, at), '', '## Before / after', '', block, '', ...lines.slice(at)].join('\n').replace(/\n{3,}/g, '\n\n')
  }
  const level = lines[start].trim().match(/^#+/)[0].length
  const next = lines.findIndex((line, at) => at > start && new RegExp(`^#{1,${level}}\\s`).test(line.trim()))
  const end = next === -1 ? lines.length : next
  const inside = lines.slice(start + 1, end)
  const open = inside.indexOf(START)
  const close = inside.indexOf(END)
  const kept = open !== -1 && close > open
    ? [...inside.slice(0, open), ...inside.slice(close + 1)]
    : inside.filter(line => !MACHINE.some(pattern => pattern.test(line)))
  const prose = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  const section = ['', ...(prose ? [prose, ''] : []), block, '']
  return [...lines.slice(0, start + 1), ...section, ...lines.slice(end)].join('\n')
}
