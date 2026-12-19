export const SCALED_BELOW = 0.9
export const SCALED_ALLOWED = ['.dk-slide-canvas']

export function measureScaledText(below, allowed = [], win = window) {
  const doc = win.document
  const style = el => win.getComputedStyle(el)
  const SVG = 'http://www.w3.org/2000/svg'
  const RESIZING = /^(transform|scale|rotate|zoom)$/
  const moving = doc.getAnimations()
    .filter(animation => animation.playState === 'running' && animation.effect?.target)
    .filter(animation => animation.effect.getKeyframes().some(frame => Object.keys(frame).some(key => RESIZING.test(key))))
    .map(animation => animation.effect.target)
  const ownText = el => [...el.childNodes].filter(node => node.nodeType === 3).map(node => node.nodeValue).join(' ').replace(/\s+/g, ' ').trim()
  const visible = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })
  const boxOf = el => {
    let box = el
    if (el.namespaceURI === SVG) {
      while (box.ownerSVGElement) box = box.ownerSVGElement
      return box
    }
    while (box.parentElement && ['inline', 'contents'].includes(style(box).display)) box = box.parentElement
    return box
  }
  const layoutSize = box => {
    const s = style(box)
    const sum = (...names) => names.reduce((total, name) => total + (parseFloat(s[name]) || 0), 0)
    const extra = s.boxSizing === 'border-box' ? [0, 0]
      : [sum('paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'), sum('paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth')]
    const width = parseFloat(s.width), height = parseFloat(s.height)
    return Number.isFinite(width) && Number.isFinite(height)
      ? [width + extra[0], height + extra[1]]
      : [box.offsetWidth, box.offsetHeight]
  }
  const label = (el, text) => {
    const role = el.getAttribute('role')
    const name = role ? '[role=' + role + ']' : el.tagName.toLowerCase()
    const part = el.classList[0] ? name + '.' + el.classList[0] : name
    const words = text.split(' ').slice(0, 6).join(' ')
    return { part, words: words.length > 48 ? words.slice(0, 47) + '…' : words }
  }
  const found = []
  let checked = 0
  for (const el of doc.body.querySelectorAll('*')) {
    const text = ownText(el)
    if (!text) continue
    if (el.offsetWidth >= 20 && el.getBoundingClientRect().width / el.offsetWidth >= 0.95) {
      checked++
      continue
    }
    if (!visible(el)) continue
    const box = boxOf(el)
    const rect = box.getBoundingClientRect()
    const [width, height] = layoutSize(box)
    if (!(width > 0) || !rect.width || !rect.height) continue
    if (moving.some(target => target.contains(box))) continue
    checked++
    const scale = height > 0 ? Math.sqrt((rect.width * rect.height) / (width * height)) : rect.width / width
    if (scale >= below) continue
    if (style(el).textRendering.toLowerCase() === 'geometricprecision') continue
    const allow = allowed.find(selector => el.closest(selector)) ?? null
    found.push({ ...label(el, text), scale: Math.round(scale * 100) / 100, allow })
  }
  return { checked, found }
}

export function scaledTextParts(found) {
  const parts = new Map()
  for (const { part, words, scale } of found) {
    const group = parts.get(part) ?? { part, words, count: 0, min: scale, max: scale }
    group.count++
    group.min = Math.min(group.min, scale)
    group.max = Math.max(group.max, scale)
    parts.set(part, group)
  }
  return [...parts.values()]
}

export function scaledTextFault(found) {
  if (!found.length) return ''
  const scale = ({ min, max }) => min === max ? min.toFixed(2) : min.toFixed(2) + ' to ' + max.toFixed(2)
  const lines = scaledTextParts(found).map(group =>
    `${group.part} "${group.words}" at ${scale(group)}${group.count > 1 ? ` (${group.count} elements)` : ''}`)
  return `Text painted below ${SCALED_BELOW} scale without text-rendering: geometricPrecision: ${lines.join('; ')}. `
    + 'Set text-rendering: geometricPrecision on the scaled layer (allow list: SCALED_ALLOWED in app/scripts/scaled-text.mjs).'
}

export function unusedAllowed(allowed, matched) {
  return allowed.filter(selector => !matched.has(selector)).map(selector =>
    `Scaled text: allow entry ${selector} matched nothing in a run of the whole catalog, so it can be deleted from SCALED_ALLOWED in app/scripts/scaled-text.mjs`)
}
