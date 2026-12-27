type App = { id: string; shortcut?: boolean; minor?: boolean }

export function straightTo<A extends App>(apps: readonly A[], remembered: string | null, factoryOn: boolean | null): A | null {
  const usable = apps.filter(app => app.id !== 'factory' || factoryOn)
  const products = usable.filter(app => !app.shortcut && !app.minor)
  const only = factoryOn !== null && products.length === 1 ? products[0]! : null
  return usable.find(app => app.id === remembered) ?? only
}
