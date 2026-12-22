import { readFileSync } from 'node:fs'
import * as stock from '../src/stock.mjs'

const want = ['Sữa đặc', 'Ly giấy 12oz', 'Oat milk']
const items = stock.parseStock(readFileSync(new URL('../data/stock.csv', import.meta.url), 'utf8'))

if (typeof stock.lowStock !== 'function') {
  console.error('low-stock: src/stock.mjs has no lowStock(items) yet')
  process.exit(1)
}
const got = stock.lowStock(items).map(item => item.name)
const missing = want.filter(name => !got.includes(name))
const extra = got.filter(name => !want.includes(name))
if (missing.length || extra.length) {
  console.error(`low-stock: missing ${missing.join(', ') || 'none'}; should not be listed ${extra.join(', ') || 'none'}`)
  process.exit(1)
}
console.log(`low-stock: ${got.length} items to reorder`)
