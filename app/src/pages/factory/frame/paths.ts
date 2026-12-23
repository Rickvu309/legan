export type ModuleId = 'home' | 'documents' | 'requirements' | 'blueprints' | 'work-orders' | 'tests' | 'feedback' | 'settings'

export const modulePath = (project: string, module: ModuleId = 'home', section = ''): string =>
  `/factory/${project}${module === 'home' ? '' : `/${module}`}${section && `/${section}`}`

export const spoken = (keys: string): string => keys.toUpperCase().replace(' ', ' then ')

type Makes<C> = { id: ModuleId; create?: C }

export const createIn = <C>(modules: readonly Makes<C>[], open: ModuleId): C | undefined =>
  (modules.find(one => one.id === open && one.create) ?? modules.find(one => one.id === 'requirements'))?.create

const CLOSED: ReadonlySet<string> = new Set(['completed', 'canceled'])

export const isOpen = (project: { status: string }): boolean => !CLOSED.has(project.status)
