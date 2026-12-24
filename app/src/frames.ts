import { productOf } from './lib/places/places.ts'
import type { PageRoute } from './pagePacks.ts'

type Framed = { key: string; pages: readonly string[] | '*'; open: boolean }

export function ownFrame(route: Pick<PageRoute, 'path' | 'layout'> | undefined, products?: readonly Framed[]): string | null {
  if (!route || route.layout === 'bare') return null
  const product: Framed | null = products ? productOf(route.path, products) : productOf(route.path)
  return product?.open && product.pages !== '*' ? product.key : null
}
