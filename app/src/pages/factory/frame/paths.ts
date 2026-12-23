export type ModuleId = 'home' | 'documents' | 'requirements' | 'blueprints' | 'work-orders' | 'tests' | 'feedback' | 'settings'

export const modulePath = (project: string, module: ModuleId = 'home', section = ''): string =>
  `/factory/${project}${module === 'home' ? '' : `/${module}`}${section && `/${section}`}`
