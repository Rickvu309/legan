export type ProductThere = { name: string; about?: string }

export const PRODUCT_AT: ReadonlyMap<string, ProductThere> = new Map<string, ProductThere>([
  ["office",{"name":"Office"}],
  ["task",{"name":"Office"}],
  ["factory",{"name":"Factory"}],
])
