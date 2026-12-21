import { expect, waitFor } from 'storybook/test'

const camel = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
const finite = a => a.effect?.getComputedTiming().iterations !== Infinity
const describe = el => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '')

function tokenValue(value) {
  if (typeof value !== 'string' || !value.startsWith('--')) return value
  return getComputedStyle(document.documentElement).getPropertyValue(value).trim()
}

function ms(value) {
  const v = tokenValue(value)
  if (typeof v === 'number') return v
  const n = parseFloat(v)
  return v.trim().endsWith('ms') ? n : n * 1000
}

function sameEasing(actual, wanted) {
  const numbers = s => s.match(/-?\d*\.?\d+/g)?.map(Number) || []
  const kind = s => s.replace(/\(.*$/, '').trim()
  if (kind(actual) !== kind(wanted)) return false
  const a = numbers(actual)
  const b = numbers(wanted)
  return a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) < 1e-3)
}

const longhandOf = (key, property) => key === camel(property) || key === property || key.startsWith(camel(property))

function animates(animation, property) {
  if (animation.transitionProperty) return longhandOf(animation.transitionProperty, property) || animation.transitionProperty.startsWith(property + '-')
  return animation.effect.getKeyframes().some(frame => Object.keys(frame).some(key => longhandOf(key, property)))
}

function easingOf(animation) {
  const timing = animation.effect.getTiming().easing
  if (timing && timing !== 'linear') return timing
  return animation.effect.getKeyframes().find(frame => frame.easing && frame.easing !== 'linear')?.easing || timing
}

function oneShotStyles(root) {
  const found = []
  for (const el of [root, ...root.querySelectorAll('*')]) {
    const cs = getComputedStyle(el)
    if (cs.animationName === 'none') continue
    const names = cs.animationName.split(',').map(s => s.trim())
    const durations = cs.animationDuration.split(',').map(s => ms(s.trim()))
    const counts = cs.animationIterationCount.split(',').map(s => s.trim())
    names.forEach((name, i) => {
      const duration = durations[i % durations.length]
      if (name !== 'none' && duration > 0 && counts[i % counts.length] !== 'infinite') found.push(describe(el) + ' plays ' + name)
    })
  }
  return found
}

const SETTLE_ROUNDS = 50
const running = (el, options) => el.getAnimations(options).filter(a => finite(a) && a.playState === 'running')
const nextFrame = el => new Promise(done => (el.defaultView ?? el.ownerDocument.defaultView).requestAnimationFrame(() => done()))

export async function settled(el, options) {
  for (let round = 0; round < SETTLE_ROUNDS; round++) {
    let left = running(el, options)
    if (!left.length) {
      await nextFrame(el)
      left = running(el, options)
      if (!left.length) return
    }
    await Promise.all(left.map(a => a.finished.catch(() => null)))
  }
  const names = running(el, options).map(a => describe(a.effect.target) + ' runs ' + (a.animationName || a.transitionProperty || a.id || 'an animation'))
  throw new Error('Animations never settled after ' + SETTLE_ROUNDS + ' rounds: ' + [...new Set(names)].join(', '))
}

export async function expectNoEntranceOnLoad(canvas) {
  const running = canvas.getAnimations({ subtree: true })
    .filter(a => finite(a) && a.playState !== 'finished')
    .map(a => describe(a.effect.target) + ' runs ' + (a.animationName || a.transitionProperty || a.id || 'an animation'))
  await expect([...new Set([...running, ...oneShotStyles(canvas)])]).toEqual([])
}

export async function expectNoReplay(el, change) {
  const before = new Set(el.getAnimations({ subtree: true }))
  await change()
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  await expect(el.isConnected, describe(el) + ' was replaced, so it entered again').toBe(true)
  const fresh = el.getAnimations({ subtree: true })
    .filter(a => finite(a) && !before.has(a))
    .map(a => describe(a.effect.target) + ' runs ' + (a.animationName || a.transitionProperty || a.id || 'an animation'))
  await expect(fresh).toEqual([])
}

export async function expectMotion(el, { property, duration, easing, only = false }) {
  let match
  await waitFor(() => {
    const all = el.getAnimations({ subtree: true })
    match = all.find(a => animates(a, property))
    expect(match, describe(el) + ' has no animation of ' + property).toBeTruthy()
    if (only) {
      const others = all.filter(a => a.transitionProperty ? !animates(a, property)
        : a.effect.getKeyframes().some(frame => Object.keys(frame).some(k => !['offset', 'computedOffset', 'easing', 'composite'].includes(k) && !longhandOf(k, property))))
      expect(others.map(a => describe(a.effect.target) + ' runs ' + (a.animationName || a.transitionProperty))).toEqual([])
    }
  })
  if (duration !== undefined) await expect(match.effect.getTiming().duration).toBe(ms(duration))
  if (easing !== undefined) {
    const wanted = tokenValue(easing)
    const actual = easingOf(match)
    await expect(sameEasing(actual, wanted), property + ' eases with ' + actual + ', not ' + wanted).toBe(true)
  }
  return match
}

export async function expectFocusInside(el) {
  await waitFor(() => {
    const active = el.ownerDocument.activeElement
    expect(el.contains(active), 'focus is on ' + (active ? describe(active) : 'nothing')).toBe(true)
  })
}

function setMedia(rules, flipped) {
  for (const rule of rules) {
    if (rule.media) {
      const text = rule.media.mediaText
      if (/prefers-reduced-motion:\s*reduce/.test(text)) { flipped.push([rule, text]); rule.media.mediaText = 'all' }
      else if (/prefers-reduced-motion:\s*no-preference/.test(text)) { flipped.push([rule, text]); rule.media.mediaText = 'not all' }
    }
    if (rule.cssRules) setMedia(rule.cssRules, flipped)
  }
}

export async function withReducedMotion(run) {
  const flipped = []
  for (const sheet of document.styleSheets) {
    try { setMedia(sheet.cssRules, flipped) } catch { continue }
  }
  const matchMedia = window.matchMedia
  window.matchMedia = query => matchMedia.call(window, query.replace(/\(\s*prefers-reduced-motion:\s*reduce\s*\)/g, '(min-width: 0px)'))
  try {
    return await run()
  } finally {
    window.matchMedia = matchMedia
    for (const [rule, text] of flipped) rule.media.mediaText = text
  }
}

export async function withHiddenDocument(run) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
  document.dispatchEvent(new Event('visibilitychange'))
  try {
    return await run()
  } finally {
    delete document.hidden
    delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
  }
}
