const WAIT = 5000
let asked = 0

export const inChecker = () => window.__leganAxReady === true
export const canReadAx = () => typeof window.__leganAxRead === 'function'

function settle(id) {
  const done = window.__leganAxWaiting?.get(id)
  window.__leganAxWaiting?.delete(id)
  window.__leganAxTargets?.delete(id)
  return done
}

export function readAx(node) {
  if (!canReadAx()) {
    if (inChecker()) return Promise.reject(new Error('The stories checker is running but its accessibility bridge is missing'))
    return Promise.resolve(null)
  }
  const id = ++asked
  const targets = window.__leganAxTargets ??= new Map()
  const waiting = window.__leganAxWaiting ??= new Map()
  window.__leganAxAnswer ??= (at, json) => settle(at)?.(JSON.parse(json))
  targets.set(id, node)
  return new Promise((ok, bad) => {
    const timer = setTimeout(() => { settle(id); bad(new Error('Chromium did not answer an accessibility read within ' + WAIT / 1000 + ' s')) }, WAIT)
    waiting.set(id, answer => {
      clearTimeout(timer)
      if (answer.error) bad(new Error('Chromium could not read the accessibility tree: ' + answer.error))
      else ok({ ...answer, text: answer.leaves.map(leaf => leaf.role === 'LineBreak' ? '\n' : leaf.name).join('') })
    })
    window.__leganAxRead(JSON.stringify({ id }))
  })
}
