import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { COPIES, LIST, PARTS, STAGES, addressesOf, problemsIn, readList } from '../products.mjs'

export const summary = `${LIST} is whole, its copies match it, no code writes a product address by hand, the choose page types no stage or text of a product, and no page leads to one that is not open`
export const fix = `change ${LIST}, never a copy, then run node ci/products.mjs and commit what it wrote. Code reads an address from the list, and a page links with linkOf, which gives nothing until the address is open.`

const READS_THE_LIST = ['app/src', 'server/src', 'site/worker']
const PUBLIC_PAGES = ['app/src', 'docs-site/content', 'docs-site/src', 'site/src']
const DOCS = 'docs-site/content/docs'
const EXAMPLE = /(\.test\.[a-z]+|\.stories\.tsx)$|\/testing\/|\/fixtures\/|^app\/src\/styleguide\/|\.sql$/
const TEXT = /\.(ts|tsx|js|mjs|json|css|html|mdx|md|xml|txt)$/

const hostOf = address => new URL(address).host
const names = (text, host) => new RegExp(`(?<![\\w.@-])${host.replaceAll('.', '\\.')}(?![\\w-]|\\.\\w)`).test(text)

function filesIn(root, folders) {
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...folders], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
  return out.split('\0').filter(file => TEXT.test(file) && !EXAMPLE.test(file) && file !== LIST && !Object.hasOwn(COPIES, file) && existsSync(join(root, file)))
}

export function check({ root }) {
  if (!existsSync(join(root, LIST))) return [`${LIST} is missing.`]
  const list = readList(root)
  const problems = problemsIn(list)
  if (problems.length) return problems.map(problem => `${LIST}: ${problem}`)
  const read = file => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : null)
  const found = Object.entries(COPIES).filter(([file, render]) => read(file) !== render(list)).map(([file]) => `${file} is not what ${LIST} says.`)
  for (const [file, render] of Object.entries(PARTS)) {
    const text = read(file)
    try {
      if (render(list, text) !== text) found.push(`${file} is not what ${LIST} says.`)
    } catch (error) {
      found.push(error.message)
    }
  }
  for (const { key, docs } of list.products) if (![`${docs}.mdx`, `${docs}/index.mdx`].some(page => existsSync(join(root, DOCS, page)))) found.push(`${LIST}: ${key}: its docs page ${docs} is not in ${DOCS}.`)
  const every = list.products.flatMap(addressesOf).map(hostOf)
  const closed = list.products.flatMap(product => [...(product.open ? [] : [product.address]), ...(product.nextAddress ? [product.nextAddress] : [])]).map(hostOf)
  const search = (folders, hosts, says) => {
    for (const file of filesIn(root, folders)) {
      const text = read(file)
      for (const host of hosts) if (names(text, host)) found.push(`${file} ${says(host)}`)
    }
  }
  search(READS_THE_LIST, every, host => `writes ${host} by hand.`)
  search(PUBLIC_PAGES, closed, host => `names ${host}, which is not open.`)
  const words = [...STAGES, ...list.products.flatMap(({ line, chooseLine, fullChooseLine }) => [line, chooseLine, fullChooseLine]).filter(Boolean)]
  for (const file of filesIn(root, ['app/src/choose'])) {
    const text = read(file)
    for (const word of words) if (["'", '"', '`', '>'].some(before => text.includes(before + word))) found.push(`${file} writes “${word}” by hand.`)
  }
  return found
}
