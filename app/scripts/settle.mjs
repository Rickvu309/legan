export async function settleVisuals(ceiling = 5000) {
  const start = Date.now()
  let changed = null
  const observer = new MutationObserver(records => { changed = records[records.length - 1].target })
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true })
  const describe = node => {
    if (!node) return 'the document'
    if (node.nodeType !== 1) return describe(node.parentElement)
    return node.tagName.toLowerCase() + (node.id ? '#' + node.id : '') + [...node.classList].map(name => '.' + name).join('')
  }
  const moving = () => document.getAnimations().filter(animation =>
    animation.playState === 'running'
    && animation.timeline === document.timeline
    && Number.isFinite(animation.effect?.getComputedTiming().endTime))
  const left = () => Math.max(0, ceiling - (Date.now() - start))
  const until = promise => Promise.race([promise, new Promise(ok => setTimeout(ok, left()))])
  try {
    await until(document.fonts.ready)
    let still = 0
    let culprit = null
    while (true) {
      if (!left()) {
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
    observer.disconnect()
  }
}
