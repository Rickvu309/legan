import { lineOf, linkOf, ON_FOR_EVERYONE, PRODUCTS } from '../products.mjs'

export function isOpen(setting, on = ON_FOR_EVERYONE) {
  if (!Object.hasOwn(on, setting)) throw new Error(`The product list does not say whether ${JSON.stringify(setting)} is on for everyone`)
  return on[setting]
}

export const productRows = (on = ON_FOR_EVERYONE, products = PRODUCTS) =>
  products.map(product => ({ key: product.key, name: product.name, stage: product.stage, line: lineOf(product, on), note: product.note ?? null, link: linkOf(product), parts: product.parts.map(({ key, name, stage }) => ({ key, name, stage })) }))

export function productFact({ of, part, show }, on = ON_FOR_EVERYONE, products = PRODUCTS) {
  const product = products.find(item => item.key === of)
  const found = part ? product?.parts.find(item => item.key === part) : product
  if (found && show === 'note') return found.note ? ` ${found.note}` : ''
  const fact = found && { name: found.name, stage: found.stage, line: found.line && lineOf(found, on) }[show]
  if (!fact) throw new Error(`The product list has no ${show} for ${[of, part].filter(Boolean).join(', ')}`)
  return fact
}
