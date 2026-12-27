import { lineOf, linkOf, ON_FOR_EVERYONE, PRODUCTS } from '../products.mjs'

export const productRows = (on = ON_FOR_EVERYONE, products = PRODUCTS) =>
  products.map(product => ({ key: product.key, name: product.name, stage: product.stage, line: lineOf(product, on), note: product.note ?? null, link: linkOf(product), parts: product.parts.map(({ key, name, stage }) => ({ key, name, stage })) }))

export const addressRows = (on = ON_FOR_EVERYONE, products = PRODUCTS) =>
  products.filter(linkOf).map(product => ({ key: product.key, host: new URL(linkOf(product)).host, name: product.name, line: lineOf(product, on) }))

export function productFact({ of, part, show }, on = ON_FOR_EVERYONE, products = PRODUCTS) {
  const product = products.find(item => item.key === of)
  const found = part ? product?.parts.find(item => item.key === part) : product
  if (found && show === 'note') return found.note ? ` ${found.note}` : ''
  const fact = found && { name: found.name, stage: found.stage, line: found.line && lineOf(found, on) }[show]
  if (!fact) throw new Error(`The product list has no ${show} for ${[of, part].filter(Boolean).join(', ')}`)
  return fact
}
