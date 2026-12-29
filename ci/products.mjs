import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const LIST = 'server/src/platform/products.json'
export const STAGES = ['Available', 'Beta', 'In development']
export const REST = '*'

const LEGAN = 'Legan'
const NAMED = /\{([^{}]*)\}/g

const WORD = /^[a-z][a-z-]*$/
const repeated = words => words.filter((word, i) => words.indexOf(word) !== i)

export const settingOf = key => `${key.toUpperCase().replaceAll('-', '_')}_ORIGIN`

export const addressesOf = ({ address, nextAddress, oldAddresses }) => [address, ...(nextAddress === undefined ? [] : [nextAddress]), ...oldAddresses]
export const nameOf = address => new URL(address).hostname.split('.')[0]

export const readList = root => JSON.parse(readFileSync(join(root, LIST), 'utf8'))

export const stepsIn = ({ steps, products }) => {
  const named = text => text.replace(NAMED, (_, key) => {
    const product = products.find(item => item.key === key)
    return product.open ? product.name : LEGAN
  })
  return steps.map(({ who, text }) => ({ who: named(who), text: named(text) }))
}

export function problemsIn({ site, onForEveryone, products, steps }) {
  const problems = []
  const host = URL.canParse(site) ? new URL(site).host : ''
  if (site !== `https://${host}`) problems.push(`site is not an address like https://legan.app: ${site}`)
  const keys = products.map(product => product.key)
  for (const word of repeated(keys)) problems.push(`two products have the key ${word}`)
  const isUnderSite = address => address.startsWith('https://') && address.endsWith(`.${host}`) && WORD.test(address.slice('https://'.length, -host.length - 1))
  for (const address of repeated(products.flatMap(addressesOf))) problems.push(`${address} is written twice`)
  const pages = products.flatMap(product => (product.pages === REST ? [] : product.pages))
  for (const word of repeated(pages)) problems.push(`two products own the pages under /${word}`)
  for (const word of [...keys, ...pages]) if (!WORD.test(word)) problems.push(`${word} is not a lowercase word`)
  if (products.filter(product => product.pages === REST && product.open).length !== 1) problems.push(`exactly one open product takes every page no other product names, written "pages": "${REST}"`)
  if (!steps?.length) problems.push('steps is empty')
  for (const { who, text } of steps ?? []) {
    if (!who || !text) problems.push('every step needs who and text')
    for (const [name, key] of `${who} ${text}`.matchAll(NAMED)) if (!keys.includes(key)) problems.push(`a step names ${name}, which is not the key of a product`)
  }
  for (const word of repeated(products.flatMap(product => (Array.isArray(product.drafts) ? product.drafts : [])))) problems.push(`two products own the unsent text under ${word}`)
  for (const product of products) {
    const say = text => problems.push(`${product.key}: ${text}`)
    if (!product.name || !product.line) say('needs a name and a line')
    if (product.called !== undefined && !product.called) say('called is how a sentence names it, like "the Factory"')
    for (const field of ['chooseLine', 'fullChooseLine']) if (product[field] !== undefined && (typeof product[field] !== 'string' || !product[field].trim())) say(`${field} is a text on the choose page. Leave it out when there is none`)
    if (product.fullChooseLine !== undefined && !(product.chooseLine && product.setting)) say('fullChooseLine needs a chooseLine and a setting')
    for (const address of addressesOf(product)) if (!isUnderSite(address)) say(`${address} is not an address like https://office.${host}`)
    if (product.nextAddress !== undefined && product.pages !== REST) say('has a next address, and only the main product can change its address')
    if (typeof product.open !== 'boolean') say('open is not true or false')
    if (product.ready !== undefined && (product.ready !== true || product.open)) say('ready is written "ready": true, and only while the product is not open')
    if (product.ready && product.oldAddresses.length) say('is ready and not open, so it has no old addresses yet')
    if (product.open && !product.icon) say('is open, so the choose page needs its icon')
    if (!/^(\/[a-z0-9-]+)+$/.test(product.docs)) say(`docs is not the path of a docs page, like /channels/telegram: ${product.docs}`)
    if (product.home !== '' && !/^\/[a-z][a-z/-]*$/.test(product.home)) say(`its home is not a path inside a workspace: ${product.home}`)
    if (product.pages === REST ? product.drafts !== REST : !Array.isArray(product.drafts)) say(product.pages === REST ? `takes every page no other product names, so it takes the unsent text too, written "drafts": "${REST}"` : 'drafts does not say which first words of a draft key are its own. Write [] when it keeps no unsent text')
    else if (product.drafts !== REST) for (const word of product.drafts) if (typeof word !== 'string' || !WORD.test(word)) say(`${word} is not the first word of a draft key`)
    if (Boolean(product.fullLine) !== Boolean(product.setting)) say('fullLine and setting come together')
    for (const { key, stage, setting } of [product, ...(product.parts ?? [])]) {
      if (!STAGES.includes(stage)) say(`the stage of ${key} is not one of ${STAGES.join(', ')}`)
      if (setting && typeof onForEveryone[setting] !== 'boolean') say(`${setting} is not in onForEveryone`)
    }
  }
  return problems
}

const lineFor = (product, on) => (product.fullLine && on[product.setting] ? product.fullLine : product.line)
const chooseLineOf = ({ line, chooseLine = line, fullChooseLine, setting }, on) => lineFor({ line: chooseLine, fullLine: fullChooseLine, setting }, on)

const literal = value => JSON.stringify(value, null, 2)
const table = values => `[\n${values.map(value => `  ${JSON.stringify(value)},\n`).join('')}]`

const full = ({ site, onForEveryone, products, steps }) => `export const SITE = ${JSON.stringify(site)}

export const ON_FOR_EVERYONE = ${literal(onForEveryone)}

export const PRODUCTS = ${literal(products.map(product => ({ ...product, nextAddress: product.nextAddress ?? null, note: product.note ?? null, parts: product.parts ?? [] })))}

export const STEPS = ${literal(stepsIn({ steps, products }))}

const lineFor = ${lineFor}

export const lineOf = (product, on = ON_FOR_EVERYONE) => lineFor(product, on)

export const linkOf = product => (product.open ? product.address : null)
`

const restOf = products => products.find(product => product.pages === REST).key
const ownersOf = products => products.filter(product => product.open && product.drafts !== REST && product.drafts.length).map(({ key, drafts }) => [key, drafts])

export const COPIES = {
  'site/products.js': full,
  'docs-site/src/products.mjs': full,
  'app/src/lib/places/products.ts': ({ products }) => `export type Product = { key: string; name: string; title: string; pages: readonly string[] | '${REST}'; home: string; open: boolean }

export const PRODUCTS: readonly Product[] = ${table(products.map(({ key, name, pages, home, open }) => ({ key, name, title: `Legan ${name}`, pages, home, open })))}
`,
  'app/src/lib/remote/owners.ts': ({ products }) => `export const REST = '${restOf(products)}'

export const OWNERS: readonly (readonly [product: string, words: readonly string[]])[] = ${table(ownersOf(products))}

export const NAMES: Partial<Record<string, string>> = ${literal(Object.fromEntries(products.map(({ key, name, called = name }) => [key, called])))}
`,
  'app/src/lib/appHost.ts': ({ products }) => `export const APP_HOST = '${new URL(products.find(product => product.pages === REST).address).host}'
`,
  'app/src/pages/settings/oldAddress.ts': ({ products }) => {
    const { address, oldAddresses: [old] } = products.find(product => product.pages === REST)
    return `export const MOVED: { from: string; to: string } | null = ${old ? `{ from: '${nameOf(old)}', to: '${nameOf(address)}' }` : 'null'}
`
  },
  'app/src/auth/products.ts': ({ products }) => `export type Product = { name: string; docs: string }

export const PRODUCT_AT: ReadonlyMap<string, Product> = new Map([
${products.filter(product => product.open).flatMap(({ name, docs, address, nextAddress, oldAddresses }) => [address, nextAddress, ...oldAddresses].filter(Boolean).map(at => `  ${JSON.stringify([nameOf(at), { name, docs }])},\n`)).join('')}])
`,
  'app/src/choose/products.ts': ({ products, onForEveryone }) => `export const PRODUCTS = ${table(products.filter(product => product.open).map(product => ({ key: product.key, name: product.name, icon: product.icon, line: chooseLineOf(product, onForEveryone), home: product.home, stage: product.stage, minor: product.minor ?? false })))} as const

export const SHORTCUTS = ${table(products.filter(product => !product.open && product.chooseLine).map(product => ({ key: product.key, name: product.name, line: chooseLineOf(product, onForEveryone), home: product.home, stage: product.stage, minor: product.minor ?? false })))} as const
`,
}

export const PARTS = {
  'site/src/kept.js': ({ products }, text) => {
    const lines = /^  const REST = .*\n  const OWNERS = .*$/gm
    if (text?.match(lines)?.length !== 1) throw new Error('site/src/kept.js has lost its two lines REST and OWNERS, which say whose unsent text is whose.')
    return text.replace(lines, () => `  const REST = '${restOf(products)}'\n  const OWNERS = ${JSON.stringify(ownersOf(products))}`)
  },
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = resolve(import.meta.dirname, '..')
  const list = readList(root)
  const problems = problemsIn(list)
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exit(1)
  for (const [file, render] of Object.entries(COPIES)) writeFileSync(join(root, file), render(list))
  for (const [file, render] of Object.entries(PARTS)) writeFileSync(join(root, file), render(list, readFileSync(join(root, file), 'utf8')))
  console.log(`Wrote ${Object.keys({ ...COPIES, ...PARTS }).join(', ')} from ${LIST}`)
}
