export const DURATION = { instant: 80, fast: 100, base: 150, medium: 200, slow: 250, shift: 220, drawer: 320 }

export const HOVER = { open: 150, warm: 300 }

export const EASE = {
  out: 'cubic-bezier(.23, 1, .32, 1)',
  quadOut: 'cubic-bezier(.25, .46, .45, .94)',
  quartOut: 'cubic-bezier(.165, .84, .44, 1)',
  expoOut: 'cubic-bezier(.16, 1, .3, 1)',
  listShift: 'cubic-bezier(.28, .48, .04, 1)',
  inOut: 'cubic-bezier(.77, 0, .175, 1)',
  drawer: 'cubic-bezier(.32, .72, 0, 1)',
}

export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
