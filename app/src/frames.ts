import { productOf } from './lib/places/places.ts'
import type { PageRoute } from './pagePacks.ts'

type Framed = { key: string; pages: readonly string[] | '*'; open: boolean }

type Route = Pick<PageRoute, 'path' | 'layout'> | undefined

const productAt = (path: string, products?: readonly Framed[]): Framed | null => products ? productOf(path, products) : productOf(path)

export function ownFrame(route: Route, products?: readonly Framed[]): string | null {
  if (!route || route.layout === 'bare') return null
  const product = productAt(route.path, products)
  return product?.open && product.pages !== '*' ? product.key : null
}

export function layoutOf(route: Route, products?: readonly Framed[]): string | undefined {
  if (!route) return undefined
  const product = productAt(route.path, products)
  return ownFrame(route, products) ?? (product?.pages !== '*' && product?.key === route.layout ? 'home' : route.layout)
}
