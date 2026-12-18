import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parse } from 'yaml'

export type Text = { file: string; text: string }

export type PackData = {
  name: string
  prefix: string
  ownsTables: readonly string[]
  migrations: readonly Text[]
  sources: readonly Text[]
}

const NAME = '([a-z_][a-z0-9_]*)'
const CREATED = new RegExp(`\\bcreate\\s+(?:or\\s+replace\\s+)?(?:unique\\s+)?(table|index|sequence|view|materialized\\s+view|type|function|trigger)\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?${NAME}`, 'g')
const DROPPED = new RegExp(`\\bdrop\\s+table\\s+(?:if\\s+exists\\s+)?${NAME}`, 'g')
const CONSTRAINT = new RegExp(`\\bconstraint\\s+(?:if\\s+exists\\s+)?${NAME}`, 'g')
const NAMED = new RegExp(`\\b(?:table|from|join|into|(?<!\\b(?:for|key|do)\\s+)update|references)\\s+(?:only\\s+)?(?:if\\s+(?:not\\s+)?exists\\s+)?${NAME}`, 'g')
const INDEXED = new RegExp(`\\bindex\\b[^;]*?\\bon\\s+(?:only\\s+)?${NAME}`, 'g')
const SNAKE = /\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g

const sqlOf = (text: string) => text.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''").toLowerCase()

const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length

const matches = (pattern: RegExp, text: string) => [...text.matchAll(pattern)].map(m => ({ name: m.at(-1) ?? '', kind: m[1] ?? '', line: lineOf(text, m.index) }))

const isTest = (file: string) => file.endsWith('.test.ts') || file.includes('/testing/')

export function tableProblems(packs: readonly PackData[]): string[] {
  const problems: string[] = []
  const created = new Map<string, Set<string>>()
  for (const pack of packs) {
    const ever = new Set<string>()
    const live = new Set<string>()
    const sqls = [...pack.migrations, ...pack.sources.filter(s => !isTest(s.file))]
    for (const migration of sqls) {
      const sql = sqlOf(migration.text)
      for (const m of matches(CREATED, sql)) {
        if (m.kind === 'table') {
          ever.add(m.name)
          live.add(m.name)
        }
        if (!m.name.startsWith(`${pack.prefix}_`)) problems.push(`${migration.file}:${m.line} creates ${m.kind} ${m.name}; name it ${pack.prefix}_… because ${pack.name} owns it`)
      }
      for (const m of matches(DROPPED, sql)) live.delete(m.name)
      for (const m of matches(CONSTRAINT, sql)) {
        if (!m.name.startsWith(`${pack.prefix}_`)) problems.push(`${migration.file}:${m.line} names constraint ${m.name}; name it ${pack.prefix}_… because ${pack.name} owns it`)
      }
    }
    for (const table of live) {
      if (!pack.ownsTables.includes(table)) problems.push(`${pack.name} creates table ${table} but its pack.yml does not list it under owns_tables`)
    }
    for (const table of pack.ownsTables) {
      if (!live.has(table)) problems.push(`${pack.name}/pack.yml lists ${table} under owns_tables but no migration of ${pack.name} creates it`)
    }
    created.set(pack.name, ever)
  }
  const ownerOf = new Map<string, string>()
  for (const [name, tables] of created) for (const table of tables) ownerOf.set(table, name)
  const prefixOwner = new Map(packs.map(p => [p.prefix, p.name]))
  for (const pack of packs) {
    const own = created.get(pack.name) ?? new Set<string>()
    for (const migration of pack.migrations) {
      const sql = sqlOf(migration.text)
      for (const m of [...matches(NAMED, sql), ...matches(INDEXED, sql)]) {
        if (!own.has(m.name)) problems.push(`${migration.file}:${m.line} names ${m.name}, which is not a table of ${pack.name}; a migration touches only its own module's tables`)
      }
    }
    for (const source of pack.sources) {
      const flagged = new Set<number>()
      for (const m of matches(SNAKE, source.text)) {
        const owner = ownerOf.get(m.name)
        if (owner && owner !== pack.name && !flagged.has(m.line)) {
          flagged.add(m.line)
          problems.push(`${source.file}:${m.line} names ${m.name}, a table of ${owner}; call ${owner}'s public functions instead`)
        }
      }
      for (const m of matches(NAMED, source.text)) {
        const owner = prefixOwner.get(m.name.split('_')[0] ?? '')
        if (!owner || ownerOf.has(m.name) || flagged.has(m.line)) continue
        if (owner !== pack.name) problems.push(`${source.file}:${m.line} names ${m.name}, which carries the prefix of ${owner}; call ${owner}'s public functions instead`)
        else if (!isTest(source.file)) problems.push(`${source.file}:${m.line} names ${m.name}, which no migration of ${pack.name} creates`)
      }
    }
  }
  return problems
}

const walk = (dir: string, skip: (path: string) => boolean): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (skip(path)) return []
    if (entry.isDirectory()) return walk(path, skip)
    return [path]
  })

export function serverPacks(root: string): PackData[] {
  const src = join(root, 'server/src')
  const modules = join(src, 'modules')
  const dirs = [join(src, 'platform'), ...readdirSync(modules).map(name => join(modules, name))]
  const packs = [src, ...dirs]
  const text = (path: string): Text => ({ file: relative(root, path), text: readFileSync(path, 'utf8') })
  return packs.map(dir => {
    const manifest = parse(readFileSync(join(dir, 'pack.yml'), 'utf8')) as { owns_tables?: string[] }
    const nested = (path: string) => path !== dir && packs.includes(path)
    const files = walk(dir, nested)
    const name = dir === src ? 'server/src' : relative(root, dir)
    return {
      name,
      prefix: dir === src ? 'server' : relative(dir === join(src, 'platform') ? src : modules, dir),
      ownsTables: manifest.owns_tables ?? [],
      migrations: files.filter(f => f.endsWith('.sql') && f.includes('/migrations/')).toSorted().map(text),
      sources: files.filter(f => f.endsWith('.ts')).map(text),
    }
  })
}
