import { productOf } from '../../app/src/lib/places/places.ts'
import { PRODUCTS, SITE } from '../products.js'

export const STAYS_ON_SITE = new Set()

const TASK_FILES = [/^\/favicon\.svg$/, /^\/fonts\/[^/]+$/]
export const isTaskFile = path => TASK_FILES.some(pattern => pattern.test(path))

const staysOnSite = path => STAYS_ON_SITE.has(path.split('/')[2])

const isRest = product => product.pages === '*'

function addressesFrom(env) {
  if (!URL.canParse(env.SITE_ORIGIN)) return null
  const site = new URL(env.SITE_ORIGIN).origin
  const here = address => {
    const origin = new URL(site)
    origin.host = new URL(address).host.replace(new URL(SITE).host, origin.host)
    return origin.origin
  }
  const apps = PRODUCTS.filter(product => product.open).map(({ key, pages, home, address, oldAddresses }) => ({ key, pages, home, origin: here(address), old: oldAddresses.map(here) }))
  return { site, apps, main: apps.find(isRest) }
}

export const mainOrigin = env => addressesFrom(env)?.main.origin ?? null

export function addressOf(url, env) {
  const known = addressesFrom(env)
  const alone = { hub: null, app: null, home: '', places: null }
  if (!known) return { serves: 'site', other: null, others: [], linked: false, textAt: null, end: url.origin, ...alone }
  const { site, apps, main } = known
  const all = [site, ...apps.map(app => app.origin), ...apps.flatMap(app => app.old)]
  const own = all.find(origin => url.host === new URL(origin).host)
  const app = apps.find(one => one.origin === own)
  const left = apps.find(one => one.old.includes(own))
  const isMain = own === main.origin
  const others = all.filter(origin => origin !== own)
  const at = { other: isMain ? site : main.origin, others }
  if (env.TASK_MOVE === 'split') {
    const split = { ...at, linked: true, textAt: null, end: site, hub: site, app: null, home: '', places: Object.fromEntries(apps.map(one => [one.key, one.origin])) }
    if (left) return { ...split, serves: 'waiting', other: left.origin }
    if (!app) return { ...split, serves: 'hub' }
    return { ...split, serves: 'app', app: app.key, home: app.home, textAt: [site, ...(isMain ? [] : [main.origin, ...main.old]), ...app.old].join(' ') }
  }
  if (left || (app && !isMain)) return { serves: 'waiting', ...at, linked: ['on', 'back'].includes(env.TASK_MOVE), textAt: null, end: main.origin, ...alone }
  if (env.TASK_MOVE === 'on') return { serves: isMain ? 'app' : staysOnSite(url.pathname) ? 'site' : 'moved', ...at, linked: true, textAt: isMain ? others.join(' ') : null, end: main.origin, ...alone }
  if (env.TASK_MOVE === 'back') return { serves: isMain ? 'app' : 'site', ...at, linked: true, textAt: isMain ? null : others.join(' '), end: site, ...alone }
  return { serves: isMain ? 'app' : 'site', ...at, linked: false, textAt: null, end: url.origin, ...alone }
}

export const UNSENT = '/app/unsent'
export const isUnsent = path => path === UNSENT || path === UNSENT + '/'

const inWorkspace = path => '/' + path.split('/').slice(2).join('/')

export function elsewhere(at, own, path) {
  const place = isUnsent(path) ? null : productOf(inWorkspace(path), PRODUCTS)?.key
  const origin = place && (at.places?.[place] ?? (at.app ? null : at.places?.[PRODUCTS.find(isRest).key]))
  return origin && origin !== own ? origin : null
}

export const homeOf = (at, slug) => '/' + slug + at.home

export const isWorkspaceRoot = path => productOf(inWorkspace(path), PRODUCTS) === null

export function samePageAt(origin, url) {
  const target = new URL(origin)
  target.pathname = url.pathname
  target.search = url.search
  return target.toString()
}
