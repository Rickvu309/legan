type App = { id: string }

export function straightTo<A extends App>(apps: readonly A[], remembered: string | null, factoryOn: boolean | null): A | null {
  const usable = apps.filter(app => app.id !== 'factory' || factoryOn)
  const only = factoryOn !== null && usable.length === 1 ? usable[0]! : null
  return usable.find(app => app.id === remembered) ?? only
}
