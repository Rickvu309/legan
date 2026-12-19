export const paint = raw => ({ raw, normal: null })

export const TOKENS = {
  '--space-1': { value: '4px' },
  '--space-1-5': { value: '6px' },
  '--space-2': { value: '8px' },
  '--panel-title-inset': { value: '18px' },
  '--control-md': { value: '28px' },
  '--text-xs': { value: '12px' },
  '--text-sm': { value: '13px' },
  '--weight-medium': { value: '500' },
  '--r-pill': { value: '9999px' },
  '--r-md': { value: '8px' },
  '--body': { value: '#2f2f31' },
  '--muted': { value: '#5c5c5e' },
  '--panel': { value: 'lch(97.94 0.5 282)' },
  '--rule': { value: '#e2e2e2' },
  '--accent': { value: '#288164' },
}

export function item({ x = 0, y = 0, width = 28, height = 28, size = 12, weight = 500, colour = '#5c5c5e', background = 'rgba(0, 0, 0, 0)', lines = 1, ...rest } = {}) {
  return {
    box: { x, y, width, height },
    classes: ['btn'],
    font: { family: 'Inter Variable', loaded: true, size, weight, lineHeight: 16, letterSpacing: 0, features: null, numeric: null, variation: null },
    colour: paint(colour),
    background: paint(background),
    image: false,
    backdrop: [paint('lch(97.94 0.5 282)')],
    radius: [9999, 9999, 9999, 9999],
    padding: [0, 10, 0, 8],
    border: { width: [0, 0, 0, 0], style: 'none', colour: paint('#000') },
    shadow: null,
    opacity: 1,
    text: lines ? { lines, baseline: y + 18, left: x + 8, inkTop: y + 9, inkBottom: y + 19 } : null,
    clipped: [],
    covered: null,
    offscreen: null,
    focus: null,
    ...rest,
  }
}

export function whole(fields = {}) {
  return {
    ...item(fields),
    container: { tag: 'div.panel-head', box: { x: 292, y: 8, width: 1140, height: 44 }, padding: [0, 8, 0, 18], border: [0, 0, 0, 0], display: 'flex', direction: 'row', gap: [6, 6], align: 'center', justify: 'normal' },
    tokens: TOKENS,
    rootSize: 16,
    matches: [],
    theme: 'light',
    viewport: { width: 1440, height: 900, scale: 2 },
  }
}
