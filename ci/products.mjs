import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const LIST = 'server/src/platform/products.json'
export const STAGES = ['Available', 'Beta', 'In development']
export const REST = '*'

const WORD = /^[a-z][a-z-]*$/
const repeated = words => words.filter((word, i) => words.indexOf(word) !== i)

export const settingOf = key => `${key.toUpperCase().replaceAll('-', '_')}_ORIGIN`

export const readList = root => JSON.parse(readFileSync(join(root, LIST), 'utf8'))

export function problemsIn({ site, onForEveryone, products }) {
  const problems = []
  const host = URL.canParse(site) ? new URL(site).host : ''
  if (site !== `https://${host}`) problems.push(`site is not an address like https://legan.app: ${site}`)
  const keys = products.map(product => product.key)
  for (const word of repeated(keys)) problems.push(`two products have the key ${word}`)
  const isUnderSite = address => address.startsWith('https://') && address.endsWith(`.${host}`) && WORD.test(address.slice('https://'.length, -host.length - 1))
  for (const address of repeated(products.flatMap(product => [product.address, ...product.oldAddresses]))) problems.push(`${address} is written twice`)
  const pages = products.flatMap(product => (product.pages === REST ? [] : product.pages))
  for (const word of repeated(pages)) problems.push(`two products own the pages under /${word}`)
  for (const word of [...keys, ...pages]) if (!WORD.test(word)) problems.push(`${word} is not a lowercase word`)
  if (products.filter(product => product.pages === REST && product.open).length !== 1) problems.push(`exactly one open product takes every page no other product names, written "pages": "${REST}"`)
  for (const product of products) {
    const say = text => problems.push(`${product.key}: ${text}`)
    if (!product.name || !product.line) say('needs a name and a line')
    for (const address of [product.address, ...product.oldAddresses]) if (!isUnderSite(address)) say(`${address} is not an address like https://office.${host}`)
    if (typeof product.open !== 'boolean') say('open is not true or false')
    if (product.open && !product.icon) say('is open, so the choose page needs its icon')
    if (product.home !== '' && !/^\/[a-z][a-z/-]*$/.test(product.home)) say(`its home is not a path inside a workspace: ${product.home}`)
    if (Boolean(product.fullLine) !== Boolean(product.setting)) say('fullLine and setting come together')
    for (const { key, stage, setting } of [product, ...(product.parts ?? [])]) {
      if (!STAGES.includes(stage)) say(`the stage of ${key} is not one of ${STAGES.join(', ')}`)
      if (setting && typeof onForEveryone[setting] !== 'boolean') say(`${setting} is not in onForEveryone`)
    }
  }
  return problems
}

const literal = value => JSON.stringify(value, null, 2)
const table = values => `[\n${values.map(value => `  ${JSON.stringify(value)},\n`).join('')}]`

const full = ({ site, onForEveryone, products }) => `export const SITE = ${JSON.stringify(site)}

export const ON_FOR_EVERYONE = ${literal(onForEveryone)}

export const PRODUCTS = ${literal(products.map(product => ({ ...product, note: product.note ?? null, parts: product.parts ?? [] })))}

export const lineOf = (product, on = ON_FOR_EVERYONE) => (product.fullLine && on[product.setting] ? product.fullLine : product.line)

export const linkOf = product => (product.open ? product.address : null)
`

export const COPIES = {
  'site/products.js': full,
  'docs-site/src/products.mjs': full,
  'app/src/lib/places/products.ts': ({ products }) => `export type Product = { key: string; pages: readonly string[] | '${REST}'; home: string }

export const PRODUCTS: readonly Product[] = ${table(products.map(({ key, pages, home }) => ({ key, pages, home })))}
`,
  'app/src/lib/appHost.ts': ({ products }) => `export const APP_HOST = '${new URL(products.find(product => product.pages === REST).address).host}'
`,
  'app/src/choose/products.ts': ({ products }) => `export const PRODUCTS = ${table(products.filter(product => product.open).map(({ key, name, icon, line, home }) => ({ key, name, icon, line, home })))} as const
`,
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = resolve(import.meta.dirname, '..')
  const list = readList(root)
  const problems = problemsIn(list)
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exit(1)
  for (const [file, render] of Object.entries(COPIES)) writeFileSync(join(root, file), render(list))
  console.log(`Wrote ${Object.keys(COPIES).join(', ')} from ${LIST}`)
}
