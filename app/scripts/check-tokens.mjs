// Fails when CSS or JSX reads a custom property that nothing defines, so a renamed or removed token
// (say an old --hover-a) can't come back unnoticed: an undefined var() silently renders nothing.
//   npm run check:tokens
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkContrast, checkThemes, inspectTokens } from './token-contract.mjs'

const root = fileURLToPath(new URL('../src', import.meta.url))
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
const files = walk(root).filter(f => /\.(css|jsx?|mdx)$/.test(f))

const defined = new Set()
const designTokens = new Set()
const used = []
const inSystem = path => path.startsWith('design-system/')
for (const f of files) {
  const path = relative(root, f).replaceAll('\\', '/')
  const tokens = inspectTokens(path, readFileSync(f, 'utf8'))
  for (const name of tokens.defined) {
    defined.add(name)
    if (inSystem(path)) designTokens.add(name)
  }
  used.push(...tokens.used)
}

const themeCSS = readFileSync(join(root, 'design-system/tokens/tokens.css'), 'utf8')
const { problems, roleCount } = checkThemes(themeCSS)
const contrast = checkContrast(themeCSS)
// Checkbox and switch edges, switch knobs, and the keyboard focus outline.
const controls = ['--shell', '--panel', '--raised', '--selected', '--current', '--group-surface', '--row-highlight', '--on-fill']
const controlContrast = checkContrast(themeCSS, {
  '--control-off': controls, '--accent': controls, '--selected-edge': ['--panel', '--raised', '--selected'],
}, 3)
problems.push(...contrast.problems, ...controlContrast.problems)
for (const { file, line, name } of used) {
  const scope = inSystem(file) ? designTokens : defined
  if (!scope.has(name)) problems.push(`${file}:${line}  undefined ${name}`)
}
if (problems.length) {
  for (const problem of problems) console.error('  ' + problem)
  console.error('check-tokens: failed. See src/design-system/tokens/tokens.css and GLOSSARY.md.')
  process.exit(1)
}
console.log(`check-tokens: ok (${used.length} uses, ${defined.size} defined, ${roleCount} roles in both themes, ${contrast.count + controlContrast.count} contrast checks)`)
