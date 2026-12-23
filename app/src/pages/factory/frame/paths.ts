export type ModuleId = 'home' | 'documents' | 'requirements' | 'blueprints' | 'work-orders' | 'tests' | 'feedback' | 'settings'

export const modulePath = (project: string, module: ModuleId = 'home', section = ''): string =>
  `/factory/${project}${module === 'home' ? '' : `/${module}`}${section && `/${section}`}`

const CLOSED: ReadonlySet<string> = new Set(['completed', 'canceled'])

export const isOpen = (project: { status: string }): boolean => !CLOSED.has(project.status)
