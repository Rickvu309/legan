import { productOf } from '../../../lib/places/places.ts'

export type ModuleId = 'home' | 'agents' | 'documents' | 'requirements' | 'blueprints' | 'work-orders' | 'tests' | 'feedback' | 'settings' | 'search'

export const TASK_APP = '/workspace'
export const TASK_NAME = productOf(TASK_APP)!.name
export const TASK_SETTINGS = '/settings/preferences'
export const FACTORY_START = '/factory'

export const modulePath = (project: string, module: ModuleId = 'home', section = ''): string =>
  `/factory/${project}${module === 'home' ? '' : `/${module}`}${section && `/${section}`}`

export const agentPath = (project: string, chat = ''): string => modulePath(project, 'agents', chat && encodeURIComponent(chat))

export const settingsPath = (project: string, page = 'general'): string => modulePath(project, 'settings', page === 'general' ? '' : page)

const IN_ROUTER = /^(take|at-once|account|same|update)\b/

export const inRouter = (back: string, computer: string | null = null, at = ''): string =>
  (computer ? `/router/computer/${encodeURIComponent(computer)}` : '/router') + `?${new URLSearchParams({ back, ...(at && { at }) }).toString()}`

export const computersPath = (project: string, computer = '', at = ''): string => {
  const page = modulePath(project, 'settings', 'computers') + (computer && `/${encodeURIComponent(computer)}`)
  if (computer && IN_ROUTER.test(at)) return inRouter(page, computer, at)
  return page + (at && `?${new URLSearchParams({ at }).toString()}`)
}

export const resultsPath = (project: string, words = '', kind: string | null = null): string => {
  const query = new URLSearchParams({ ...(words && { q: words }), ...(kind && { type: kind }) }).toString()
  return modulePath(project, 'search') + (query && `?${query}`)
}

export const spoken = (keys: string): string => keys.toUpperCase().replace(' ', ' then ')

type Makes<C, S> = { id: ModuleId; create?: C; sections?: Record<string, S> }

export function createIn<C, S>(modules: readonly Makes<C, S>[], open: ModuleId, section: string | null = null): C | S | undefined {
  const module = modules.find(one => one.id === open)
  return (section && module?.sections?.[section]) || module?.create || modules.find(one => one.id === 'requirements')?.create
}

const CLOSED: ReadonlySet<string> = new Set(['completed', 'canceled'])

export const isOpen = (project: { status: string }): boolean => !CLOSED.has(project.status)
