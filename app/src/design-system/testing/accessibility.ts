export interface AxLeaf {
  role: string
  name: string
}

export interface AxAnswer {
  role: string
  name: string
  leaves: AxLeaf[]
  error?: string
}

export interface AxRead extends AxAnswer {
  text: string
}

type AxWaiter = (answer: AxAnswer) => void

declare global {
  interface Window {
    __leganAxReady?: boolean
    __leganAxRead?: (payload: string) => void
    __leganAxAnswer?: (at: number, json: string) => void
    __leganAxTargets?: Map<number, Node>
    __leganAxWaiting?: Map<number, AxWaiter>
  }
}

const WAIT = 5000
let asked = 0

export const inChecker = (): boolean => window.__leganAxReady === true
export const canReadAx = (): boolean => typeof window.__leganAxRead === 'function'

function settle(id: number) {
  const done = window.__leganAxWaiting?.get(id)
  window.__leganAxWaiting?.delete(id)
  window.__leganAxTargets?.delete(id)
  return done
}

export function readAx(node: Node): Promise<AxRead | null> {
  if (!canReadAx()) {
    if (inChecker()) return Promise.reject(new Error('The stories checker is running but its accessibility bridge is missing'))
    return Promise.resolve(null)
  }
  const id = ++asked
  const targets = window.__leganAxTargets ??= new Map<number, Node>()
  const waiting = window.__leganAxWaiting ??= new Map<number, AxWaiter>()
  window.__leganAxAnswer ??= (at, json) => settle(at)?.(JSON.parse(json))
  targets.set(id, node)
  return new Promise<AxRead>((ok, bad) => {
    const timer = setTimeout(() => { settle(id); bad(new Error('Chromium did not answer an accessibility read within ' + WAIT / 1000 + ' s')) }, WAIT)
    waiting.set(id, answer => {
      clearTimeout(timer)
      if (answer.error) bad(new Error('Chromium could not read the accessibility tree: ' + answer.error))
      else ok({ ...answer, text: answer.leaves.map(leaf => leaf.role === 'LineBreak' ? '\n' : leaf.name).join('') })
    })
    window.__leganAxRead!(JSON.stringify({ id }))
  })
}
