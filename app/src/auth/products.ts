export type Product = { name: string; docs: string }

export const PRODUCT_AT: ReadonlyMap<string, Product> = new Map([
  ["office",{"name":"Office","docs":"/get-started/quickstart"}],
  ["task",{"name":"Office","docs":"/get-started/quickstart"}],
  ["factory",{"name":"Factory","docs":"/software-factory"}],
])
