// Fails when CSS or JSX reads a custom property that nothing defines, so a renamed or removed token
// (say an old --hover-a) can't come back unnoticed: an undefined var() silently renders nothing.
//   npm run check:tokens
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../src', import.meta.url))
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
const files = walk(root).filter(f => /\.(css|jsx?|mdx)$/.test(f))

const defined = new Set()
const used = []
for (const f of files) {
  const text = readFileSync(f, 'utf8')
  // definitions: "--name:" in CSS, or '--name': in a style object, or setProperty('--name')
  for (const m of text.matchAll(/(?:^|[\s{;'"(])(--[a-z0-9-]+)\s*['"]?\s*[:,]/gim)) defined.add(m[1])
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) used.push({ name: m[1], file: relative(root, f), line: i + 1 })
  })
}

const missing = used.filter(u => !defined.has(u.name))
if (missing.length) {
  console.error(`check-tokens: ${missing.length} use(s) of undefined tokens\n`)
  for (const m of missing) console.error(`  ${m.file}:${m.line}  ${m.name}`)
  console.error(`\nUse a token from src/design-system/tokens/tokens.css; names follow src/design-system/GLOSSARY.md.`)
  process.exit(1)
}
console.log(`check-tokens: ok (${used.length} uses, ${defined.size} defined)`)
