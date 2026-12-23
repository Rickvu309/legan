import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { textSurfaces } from '../src/design-system/tokens/contrast.ts'
import { DURATION, EASE } from '../src/design-system/foundations/motion.ts'
import { checkContrast, checkThemes, inspectTokens, laidOver, unusedTokens } from './token-contract.mjs'

const root = fileURLToPath(new URL('../src', import.meta.url))
const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
const files = walk(root).filter(f => /\.(css|[jt]sx?|mdx)$/.test(f))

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
const lookCSS = readFileSync(join(root, 'design-system/tokens/factory.css'), 'utf8')
const factoryCSS = laidOver(themeCSS, lookCSS)
problems.push(...checkThemes(factoryCSS).problems.map(problem => 'Factory look: ' + problem))
const tokenDir = join(root, 'design-system/tokens')
const site = fileURLToPath(new URL('../../site/src', import.meta.url))
const kebab = key => key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
const product = [...files, ...(existsSync(site) ? walk(site) : []).filter(f => /\.(css|html|[jt]s)$/.test(f))].filter(f => !/\.(stories|test)\.|\/design-system\/docs\//.test(f)).map(f => readFileSync(f, 'utf8'))
const spoken = [...Object.keys(DURATION).map(key => '--duration-' + kebab(key)), ...Object.keys(EASE).map(key => '--ease-' + kebab(key))]
problems.push(...unusedTokens(readdirSync(tokenDir).filter(f => f.endsWith('.css')).map(f => readFileSync(join(tokenDir, f), 'utf8')), [...product, ...spoken], ['--space-']))
const contrast = checkContrast(themeCSS)
const controls = ['--shell', '--panel', '--raised', '--selected', '--current', '--group-surface', '--row-highlight', '--on-fill']
const controlContrast = checkContrast(themeCSS, {
  '--control-off': controls, '--accent': controls, '--selected-edge': ['--panel', '--raised', '--selected'],
}, 3)
const quiet = { ...textSurfaces, '--caption': textSurfaces['--caption'].filter(surface => surface !== '--current'), '--nav': ['--shell', '--panel', '--current'] }
const factoryContrast = checkContrast(factoryCSS, quiet)
problems.push(...contrast.problems, ...controlContrast.problems, ...factoryContrast.problems.map(problem => 'Factory look: ' + problem))
for (const { file, line, name } of used) {
  const scope = inSystem(file) ? designTokens : defined
  if (!scope.has(name)) problems.push(`${file}:${line}  undefined ${name}`)
}
if (problems.length) {
  for (const problem of problems) console.error('  ' + problem)
  console.error('check-tokens: failed. See src/design-system/tokens/tokens.css and GLOSSARY.md.')
  process.exit(1)
}
console.log(`check-tokens: ok (${used.length} uses, ${defined.size} defined, ${roleCount} roles in both themes, ${contrast.count + controlContrast.count + factoryContrast.count} contrast checks)`)
