import { placeOf } from '../../app/src/lib/places/places.ts'

export const STAYS_ON_SITE = new Set()

const TASK_FILES = [/^\/favicon\.svg$/, /^\/fonts\/[^/]+$/]
export const isTaskFile = path => TASK_FILES.some(pattern => pattern.test(path))

const staysOnSite = path => STAYS_ON_SITE.has(path.split('/')[2])

const originIn = (env, name) => (URL.canParse(env[name]) ? new URL(env[name]).origin : null)

export const taskOrigin = env => originIn(env, 'TASK_ORIGIN')

function siteOriginOf(task) {
  const site = new URL(task)
  site.host = site.host.replace(/^task\./, '')
  return site.origin
}

export function addressOf(url, env) {
  const task = taskOrigin(env)
  const alone = { hub: null, app: null, places: null }
  if (!task) return { serves: 'site', other: null, others: [], linked: false, textAt: null, end: url.origin, ...alone }
  const site = siteOriginOf(task)
  const named = originIn(env, 'FACTORY_ORIGIN')
  const factory = named === site || named === task ? null : named
  const own = [site, task, factory].find(origin => origin && url.host === new URL(origin).host)
  const others = [site, task, factory].filter(origin => origin && origin !== own)
  const isTask = own === task
  const other = isTask ? site : task
  const at = { other, others }
  const moved = ['on', 'back', 'split'].includes(env.TASK_MOVE)
  if (env.TASK_MOVE === 'split' && factory) {
    const places = { factory, task }
    const app = Object.keys(places).find(name => places[name] === own) ?? null
    return { serves: app ?? 'hub', ...at, linked: true, textAt: app && (isTask ? [site] : [site, task]).join(' '), end: site, hub: site, app, places }
  }
  if (own === factory && factory) return { serves: 'waiting', ...at, linked: moved, textAt: null, end: task, ...alone }
  if (env.TASK_MOVE === 'on' || env.TASK_MOVE === 'split') return { serves: isTask ? 'task' : staysOnSite(url.pathname) ? 'site' : 'moved', ...at, linked: true, textAt: isTask ? others.join(' ') : null, end: task, ...alone }
  if (env.TASK_MOVE === 'back') return { serves: isTask ? 'task' : 'site', ...at, linked: true, textAt: isTask ? null : others.join(' '), end: site, ...alone }
  return { serves: isTask ? 'task' : 'site', ...at, linked: false, textAt: null, end: url.origin, ...alone }
}

const inWorkspace = path => '/' + path.split('/').slice(2).join('/')

export function elsewhere(at, own, path) {
  const place = placeOf(inWorkspace(path))
  const origin = place && at.places?.[place]
  return origin && origin !== own ? origin : null
}

const HOMES = { factory: '/factory' }
export const homeOf = (at, slug) => '/' + slug + (HOMES[at.app] ?? '')

export const isWorkspaceRoot = path => placeOf(inWorkspace(path)) === null

export function samePageAt(origin, url) {
  const target = new URL(origin)
  target.pathname = url.pathname
  target.search = url.search
  return target.toString()
}
