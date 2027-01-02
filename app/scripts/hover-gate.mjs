import { transform } from 'lightningcss'
import postcss from 'postcss'

const gate = '(hover: hover) and (pointer: fine)'
const fallback = 'not all and ' + gate

function gated(rule) {
  for (let parent = rule.parent; parent; parent = parent.parent) {
    if (parent.name === 'media' && parent.params.split(',').every(query =>
      !/^\s*not\b/i.test(query) && /\(\s*(?:any-)?hover\s*:\s*hover\s*\)/i.test(query))) return true
  }
  return false
}

function hasHover(selector) {
  return selector.some(part => part.kind === 'hover' ||
    part.kind !== 'not' && (part.selectors ?? part.of)?.some(hasHover))
}

const impossibleHover = [
  { type: 'pseudo-class', kind: 'root' },
  { type: 'pseudo-class', kind: 'not', selectors: [[{ type: 'universal' }]] },
]

function withoutHover(selector) {
  let matches = true
  for (const part of selector) {
    if (part.kind === 'hover') matches = false
    const list = part.selectors ?? part.of
    if (!list || part.kind === 'not' || !list.some(hasHover)) continue
    const kept = list.filter(withoutHover)
    if (!kept.length) matches = false
    const coversHover = kept.some(branch => branch.some(node =>
      ['class', 'id', 'attribute'].includes(node.type) || node.type === 'pseudo-class' && !node.selectors))
    for (const branch of list) {
      if (kept.includes(branch)) continue
      if (kept.length && (part.kind === 'where' || coversHover && branch.length === 1 && branch[0].kind === 'hover')) continue
      kept.push(branch.flatMap(node => node.kind === 'hover' ? impossibleHover : node))
    }
    if (part.of) part.of = kept
    else part.selectors = kept
  }
  return matches
}

function split(rule) {
  if (!/:hover\b/i.test(rule.selector) || gated(rule)) return
  const plain = []
  const hover = []
  for (const selector of rule.selectors) {
    const relative = /^[>+~]/.test(selector)
    let found = false
    let keep = false
    const result = transform({
      filename: 'selector.css',
      code: Buffer.from((relative ? '& ' : '') + selector + '{x:y}'),
      visitor: {
        Selector(nodes) {
          found = hasHover(nodes)
          if (!found) return
          keep = withoutHover(nodes)
          return nodes
        },
      },
    })
    if (!found) plain.push(selector)
    else {
      hover.push(selector)
      if (keep) plain.push(postcss.parse(result.code).first.selector)
    }
  }
  if (!hover.length) return
  const media = postcss.atRule({ name: 'media', params: gate, source: rule.source })
  media.append(rule.clone({ selectors: hover }))
  rule.after(media)
  if (plain.length) rule.selectors = plain
  else rule.remove()
}

export const hoverGate = {
  postcssPlugin: 'legan-hover-gate',
  Once(root) {
    root.walkAtRules('media', media => {
      if (['(hover: none)', '(hover: none) and (pointer: coarse)', 'not (hover: hover)'].includes(media.params)) media.params = fallback
    })
    root.walkRules(split)
  },
}
