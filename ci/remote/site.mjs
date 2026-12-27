import { join } from 'node:path'
import { addressesOf, readList } from '../products.mjs'

export const sitesOf = list => ['https://design.legan.app', list.site, ...list.products.flatMap(product => (product.open ? addressesOf(product) : [product.address])), 'https://lab.legan.app']
export const PUBLIC_SITES = sitesOf(readList(join(import.meta.dirname, '../..')))
export const PAGES_PER_MACHINE = 20
export const AUTO_MACHINES = 6

const ACCOUNT_VERBS = new Set([
  'sign-in', 'go', 'server', 'wait', 'agent-started', 'connect-computer', 'stop-computer', 'start-computer',
  'telegram-start', 'telegram', 'telegram-reply', 'email', 'email-forward', 'email-reply', 'mail-sent', 'telegram-sent',
])
const STAND_IN = /\{(?:bot-token|stand-in[^}]*|real)\}/
const OPENS = /^open\s/
const WIDTH = /^width\s/

export function publicSite(text) {
  let url
  try {
    url = new URL(String(text).includes('://') ? String(text) : `https://${text}`)
  } catch {
    return null
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null
  return PUBLIC_SITES.includes(url.origin) ? url.origin : null
}

export const siteRefusal = text => `${JSON.stringify(String(text))} is not a public Legan site. A --site drive opens only ${PUBLIC_SITES.join(' or ')}, signed out.`

export function siteStepProblems(steps, parseStep) {
  return steps.flatMap(text => {
    if (STAND_IN.test(text)) return [`"${text}" names a stand-in or a token, which a public site does not have.`]
    let step
    try {
      step = parseStep(text)
    } catch (error) {
      return [error.message.split('\n')[0]]
    }
    const verb = step.inner?.verb ?? step.verb
    return ACCOUNT_VERBS.has(step.verb) || ACCOUNT_VERBS.has(verb)
      ? [`"${text}" needs a signed-in account or the local stand-ins, so it does not run on a public site; open the page by its path instead.`]
      : []
  })
}

const pagesOf = steps => {
  const first = steps.findIndex(step => OPENS.test(step.trim()))
  if (first < 0) return { prelude: [], pages: [steps.map((step, at) => ({ step, at }))] }
  const pages = []
  steps.forEach((step, at) => {
    if (at < first) return
    if (OPENS.test(step.trim())) pages.push([])
    pages.at(-1).push({ step, at })
  })
  return { prelude: steps.slice(0, first), pages }
}

export function machinesFor(steps, perMachine) {
  const { pages } = pagesOf(steps)
  return Math.min(AUTO_MACHINES, Math.max(Math.ceil(pages.length / PAGES_PER_MACHINE), Math.ceil(steps.length / perMachine)))
}

export function splitSteps(steps, machines) {
  const { prelude, pages } = pagesOf(steps)
  const count = Math.max(1, Math.min(machines, pages.length))
  const groups = []
  let left = pages.reduce((sum, page) => sum + page.length, 0)
  let current = []
  let size = 0
  pages.forEach((page, at) => {
    current.push(page)
    size += page.length
    const machinesLeft = count - groups.length
    const pagesLeft = pages.length - at - 1
    if (machinesLeft > 1 && pagesLeft >= machinesLeft - 1 && (size >= left / machinesLeft || pagesLeft === machinesLeft - 1)) {
      groups.push(current)
      left -= size
      current = []
      size = 0
    }
  })
  if (current.length) groups.push(current)
  return groups.map(group => {
    const start = group[0][0].at
    const width = steps.slice(prelude.length, start).findLast(step => WIDTH.test(step.trim()))
    return [...prelude, ...(width ? [width] : []), ...group.flat().map(({ step }) => step)]
  })
}
