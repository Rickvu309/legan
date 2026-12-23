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
  if (!task) return { serves: 'site', other: null, linked: false, textAt: null, end: url.origin }
  const site = siteOriginOf(task)
  const isTask = url.host === new URL(task).host
  const other = isTask ? site : task
  if (env.TASK_MOVE === 'on') return { serves: isTask ? 'task' : staysOnSite(url.pathname) ? 'site' : 'moved', other, linked: true, textAt: isTask ? site : null, end: task }
  if (env.TASK_MOVE === 'back') return { serves: isTask ? 'task' : 'site', other, linked: true, textAt: isTask ? null : task, end: site }
  return { serves: isTask ? 'task' : 'site', other, linked: false, textAt: null, end: url.origin }
}

export function samePageAt(origin, url) {
  const target = new URL(origin)
  target.pathname = url.pathname
  target.search = url.search
  return target.toString()
}
