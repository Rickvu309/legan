import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { parseSync } from 'oxc-parser'

export const ROUTES_MODULE = 'virtual:legan-page-routes'
export const ROUTE_PRELOADS_ID = 'legan-route-preloads'
const RESOLVED = '\0' + ROUTES_MODULE
const META = ['path', 'area', 'layout']

const keyName = property => property.key?.name ?? property.key?.value
const ENTRIES = ['index.tsx', 'index.jsx']
export const pageEntry = (pages, pack) => ENTRIES.map(name => join(pages, pack, name)).find(file => existsSync(file))
const TYPED = new Set(['TSSatisfiesExpression', 'TSAsExpression', 'ParenthesizedExpression'])
const untyped = node => TYPED.has(node?.type) ? untyped(node.expression) : node

function literal(node, feature, where) {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'MemberExpression' && node.object.name === 'feature' && node.property.name === 'to' && feature?.to) return feature.to
  throw new Error(`${where}: a route's path, area and layout must be plain strings so the product build can split pages`)
}

export function readPackRoutes(file, source, feature) {
  const { program, errors } = parseSync(file, source)
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`)
  const declaration = program.body
    .flatMap(node => node.type === 'ExportNamedDeclaration' ? node.declaration?.declarations || [] : [])
    .find(node => node.id.name === 'routes')
  if (!declaration) return []
  const list = untyped(declaration.init)
  if (list?.type !== 'ArrayExpression') throw new Error(`${file}: routes must be an array literal`)
  return list.elements.map(element => {
    if (element?.type !== 'ObjectExpression') throw new Error(`${file}: each route must be an object literal`)
    const route = {}
    for (const property of element.properties) {
      const name = keyName(property)
      if (META.includes(name)) route[name] = literal(property.value, feature, file)
    }
    if (!route.path) throw new Error(`${file}: a route has no path`)
    return route
  })
}

export function readPageRoutes(appDir) {
  const pages = join(appDir, 'src/pages')
  return readdirSync(pages, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && pageEntry(pages, entry.name))
    .map(entry => entry.name)
    .sort()
    .flatMap(pack => {
      const file = pageEntry(pages, pack)
      const featureFile = join(pages, pack, 'feature.json')
      const feature = existsSync(featureFile) ? JSON.parse(readFileSync(featureFile, 'utf8')) : null
      return readPackRoutes(file, readFileSync(file, 'utf8'), feature).map(route => ({ ...route, pack }))
    })
}

export const specificity = path => path.split('/').reduce((n, segment) => n + (segment.startsWith(':') ? 1 : segment ? 3 : 0), 0)

const packOfModule = (appDir, id) => {
  const parts = relative(join(appDir, 'src/pages'), id).split(sep)
  return parts.length === 2 && ENTRIES.includes(parts[1]) ? parts[0] : null
}

export function routePreloads(appDir, bundle, routes, entry = 'index') {
  const chunks = Object.values(bundle).filter(file => file.type === 'chunk')
  const byName = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
  const entryChunk = chunks.find(chunk => chunk.isEntry && chunk.name === entry)
  if (!entryChunk) throw new Error(`No entry chunk named ${entry}`)
  const closure = start => {
    const seen = new Set()
    const visit = name => {
      if (seen.has(name)) return
      seen.add(name)
      for (const next of byName.get(name)?.imports || []) visit(next)
    }
    visit(start)
    return seen
  }
  const onPage = closure(entryChunk.fileName)
  const styles = names => [...names].flatMap(name => [...(byName.get(name)?.viteMetadata?.importedCss || [])])
  const onPageStyles = new Set(styles(onPage))
  const packFiles = new Map()
  for (const chunk of chunks) {
    const pack = chunk.isDynamicEntry && chunk.facadeModuleId && packOfModule(appDir, chunk.facadeModuleId)
    if (!pack) continue
    const scripts = [...closure(chunk.fileName)].filter(name => !onPage.has(name))
    const css = [...new Set(styles(scripts))].filter(name => !onPageStyles.has(name))
    packFiles.set(pack, { scripts, styles: css })
  }
  const missing = [...new Set(routes.map(route => route.pack))].filter(pack => !packFiles.has(pack))
  if (missing.length) throw new Error(`No lazy chunk for page packs ${missing.join(', ')}`)
  return {
    routes: [...routes].sort((a, b) => specificity(b.path) - specificity(a.path)).map(route => [route.path, route.pack]),
    packs: Object.fromEntries([...packFiles].sort(([a], [b]) => a.localeCompare(b))),
  }
}

export function pageRoutes(appDir) {
  let routes = []
  let command = 'build'
  return {
    name: 'legan-page-routes',
    configResolved(config) { command = config.command },
    resolveId(source) { return source === ROUTES_MODULE ? RESOLVED : null },
    load(id) {
      if (id !== RESOLVED) return null
      routes = readPageRoutes(appDir)
      if (command === 'serve') for (const pack of new Set(routes.map(route => route.pack))) this.addWatchFile(pageEntry(join(appDir, 'src/pages'), pack))
      return `export default ${JSON.stringify(routes)}`
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        if (!context.bundle || !context.filename.endsWith('index.html') || !routes.length) return html
        const preloads = routePreloads(appDir, context.bundle, routes)
        return { html, tags: [{ tag: 'script', attrs: { type: 'application/json', id: ROUTE_PRELOADS_ID }, children: JSON.stringify(preloads), injectTo: 'body' }] }
      },
    },
  }
}
