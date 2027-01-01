export async function settleVisuals(ceiling = 5000) {
  const start = performance.now()
  let changed = null
  const observer = new MutationObserver(records => { changed = records[records.length - 1].target })
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true })
  let lastFrame = start
  let longest = 0
  let over = false
  const drew = () => {
    longest = Math.max(longest, performance.now() - lastFrame)
    lastFrame = performance.now()
  }
  const onFrame = () => {
    drew()
    if (!over) requestAnimationFrame(onFrame)
  }
  requestAnimationFrame(onFrame)
  const describe = node => {
    if (!node) return 'the document'
    if (node.nodeType !== 1) return describe(node.parentElement)
    return node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + [...node.classList].map(name => '.' + name).join('')
  }
  const moving = () => document.getAnimations().filter(animation =>
    animation.playState === 'running'
    && animation.timeline === document.timeline
    && Number.isFinite(animation.effect?.getComputedTiming().endTime))
  const left = () => Math.max(0, ceiling - (performance.now() - start))
  const until = promise => Promise.race([promise, new Promise(ok => setTimeout(ok, left()))])
  try {
    await until(document.fonts.ready)
    let still = 0
    let culprit = null
    while (true) {
      if (!left()) {
        drew()
        if (longest >= ceiling / 2) {
          return 'The browser drew no frame for ' + (longest / 1000).toFixed(1) + ' s, so the page could not settle. This points at the runner, out of memory or too busy, rather than at the story. If only this story does it, look for a script in it that blocks the page'
        }
        const running = moving()
        if (running.length) {
          return 'Still animating after ' + ceiling + 'ms: ' + running.map(animation =>
            (animation.animationName || animation.transitionProperty || animation.id || 'an animation') + ' on ' + describe(animation.effect.target)).join(', ')
        }
        return 'Still changing after ' + ceiling + 'ms in ' + describe(culprit)
      }
      const running = moving()
      if (running.length) {
        still = 0
        await until(Promise.allSettled(running.map(animation => animation.finished)))
        continue
      }
      if (still === 2) break
      changed = null
      await until(new Promise(ok => requestAnimationFrame(() => ok())))
      if (changed) culprit = changed
      still = changed ? 0 : still + 1
    }
    return ''
  } finally {
    over = true
    observer.disconnect()
  }
}

export async function iconsDrawn(ceiling = 5000) {
  const start = performance.now()
  const empty = () => [...document.querySelectorAll('span.ico')].some(icon => !icon.innerHTML.trim() && icon.checkVisibility())
  while (empty() && performance.now() - start < ceiling) await new Promise(ok => requestAnimationFrame(() => ok()))
}

export const MISSING_ICON = 'missing icon'

export async function readAgainForIcons(read) {
  const first = await read()
  return first.integrity.some(said => said.startsWith(MISSING_ICON)) ? read() : first
}

export function watchChanges() {
  const describe = node => {
    if (!node) return 'the document'
    if (node.nodeType !== 1) return describe(node.parentElement)
    return node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + [...node.classList].map(name => '.' + name).join('')
  }
  const seen = []
  const note = (node, kind) => { if (seen.length < 50) seen.push(kind + ' in ' + describe(node)) }
  const finite = (target, match) => (target.getAnimations?.() ?? []).some(animation => match(animation)
    && animation.timeline === document.timeline
    && Number.isFinite(animation.effect?.getComputedTiming().endTime))
  const onAnimation = event => { if (finite(event.target, a => a.animationName === event.animationName)) note(event.target, event.animationName + ' started') }
  const onTransition = event => { if (finite(event.target, a => a.transitionProperty === event.propertyName)) note(event.target, event.propertyName + ' transition started') }
  document.addEventListener('animationstart', onAnimation, true)
  document.addEventListener('transitionstart', onTransition, true)
  window.__leganTakeChanges = () => {
    document.removeEventListener('animationstart', onAnimation, true)
    document.removeEventListener('transitionstart', onTransition, true)
    return [...new Set(seen)].slice(0, 5).join(', ')
  }
}

export function takeChanges() {
  const take = window.__leganTakeChanges
  window.__leganTakeChanges = undefined
  return take ? take() : ''
}

export async function steadyRead({ read, watch, take, settle, reads = 3 }) {
  let changed = ''
  let first = ''
  for (let n = 1; n <= reads; n++) {
    await watch()
    const result = await read()
    changed = await take()
    if (!changed) return { result, rereads: n - 1, changed: first }
    first ||= changed
    if (n === reads) break
    const unsettled = await settle()
    if (unsettled) return { problem: unsettled, rereads: n, changed: first }
  }
  return { problem: `The page kept changing through ${reads} reads of the check: ${changed}`, rereads: reads - 1, changed: first }
}
