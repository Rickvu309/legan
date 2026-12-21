import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../src', import.meta.url))
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
const DEF = /^\s*["']?([A-Za-z_][A-Za-z0-9_]*)["']?\s*:\s*(['"`])(<svg.*?)\2\s*,?\s*$/gm

const byName = new Map(), bySvg = new Map(), fixedColors = []
const shared = join(root, 'design-system', 'icons', 'icons.ts')
const files = walk(root).filter(f => /\.[jt]sx?$/.test(f))
const packOf = f => {
  const [top, pack] = relative(root, f).split(sep)
  return top === 'pages' ? `pages/${pack}` : top
}
const owners = new Map()
for (const f of files) {
  const text = readFileSync(f, 'utf8')
  if (!/icons\.[jt]s$/.test(f) && !text.includes('registerIcons(')) continue
  for (const m of text.matchAll(DEF)) {
    const at = relative(root, f), svg = m[3].replace(/\\"/g, '"').replace(/\s+/g, ' ')
    if (f === shared && /(?:fill|stroke)="(?:#|rgba?\(|hsla?\(|white|black)/i.test(svg)) fixedColors.push(m[1])
    byName.set(m[1], [...(byName.get(m[1]) || []), at])
    bySvg.set(svg, [...(bySvg.get(svg) || []), `${m[1]} (${at})`])
    owners.set(m[1], new Set([...(owners.get(m[1]) || []), packOf(f)]))
  }
}
const ALWAYS = new Set(['design-system', 'shell'])
const elsewhere = new Map()
for (const f of files.filter(f => !/\.(stories|test)\.[jt]sx?$/.test(f))) {
  const pack = packOf(f)
  for (const [, name] of readFileSync(f, 'utf8').matchAll(/['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g)) {
    const from = owners.get(name)
    if (!from || from.has(pack) || [...from].some(p => ALWAYS.has(p))) continue
    elsewhere.set(`${name} in ${relative(root, f)}`, [...from].join(', '))
  }
}
const twice = [...byName].filter(([, at]) => at.length > 1)
const same = [...bySvg.values()].filter(names => names.length > 1)
if (twice.length || same.length || fixedColors.length || elsewhere.size) {
  console.error(`check-icons: ${twice.length + same.length + fixedColors.length + elsewhere.size} problem(s)\n`)
  for (const name of fixedColors) console.error(`  ${name}: use currentColor or a theme role for shared icon fills and strokes`)
  for (const [n, at] of twice) console.error(`  defined twice: ${n} in ${at.join(', ')}`)
  for (const names of same) console.error(`  same drawing: ${names.join(', ')}`)
  for (const [use, from] of elsewhere) console.error(`  ${use}: registered only by ${from}, which loads lazily, so the icon draws nothing until that page has opened`)
  console.error(`\nReuse one name. A glyph more than one page needs goes in src/design-system/icons/icons.ts under a plain name.`)
  process.exit(1)
}
console.log(`check-icons: ok (${byName.size} icons)`)
