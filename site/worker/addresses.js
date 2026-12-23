import { placeOf } from '../../app/src/lib/places/places.ts'

export const STAYS_ON_SITE = new Set()

const TASK_FILES = [/^\/favicon\.svg$/, /^\/fonts\/[^/]+$/]
export const isTaskFile = path => TASK_FILES.some(pattern => pattern.test(path))

const staysOnSite = path => STAYS_ON_SITE.has(path.split('/')[2])

export const taskOrigin = env => (URL.canParse(env.TASK_ORIGIN) ? new URL(env.TASK_ORIGIN).origin : null)

function siteOriginOf(task) {
  const site = new URL(task)
  site.host = site.host.replace(/^task\./, '')
  return site.origin
}

export function addressOf(url, env) {
  const task = taskOrigin(env)
  const whole = { app: null, places: null }
  if (!task) return { serves: 'site', other: null, linked: false, textAt: null, end: url.origin, ...whole }
  const site = siteOriginOf(task)
  const isTask = url.host === new URL(task).host
  const other = isTask ? site : task
  if (env.TASK_MOVE === 'split') {
    const places = { factory: site, task }
    const app = Object.keys(places).find(name => places[name] === url.origin) ?? null
    return { serves: isTask ? 'task' : 'site', other, linked: true, textAt: null, end: task, app, places }
  }
  if (env.TASK_MOVE === 'on') return { serves: isTask ? 'task' : staysOnSite(url.pathname) ? 'site' : 'moved', other, linked: true, textAt: isTask ? site : null, end: task, ...whole }
  if (env.TASK_MOVE === 'back') return { serves: isTask ? 'task' : 'site', other, linked: true, textAt: isTask ? null : task, end: site, ...whole }
  return { serves: isTask ? 'task' : 'site', other, linked: false, textAt: null, end: url.origin, ...whole }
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
