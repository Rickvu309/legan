import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decode } from '../../proof/png.mjs'
import { crop, writeStrip } from './strip.mjs'

export const FILM_FORMAT = 'legan-film/1'
export const FRAMES = 8
export const CUT_MS = 1000
export const SCRIPTED_AT = 4
const PAD = 24
const STEADY_PX = 1

export const LAYOUT_PROPERTIES = [
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'top', 'right', 'bottom', 'left', 'inset',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding', 'padding-top', 'padding-right',
  'padding-bottom', 'padding-left', 'border-width', 'gap', 'row-gap', 'column-gap', 'flex-basis', 'flex-grow',
  'grid-template-rows', 'grid-template-columns', 'font-size', 'line-height', 'letter-spacing',
]

export const LIMITS = [
  'Only motion the browser runs as an animation is held and sampled: CSS transitions, CSS animations and Web Animations.',
  'Motion driven by JavaScript (requestAnimationFrame loops, timers, smooth scrolling) runs in real time during the step and is not held. An element whose inline style took 4 or more values, or that scrolled 4 or more times, is named under notSeekable; script motion that does neither goes unnoticed. None of it is drawn as if it were timed.',
  'A film holds one step a person takes and cuts at 1000ms. It cannot record a change that arrives later from the server, and an animation script starts after the step returns, such as from a finished handler, stays frozen at its first frame.',
  'Reduced motion is turned off for the film. Every finite animation that switch starts, such as an entrance already on the page, is finished first, so the before frame matches a shot. Loops keep running and are not drawn as timed.',
  'The frames are sampled states in virtual time. They prove values and geometry, not how the motion felt, and they cannot show dropped frames.',
]

const KEYWORD_EASINGS = {
  ease: 'cubic-bezier(0.25,0.1,0.25,1)',
  'ease-in': 'cubic-bezier(0.42,0,1,1)',
  'ease-out': 'cubic-bezier(0,0,0.58,1)',
  'ease-in-out': 'cubic-bezier(0.42,0,0.58,1)',
  'step-start': 'steps(1,start)',
  'step-end': 'steps(1,end)',
}

export function easingKey(text) {
  const plain = String(text ?? '').trim().toLowerCase()
  const expanded = KEYWORD_EASINGS[plain] ?? plain
  return expanded.replace(/\s+/g, '').replace(/-?\d*\.?\d+(e-?\d+)?/g, n => String(Number(n)))
}

export function durationMs(text) {
  const found = /^(-?\d*\.?\d+)(ms|s)$/.exec(String(text ?? '').trim())
  if (!found) return null
  return Number(found[1]) * (found[2] === 's' ? 1000 : 1)
}

export function sampleTimes(end) {
  if (!(end > 0)) return [0]
  return Array.from({ length: FRAMES }, (_, i) => Math.round((end * i) / (FRAMES - 1)))
}

export function spanOf(records) {
  const ends = records.map(r => (r.iterations === 'loop' ? r.delay + r.duration : r.delay + r.duration * r.iterations)).filter(Number.isFinite)
  const longest = ends.length ? Math.max(...ends) : 0
  return { end: Math.min(longest, CUT_MS), cut: longest > CUT_MS, longest }
}

export const labelOf = r => `${r.properties.join(', ')} ${r.duration}ms${r.delay ? ` after ${r.delay}ms` : ''} ${r.easing}${r.iterations === 'loop' ? ' looping' : ''} on ${r.target}`

export function unionBox(boxes, viewport, pad = PAD) {
  const real = boxes.filter(b => b && b.width > 0 && b.height > 0)
  if (!real.length) return { x: 0, y: 0, width: viewport.width, height: viewport.height }
  const left = Math.max(0, Math.floor(Math.min(...real.map(b => b.x)) - pad))
  const top = Math.max(0, Math.floor(Math.min(...real.map(b => b.y)) - pad))
  const right = Math.min(viewport.width, Math.ceil(Math.max(...real.map(b => b.x + b.width)) + pad))
  const bottom = Math.min(viewport.height, Math.ceil(Math.max(...real.map(b => b.y + b.height)) + pad))
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) }
}

const START = `(() => {
  const prep = { before: new Set(document.getAnimations()), styles: new Map(), scrolls: new Map() }
  prep.observer = new MutationObserver(list => { for (const m of list) prep.styles.set(m.target, (prep.styles.get(m.target) ?? new Set()).add(m.target.getAttribute('style'))) })
  prep.observer.observe(document, { attributes: true, attributeFilter: ['style'], subtree: true })
  prep.onScroll = event => { const at = event.target === document ? document.scrollingElement : event.target; prep.scrolls.set(at, (prep.scrolls.get(at) ?? 0) + 1) }
  addEventListener('scroll', prep.onScroll, true)
  globalThis.__verifyFilm = { prep, anims: null, targets: [], scripted: [], frames: [], watch: [] }
})()`

const COLLECT = `(() => {
  const film = globalThis.__verifyFilm
  if (!film) return null
  const { prep } = film
  prep.observer.disconnect()
  removeEventListener('scroll', prep.onScroll, true)
  const kebab = s => s.startsWith('--') ? s : s.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
  const describe = el => {
    if (!el || el.nodeType !== 1) return String(el)
    const id = el.id ? '#' + el.id : ''
    const classes = [...el.classList].slice(0, 2).map(c => '.' + c).join('')
    return el.localName + id + classes
  }
  film.describe = describe
  film.anims = document.getAnimations().filter(a => !prep.before.has(a) && a.effect && a.effect.target)
  film.targets = [...new Set(film.anims.map(a => a.effect.target))]
  const skip = ['offset', 'computedOffset', 'easing', 'composite']
  const records = film.anims.map(a => {
    const timing = a.effect.getComputedTiming()
    const keyframes = a.effect.getKeyframes()
    const keys = [...new Set(keyframes.flatMap(f => Object.keys(f).filter(k => !skip.includes(k))))]
    const first = keyframes[0] ?? {}
    const last = keyframes.at(-1) ?? {}
    const effectEasing = a.effect.getTiming().easing
    return {
      kind: a instanceof CSSTransition ? 'transition' : a instanceof CSSAnimation ? 'animation' : 'web-animation',
      name: a instanceof CSSTransition ? a.transitionProperty : a instanceof CSSAnimation ? a.animationName : (a.id || null),
      target: describe(a.effect.target) + (a.effect.pseudoElement ?? ''),
      element: film.targets.indexOf(a.effect.target),
      properties: a instanceof CSSTransition ? [a.transitionProperty] : keys.map(kebab),
      from: Object.fromEntries(keys.map(k => [kebab(k), first[k] ?? null])),
      to: Object.fromEntries(keys.map(k => [kebab(k), last[k] ?? null])),
      duration: Number(timing.duration) || 0,
      delay: timing.delay,
      easing: effectEasing !== 'linear' || !keyframes.length ? effectEasing : (first.easing ?? 'linear'),
      iterations: timing.iterations === Infinity ? 'loop' : timing.iterations,
      fill: timing.fill,
    }
  })
  const scripted = [
    ...[...prep.styles].filter(([el, seen]) => seen.size >= ${SCRIPTED_AT} && el.isConnected && !film.targets.includes(el)).map(([el, seen]) => ({ el, what: 'style set to ' + seen.size + ' values by script' })),
    ...[...prep.scrolls].filter(([el, n]) => n >= ${SCRIPTED_AT} && el && el.nodeType === 1).map(([el, n]) => ({ el, what: 'scrolled ' + n + ' times' })),
  ]
  film.scripted = scripted.map(s => s.el)
  const watch = new Set()
  for (const target of film.targets) {
    for (let up = target.parentElement; up; up = up.parentElement) watch.add(up)
    for (const sibling of [...(target.parentElement?.children ?? [])].slice(0, 50)) if (sibling !== target) watch.add(sibling)
  }
  film.watch = [...watch].filter(el => el instanceof HTMLElement)
  return {
    records,
    notSeekable: scripted.map(s => ({ target: describe(s.el), what: s.what })),
    viewport: { width: innerWidth, height: innerHeight, scrollX, scrollY, dpr: devicePixelRatio },
  }
})()`

const seekScript = t => `(() => {
  const film = globalThis.__verifyFilm
  for (const a of film.anims) { try { a.currentTime = ${t} } catch {} }
  const round = n => Math.round(n * 100) / 100
  const rects = new Map()
  for (const el of document.querySelectorAll('*')) {
    const r = el.getBoundingClientRect()
    rects.set(el, { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height) })
  }
  const layout = film.watch.map(el => el.isConnected ? [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight].join(',') : 'gone')
  const own = film.targets.map(el => el instanceof HTMLElement ? [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight].join(',') : '')
  film.frames.push({ t: ${t}, rects, layout, own })
  return film.targets.map(el => rects.get(el) ?? null)
})()`

const SETTLE = `(() => {
  const film = globalThis.__verifyFilm
  const changed = list => list.map((_, i) => film.frames.some(f => f.layout[i] !== film.frames[0].layout[i]))
  const moved = changed(film.watch)
  const ownMoved = film.targets.map((_, i) => film.frames.some(f => f.own[i] !== film.frames[0].own[i]))
  return film.targets.map((target, i) => ({
    layoutMoved: film.watch.filter((el, w) => moved[w] && (el.contains(target) || el.parentElement === target.parentElement)).map(el => (el.contains(target) ? 'ancestor ' : 'sibling ') + film.describe(el)),
    ownLayoutMoved: ownMoved[i],
  }))
})()`

const finalScript = records => `(() => {
  const film = globalThis.__verifyFilm
  return ${JSON.stringify(records.map(r => ({ element: r.element, properties: r.properties })))}.map(r => {
    const el = film.targets[r.element]
    if (!el || !el.isConnected) return null
    const style = getComputedStyle(el)
    return Object.fromEntries(r.properties.map(p => [p, style.getPropertyValue(p)]))
  })
})()`

const BEFORE_MEDIA = `(() => { globalThis.__verifyMediaPrior = new Set(document.getAnimations()) })()`

const AFTER_MEDIA = `new Promise(done => {
  let once = false
  const settle = () => {
    if (once) return
    once = true
    const prior = globalThis.__verifyMediaPrior ?? new Set()
    delete globalThis.__verifyMediaPrior
    let finished = 0
    for (const a of document.getAnimations()) {
      if (prior.has(a) || !Number.isFinite(a.effect?.getComputedTiming().endTime)) continue
      try { a.finish(); finished++ } catch {}
    }
    done(finished)
  }
  requestAnimationFrame(settle)
  setTimeout(settle, 100)
})`

const RELEASE = `(() => {
  const film = globalThis.__verifyFilm
  for (const a of film?.anims ?? []) { try { a.finish() } catch {} }
})()`

const MATCH = `function () {
  const film = globalThis.__verifyFilm
  if (!film || !film.anims) return null
  const holds = el => el && (el === this || this.contains(el))
  return {
    animations: film.anims.map((a, i) => holds(a.effect.target) ? i : -1).filter(i => i >= 0),
    scripted: film.scripted.map((el, i) => holds(el) ? i : -1).filter(i => i >= 0),
    boxes: film.frames.map(f => f.rects.get(this) ?? null),
  }
}`

export function createFilm({ page, dir }) {
  let last = null

  const switchMedia = async features => {
    await page.js(BEFORE_MEDIA)
    await page.cdp.send('Emulation.setEmulatedMedia', { features })
    return page.js(AFTER_MEDIA)
  }
  const media = reduced => switchMedia([{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }])

  const viewportShot = async viewport => {
    const { data } = await page.cdp.send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: false,
      clip: { x: viewport.scrollX, y: viewport.scrollY, width: viewport.width, height: viewport.height, scale: 1 / viewport.dpr },
    })
    return decode(Buffer.from(data, 'base64'))
  }

  const axOf = async index => {
    try {
      const { result } = await page.cdp.send('Runtime.evaluate', { expression: `globalThis.__verifyFilm.targets[${index}]` })
      if (!result.objectId) return null
      const { nodes } = await page.cdp.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false })
      const node = nodes.find(n => !n.ignored)
      const role = node?.role?.value
      if (!role || ['generic', 'none', 'StaticText'].includes(role)) return null
      return { role, name: String(node.name?.value ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) }
    } catch {
      return null
    }
  }

  const record = async ({ step, base, act, locate }) => {
    const firstView = await page.js('({ width: innerWidth, height: innerHeight, scrollX, scrollY, dpr: devicePixelRatio })')
    await media(step.reduced)
    await page.cdp.send('Animation.enable')
    await page.cdp.send('Animation.setPlaybackRate', { playbackRate: 0 })
    let collected, beforeImage, afterImage, clip, times, span, rectsByTarget, settled, finals, cropBoxes
    const frames = []
    try {
      try {
        beforeImage = await viewportShot(firstView)
        await page.js(START)
        await act(step.inner)
        collected = await page.js(COLLECT)
        if (!collected) throw new Error('the page changed while the step ran, so the film lost what it started; film a step that stays on the page')
        span = spanOf(collected.records)
        times = sampleTimes(span.end)
        rectsByTarget = []
        const shots = []
        for (const t of times) {
          rectsByTarget.push(await page.js(seekScript(t)))
          shots.push(await viewportShot(collected.viewport))
        }
        cropBoxes = []
        for (const target of step.targets) {
          const id = await locate(target.role, target.name)
          const boxes = await page.onNode(id, MATCH).then(found => found?.boxes ?? [])
          cropBoxes.push({ target: `${target.role} ${target.name}`, boxes })
        }
        clip = unionBox(step.targets.length ? cropBoxes.flatMap(c => c.boxes) : rectsByTarget.flat(), collected.viewport)
        times.forEach((t, i) => frames.push({ label: `${t}ms`, image: crop(shots[i], clip) }))
        settled = await page.js(SETTLE)
      } finally {
        await page.cdp.send('Animation.setPlaybackRate', { playbackRate: 1 }).catch(() => {})
        await page.js(RELEASE).catch(() => {})
      }
      await page.quiet()
      finals = await page.js(finalScript(collected.records)).catch(() => collected.records.map(() => null))
      afterImage = crop(await viewportShot(collected.viewport), clip)
    } finally {
      await switchMedia([]).catch(() => page.cdp.send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {}))
      await page.cdp.send('Animation.disable').catch(() => {})
    }
    const roles = []
    for (let i = 0; i < settled.length; i++) roles.push(await axOf(i))
    const elements = settled.map((info, i) => ({
      target: collected.records.find(r => r.element === i)?.target.replace(/::.*$/, '') ?? `element ${i}`,
      ...(roles[i] ? { role: roles[i].role, label: roles[i].name } : {}),
      start: rectsByTarget[0][i],
      end: rectsByTarget.at(-1)[i],
      layoutMoved: info.layoutMoved,
      ownLayoutMoved: info.ownLayoutMoved,
      animations: collected.records.map((r, at) => ({ r, at })).filter(({ r }) => r.element === i).map(({ r, at }) => ({
        kind: r.kind, name: r.name, target: r.target, properties: r.properties, duration: r.duration, delay: r.delay,
        easing: r.easing, iterations: r.iterations, fill: r.fill, from: r.from, to: r.to, final: finals[at],
      })),
    }))
    const layoutProperties = [...new Set(collected.records.flatMap(r => r.properties.filter(p => LAYOUT_PROPERTIES.includes(p))))]
    const strip = `${base}.png`
    const shape = writeStrip(join(dir, strip), [
      { label: 'before', image: crop(beforeImage, clip) },
      ...frames,
      { label: 'after', image: afterImage },
    ])
    const summary = [
      ...collected.records.map(labelOf),
      ...collected.notSeekable.map(s => `${s.target}: ${s.what}; driven by JavaScript, so not held and not drawn as timed`),
      ...elements.filter(e => e.layoutMoved.length).map(e => `${e.target} moved the layout of ${e.layoutMoved.join(', ')}`),
      ...(span.cut ? [`cut at ${CUT_MS}ms; the longest motion runs ${span.longest}ms`] : []),
    ]
    const facts = {
      format: FILM_FORMAT,
      name: step.name,
      step: step.inner.said,
      reduced: step.reduced,
      strip,
      labels: ['before', ...times.map(t => `${t}ms`), 'after'],
      times,
      cut: span.cut,
      clip,
      stripSize: shape,
      elements,
      layoutProperties,
      notSeekable: collected.notSeekable,
      targets: cropBoxes,
      summary: summary.length ? summary : ['nothing animated'],
      limits: LIMITS,
    }
    writeFileSync(join(dir, `${base}.json`), JSON.stringify(facts, null, 2) + '\n')
    last = { name: step.name, reduced: step.reduced, records: collected.records, notSeekable: collected.notSeekable, times }
    const count = collected.records.length
    const said = [
      `${count} animation${count === 1 ? '' : 's'} held at 0 and sampled at ${times.join(', ')}ms${step.reduced ? ' with reduced motion' : ''}`,
      ...facts.summary,
    ]
    return { shot: strip, film: `${base}.json`, picked: said.join('; ') }
  }

  const matched = async id => {
    if (!last) throw new Error('no film yet; run a film step before moved, still or steady')
    const found = await page.onNode(id, MATCH)
    if (!found) throw new Error(`the page changed since film "${last.name}", so it no longer knows what moved; film again on this page`)
    return found
  }

  const token = async value => {
    if (!value?.startsWith('--')) return value
    const resolved = await page.js(`getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(value)}).trim()`)
    if (!resolved) throw new Error(`the page defines no ${value}`)
    return resolved
  }

  const who = step => `${step.role} "${step.name}"`

  const moved = async (step, id) => {
    const found = await matched(id)
    const records = found.animations.map(i => last.records[i])
    const scripted = found.scripted.map(i => last.notSeekable[i])
    const where = `in film "${last.name}"`
    if (!records.length) {
      if (scripted.length) throw new Error(`${who(step)} was not seekable ${where}: ${scripted.map(s => `${s.target} ${s.what}`).join('; ')}. Motion driven by JavaScript is not held, so moved cannot check ${step.property}`)
      throw new Error(`nothing on or inside ${who(step)} animated ${where}${last.reduced ? ' with reduced motion' : ''}; expected ${step.property}${step.duration ? ` ${step.duration}` : ''}${step.easing ? ` ${step.easing}` : ''}`)
    }
    const withProperty = records.filter(r => r.properties.includes(step.property))
    if (!withProperty.length) throw new Error(`${who(step)} did not animate ${step.property} ${where}; what animated there: ${records.map(labelOf).join('; ')}`)
    const wantMs = step.duration ? durationMs(await token(step.duration)) : null
    if (step.duration && wantMs === null) throw new Error(`${step.duration} is not a duration; the page gives ${await token(step.duration)}`)
    const wantEase = step.easing ? easingKey(await token(step.easing)) : null
    const fits = r => (wantMs === null || Math.abs(r.duration - wantMs) < 0.5) && (wantEase === null || easingKey(r.easing) === wantEase)
    const hit = withProperty.find(fits)
    if (!hit) {
      const expected = [step.duration && `${wantMs}ms${step.duration.startsWith('--') ? ` (${step.duration})` : ''}`, step.easing && `${wantEase}${step.easing.startsWith('--') ? ` (${step.easing})` : ''}`].filter(Boolean).join(' ')
      throw new Error(`${who(step)} animated ${step.property} ${where}, but not as expected: expected ${expected}, found ${withProperty.map(labelOf).join('; ')}`)
    }
    return { picked: labelOf(hit) }
  }

  const still = async (step, id) => {
    const found = await matched(id)
    const records = found.animations.map(i => last.records[i])
    const scripted = found.scripted.map(i => last.notSeekable[i])
    if (records.length || scripted.length) {
      throw new Error(`${who(step)} should stay still in film "${last.name}"${last.reduced ? ' with reduced motion' : ''}, but ${[...records.map(labelOf), ...scripted.map(s => `${s.target} ${s.what}`)].join('; ')}`)
    }
    return { picked: `nothing on or inside it animated in film "${last.name}"` }
  }

  const steady = async (step, id) => {
    const { boxes } = await matched(id)
    const first = boxes[0]
    if (!first) throw new Error(`${who(step)} was not on the page at 0ms in film "${last.name}"`)
    let worst = { by: 0 }
    boxes.forEach((box, i) => {
      if (!box) {
        worst = { by: Infinity, at: last.times[i], gone: true }
        return
      }
      for (const key of ['x', 'y', 'width', 'height']) {
        const by = Math.abs(box[key] - first[key])
        if (by > worst.by && !worst.gone) worst = { by, key, from: first[key], to: box[key], at: last.times[i] }
      }
    })
    if (worst.gone) throw new Error(`${who(step)} left the page at ${worst.at}ms in film "${last.name}"; expected it to stay in place`)
    if (worst.by > STEADY_PX) throw new Error(`${who(step)} moved ${Math.round(worst.by * 100) / 100}px in film "${last.name}" (${worst.key} ${worst.from} to ${worst.to} at ${worst.at}ms); expected at most ${STEADY_PX}px`)
    return { picked: `moved at most ${Math.round(worst.by * 100) / 100}px over ${boxes.length} frames` }
  }

  return { record, moved, still, steady }
}
