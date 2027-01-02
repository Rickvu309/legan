type App = { id: string; minor?: boolean }

export type Access = { enabled: boolean; mayUse: boolean; mayEnable: boolean; mayBuild: boolean }

export const factoryAccess = (answer?: Partial<Access> | null): Access => ({
  enabled: answer?.enabled ?? true,
  mayUse: answer?.mayUse ?? answer?.mayEnable ?? true,
  mayEnable: answer?.mayEnable ?? true,
  mayBuild: answer?.mayBuild ?? true,
})

export function straightTo<A extends App>(apps: readonly A[], remembered: string | null, factory: Access | null): A | null {
  const usable = apps.filter(app => app.id !== 'factory' || (factory?.mayUse && factory.enabled))
  const products = usable.filter(app => !app.minor)
  const only = factory !== null && products.length === 1 ? products[0]! : null
  return usable.find(app => app.id === remembered) ?? only
}

const IN_OFFICE: ReadonlySet<string> = new Set(['task', 'bot'])

export const isClosed = (app: App, officeClosed: boolean): boolean => officeClosed && IN_OFFICE.has(app.id)

export const landing = <A extends App>(apps: readonly A[], officeClosed: boolean, remembered: string | null, factory: Access | null): A | null =>
  officeClosed ? apps.find(app => app.id === 'factory') ?? null : straightTo(apps, remembered, factory)
