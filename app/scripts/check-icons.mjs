// Fails when two icon names draw the same SVG, or one name is defined twice.
// Shared icons live in src/design-system/icons/icons.js with plain names; a page registers only icons no one else has.
//   npm run check:icons
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../src', import.meta.url))
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
const DEF = /^\s*["']?([A-Za-z_][A-Za-z0-9_]*)["']?\s*:\s*(['"`])(<svg.*?)\2\s*,?\s*$/gm

const byName = new Map(), bySvg = new Map()
for (const f of walk(root).filter(f => /\.jsx?$/.test(f))) {
  const text = readFileSync(f, 'utf8')
  if (!f.endsWith('icons.js') && !text.includes('registerIcons(')) continue
  for (const m of text.matchAll(DEF)) {
    const at = relative(root, f), svg = m[3].replace(/\\"/g, '"').replace(/\s+/g, ' ')
    byName.set(m[1], [...(byName.get(m[1]) || []), at])
    bySvg.set(svg, [...(bySvg.get(svg) || []), `${m[1]} (${at})`])
  }
}
const twice = [...byName].filter(([, at]) => at.length > 1)
const same = [...bySvg.values()].filter(names => names.length > 1)
if (twice.length || same.length) {
  console.error(`check-icons: ${twice.length + same.length} problem(s)\n`)
  for (const [n, at] of twice) console.error(`  defined twice: ${n} in ${at.join(', ')}`)
  for (const names of same) console.error(`  same drawing: ${names.join(', ')}`)
  console.error(`\nReuse one name. A glyph more than one page needs goes in src/design-system/icons/icons.js under a plain name.`)
  process.exit(1)
}
console.log(`check-icons: ok (${byName.size} icons)`)
