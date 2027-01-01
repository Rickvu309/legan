export const START = '<!-- proof:ci -->'
export const END = '<!-- /proof:ci -->'
const HEADING = /^#{1,6}\s*Before\s*\/?\s*after\s*$/i
const MACHINE = [/^\s*\|/, /^\s*!\[[^\]]*\]\([^)]*\)\s*$/, /^\s*No visible change:/i, /^\s*<img\b/i]

const short = sha => String(sha).slice(0, 7)
const cell = text => String(text).replace(/[\\|]/g, '\\$&').replace(/\s+/g, ' ')
const stopped = (pair, side) => pair[`${side}Play`] ? `${side}: the play stopped at ${pair[`${side}Play`]}` : ''
const stops = pair => ['before', 'after'].map(side => stopped(pair, side)).filter(Boolean)
const repeats = pair => ['before', 'after'].filter(side => pair[`${side}Spots`]).map(side => `${side}: the words stand ${pair[`${side}Spots`]} times on the page, shot at the first`)

export const shownPair = pair => !pair.identical || stops(pair).length > 0

export function lineOf(pair) {
  const what = `${pair.restIdentical ? 'identical at rest; after the play, ' : ''}${pair.difference ?? [pair.beforeError, pair.afterError].filter(Boolean).join('; ')}`
  return [`${pair.label}: ${what}`, ...stops(pair), ...repeats(pair), ...(pair.marked ? [`marked in ${pair.marked}`] : []), ...(pair.markedError ? [`could not mark it: ${pair.markedError}`] : [])].join('; ')
}

export function tableOf(pairs, urls) {
  const annotated = []
  const rows = []
  const alone = []
  for (const pair of pairs) {
    if (!shownPair(pair)) continue
    const after = urls.get(pair.after)
    const before = urls.get(pair.before)
    const marked = urls.get(pair.marked)
    const caption = side => pair[`${side}Play`] ? ` The play stopped at ${cell(pair[`${side}Play`])}` : ''
    if (marked) annotated.push(`![Annotated ${before ? 'before and after' : 'after only'}: ${pair.label}](${marked})`, '')
    if (before && after) rows.push(`| ![Before: ${pair.label}](${before})${caption('before')} | ![After: ${pair.label}](${after})${caption('after')} |`)
    else if (after) alone.push(`![After only: ${pair.label}](${after})${caption('after')}`)
  }
  return [...annotated, ...(rows.length ? ['| Before | After |', '| --- | --- |', ...rows] : []), ...alone]
}

export function noteOf(pair) {
  const play = stops(pair).map(stop => ` ${stop[0].toUpperCase()}${stop.slice(1)}; the picture shows the page where it stopped.`).join('') + repeats(pair).map(said => ` ${said[0].toUpperCase()}${said.slice(1)}.`).join('')
  const rest = pair.restIdentical ? 'identical at rest, so CI compared it after the play: ' : ''
  const marked = pair.marked ? ' The annotated picture above the table numbers each note on both sides.' : pair.markedError ? ` Not marked: ${pair.markedError}.` : ''
  if (pair.difference) return `- ${pair.label}: ${rest}${pair.difference}.${play}${marked}`
  return `- ${pair.label}: ${rest}${[pair.beforeError && `no before picture, ${pair.beforeError}`, pair.afterError && `no after picture, ${pair.afterError}`].filter(Boolean).join('; ')}.${play}${marked}`
}

export function blockOf(manifest, urls) {
  const { base, head, pairs } = manifest
  const where = `on \`main\` at ${short(base)} and this branch at ${short(head)}`
  const lines = [START]
  if (pairs.length && pairs.every(pair => pair.identical && !stops(pair).length)) {
    lines.push(`No visible change: CI captured ${pairs.map(pair => pair.label).join('; ')} ${where}, at the same viewport and theme, and every pair is identical, pixel for pixel${pairs.some(pair => pair.alsoPlayed) ? ', each story at rest and after its play' : ''}.`)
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
