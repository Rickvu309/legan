export function measure(options) {
  const el = this
  const doc = el.ownerDocument
  const view = doc.defaultView
  const css = node => view.getComputedStyle(node)
  const round = n => Math.round(n * 100) / 100
  const px = text => {
    const n = parseFloat(text)
    return Number.isFinite(n) ? round(n) : null
  }
  const boxOf = node => {
    const r = node.getBoundingClientRect()
    return { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height) }
  }
  const SIDES = ['top', 'right', 'bottom', 'left']
  const sides = (style, name) => SIDES.map(side => px(style.getPropertyValue(name.replaceAll('*', side))))
  const classes = node => [...node.classList].slice(0, 3)
  const tagOf = node => node.tagName.toLowerCase() + (node.classList.length ? '.' + [...node.classList].slice(0, 2).join('.') : '')
  const canvas = new view.OffscreenCanvas(1, 1).getContext('2d')
  const SENTINEL = '#010203'
  const normal = value => {
    canvas.fillStyle = SENTINEL
    canvas.fillStyle = value
    const out = String(canvas.fillStyle)
    return out === SENTINEL && value.trim().toLowerCase() !== SENTINEL ? null : out
  }
  const paint = value => ({ raw: value, normal: normal(value) })
  const shown = node => {
    const r = node.getBoundingClientRect()
    const s = css(node)
    return r.width >= 2 && r.height >= 2 && s.visibility !== 'hidden' && s.clipPath === 'none' && s.clip === 'auto'
  }
  const firstText = () => {
    const walker = doc.createTreeWalker(el, view.NodeFilter.SHOW_TEXT, { acceptNode: t => (t.data.trim() && shown(t.parentElement) ? view.NodeFilter.FILTER_ACCEPT : view.NodeFilter.FILTER_SKIP) })
    return walker.nextNode()
  }
  const style = css(el)
  const box = boxOf(el)
  const textNode = firstText()
  const host = textNode?.parentElement ?? el
  const hostStyle = css(host)
  const family = hostStyle.fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '')
  const size = px(hostStyle.fontSize)
  const font = {
    family,
    loaded: doc.fonts ? doc.fonts.check(`${hostStyle.fontWeight} ${hostStyle.fontSize} "${family}"`) : null,
    size,
    weight: Number(hostStyle.fontWeight),
    lineHeight: hostStyle.lineHeight === 'normal' ? null : px(hostStyle.lineHeight),
    letterSpacing: hostStyle.letterSpacing === 'normal' ? 0 : px(hostStyle.letterSpacing),
    features: hostStyle.fontFeatureSettings === 'normal' ? null : hostStyle.fontFeatureSettings,
    numeric: hostStyle.fontVariantNumeric === 'normal' ? null : hostStyle.fontVariantNumeric,
    variation: hostStyle.fontVariationSettings === 'normal' ? null : hostStyle.fontVariationSettings,
  }
  let text = null
  if (textNode) {
    const range = doc.createRange()
    range.selectNodeContents(textNode)
    const rects = [...range.getClientRects()].filter(r => r.width > 0)
    const tops = []
    for (const r of rects) if (!tops.some(t => Math.abs(t - r.top) < 2)) tops.push(r.top)
    canvas.font = `${hostStyle.fontStyle} ${hostStyle.fontWeight} ${hostStyle.fontSize} ${hostStyle.fontFamily}`
    const metrics = canvas.measureText('Hg')
    const first = rects[0]
    text = {
      lines: tops.length,
      baseline: first ? round(first.bottom - metrics.fontBoundingBoxDescent) : null,
      left: first ? round(first.left) : null,
      inkTop: first ? round(first.bottom - metrics.fontBoundingBoxDescent - metrics.actualBoundingBoxAscent) : null,
      inkBottom: first ? round(first.bottom - metrics.fontBoundingBoxDescent + metrics.actualBoundingBoxDescent) : null,
    }
  }
  const clipped = []
  const nodes = [el, ...el.querySelectorAll('*')].slice(0, 300)
  for (const node of nodes) {
    const s = css(node)
    const wide = node.scrollWidth - node.clientWidth
    const tall = node.scrollHeight - node.clientHeight
    if (!(node.clientWidth > 0 && (wide > 1 || tall > 1))) continue
    const flow = s.overflowX === s.overflowY ? s.overflowX : `${s.overflowX} ${s.overflowY}`
    const kind = /auto|scroll/.test(flow) ? 'scrolls' : /hidden|clip/.test(flow) ? 'cut' : 'overflows'
    clipped.push({ where: node === el ? 'self' : tagOf(node), kind, by: Math.max(wide, tall), axis: wide > 1 ? 'x' : 'y', ellipsis: s.textOverflow === 'ellipsis' })
    if (clipped.length >= 3) break
  }
  const vw = view.innerWidth
  const vh = view.innerHeight
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  let covered = null
  let offscreen = null
  if (cx < 0 || cy < 0 || cx > vw || cy > vh) offscreen = cy < 0 ? 'above' : cy > vh ? 'below' : cx < 0 ? 'left' : 'right'
  else {
    const hit = doc.elementFromPoint(cx, cy)
    if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) covered = { by: tagOf(hit), role: hit.getAttribute('role') }
  }
  const active = doc.activeElement
  const focused = active === el || (el.contains(active) && active !== doc.body)
  const focus = focused ? {
    self: active === el,
    visible: el.matches(':focus-visible') || (active?.matches?.(':focus-visible') ?? false),
    outline: { style: css(active).outlineStyle, width: px(css(active).outlineWidth), colour: paint(css(active).outlineColor), offset: px(css(active).outlineOffset) },
    shadow: css(active).boxShadow === 'none' ? null : css(active).boxShadow,
    background: paint(css(active).backgroundColor),
  } : null
  const backdrop = []
  for (let node = el.parentElement; node && backdrop.length < 12; node = node.parentElement) {
    const bg = css(node).backgroundColor
    if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') backdrop.push(paint(bg))
  }
  let parent = el.parentElement
  while (parent && css(parent).display === 'contents') parent = parent.parentElement
  const parentStyle = parent ? css(parent) : null
  const container = parent ? {
    tag: tagOf(parent),
    box: boxOf(parent),
    padding: sides(parentStyle, 'padding-*'),
    border: sides(parentStyle, 'border-*-width'),
    display: parentStyle.display,
    direction: parentStyle.flexDirection,
    gap: [px(parentStyle.rowGap), px(parentStyle.columnGap)],
    align: parentStyle.alignItems,
    justify: parentStyle.justifyContent,
  } : null
  const radius = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(corner => {
    const value = style.getPropertyValue(`border-${corner}-radius`).split(' ')[0]
    return value.endsWith('%') ? round((parseFloat(value) / 100) * Math.min(box.width, box.height)) : px(value)
  })
  const out = {
    box,
    classes: classes(el),
    font,
    colour: paint(hostStyle.color),
    background: paint(style.backgroundColor),
    field: el.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]'),
    image: style.backgroundImage !== 'none',
    backdrop,
    radius,
    padding: sides(style, 'padding-*'),
    border: { width: sides(style, 'border-*-width'), style: style.borderTopStyle, colour: paint(style.borderTopColor) },
    shadow: style.boxShadow === 'none' ? null : style.boxShadow,
    opacity: Number(style.opacity),
    text,
    clipped,
    covered,
    offscreen,
    focus,
  }
  if (!options?.whole) return out
  const tokens = {}
  const names = new Set()
  const walk = rules => {
    for (const rule of rules) {
      if (rule.style) for (const name of rule.style) if (name.startsWith('--')) names.add(name)
      if (rule.cssRules) walk(rule.cssRules)
    }
  }
  for (const sheet of doc.styleSheets) {
    try {
      walk(sheet.cssRules)
    } catch {}
  }
  for (const name of names) {
    const value = style.getPropertyValue(name).trim()
    if (value && value.length <= 120) tokens[name] = { value, normal: /^-?[\d.]+(px|rem|em|%)?$/.test(value) ? null : normal(value) }
  }
  const themed = el.closest('[data-theme]') ?? doc.querySelector('[data-theme]')
  return {
    ...out,
    container,
    tokens,
    rootSize: px(css(doc.documentElement).fontSize),
    matches: (options.selectors ?? []).filter(selector => {
      try {
        return el.matches(selector) || host.matches(selector)
      } catch {
        return false
      }
    }),
    theme: themed?.getAttribute('data-theme') ?? (view.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
    viewport: { width: vw, height: vh, scale: view.devicePixelRatio },
  }
}

export const MEASURE = measure.toString().replace(/^measure/, 'function measure')
