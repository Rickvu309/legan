import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { Hono } from 'hono'
import { startModules, type Env } from './platform/index.ts'
import { testPlatform } from './platform/testing/index.ts'
import { modules } from './modules.ts'

const SRC = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(SRC, '../..')
const SHARED_TYPES = join(ROOT, 'shared')
const inside = (dir: string, path: string) => path === dir || path.startsWith(`${dir}/`)
const CODE = /\.(ts|mts|cts|js|mjs|cjs)$/

const OWNED_PATHS: Record<string, readonly string[]> = {
  identity: ['/auth'],
  workspace: ['/sync'],
  files: ['/files'],
  machines: ['/machines', '/runner/me', '/runner/pair', '/runner/poll'],
  runs: ['/runs', '/runner/runs'],
  documents: ['/documents'],
  channels: ['/channels'],
}

const FILE_URLS_OUTSIDE_PACK: Record<string, string> = {
  'server/src/platform/config.ts': 'server/package.json',
  'server/src/modules/runs/real-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/documents/real-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/real-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/channels/real-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/machines.test.ts': 'runner/package.json',
}

const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter(path => CODE.test(path) && !path.split('/').includes('node_modules'))
  .map(path => join(SRC, path))

function packOf(path: string): string {
  let dir = dirname(path)
  while (inside(SRC, dir) && !existsSync(join(dir, 'pack.yml'))) dir = dirname(dir)
  return dir
}

const repo = (path: string) => relative(ROOT, path)

function lineOf(text: string, index: number) {
  return text.slice(0, index).split('\n').length
}

function findAll(pattern: RegExp, text: string) {
  return [...text.matchAll(pattern)].map(match => ({ match, line: lineOf(text, match.index) }))
}

test('every dynamic import names its file in a plain string, so ts-packwerk can check it', () => {
  const found = sources.flatMap(file => {
    const text = readFileSync(file, 'utf8')
    return findAll(/\bimport\s*\(\s*(?!['"][^'"`$]*['"]\s*\))/g, text).map(({ line }) => `${repo(file)}:${line}`)
  })
  assert.deepEqual(found, [], 'Give every dynamic import a literal path. A computed path hides the import from ts-packwerk.')
})

function importsLeavingSrc(file: string, text: string): string[] {
  const typeOnly = new Set(findAll(/\bimport\s+type\s[^'"]*?\bfrom\s*['"](\.[^'"]*)['"]/g, text).map(({ match }) => match.index + match[0].length))
  const specifiers = [...findAll(/\bfrom\s*['"](\.[^'"]*)['"]/g, text), ...findAll(/\bimport\s*\(?\s*['"](\.[^'"]*)['"]/g, text)]
  return specifiers
    .filter(({ match }) => {
      const target = resolve(dirname(file), match[1] ?? '')
      if (inside(SRC, target)) return false
      return !(inside(SHARED_TYPES, target) && typeOnly.has(match.index + match[0].length))
    })
    .map(({ match, line }) => `${repo(file)}:${line} imports ${match[1]}`)
}

test('every relative import stays inside server/src, where ts-packwerk checks it, except import type from shared/, which Node erases', () => {
  const found = sources.flatMap(file => importsLeavingSrc(file, readFileSync(file, 'utf8')))
  assert.deepEqual(found, [], 'Code outside server/src is another package. Copy what you need or give it a public home inside server/src. Only import type may name shared/, because the image copies only server/.')
})

test('a value import from shared/ still counts as leaving server/src', () => {
  const file = join(SRC, 'modules/workspace/index.ts')
  const up = '../../../..'
  assert.deepEqual(importsLeavingSrc(file, `import type { Doc } from '${up}/shared/index.ts'\n`), [])
  assert.deepEqual(importsLeavingSrc(file, `import { Doc } from '${up}/shared/index.ts'\n`), ['server/src/modules/workspace/index.ts:1 imports ../../../../shared/index.ts'])
  assert.deepEqual(importsLeavingSrc(file, `import { type Doc } from '${up}/shared/index.ts'\n`), ['server/src/modules/workspace/index.ts:1 imports ../../../../shared/index.ts'])
  assert.deepEqual(importsLeavingSrc(file, `import type { Doc } from '${up}/app/src/x.ts'\n`), ['server/src/modules/workspace/index.ts:1 imports ../../../../app/src/x.ts'])
})

test('a file URL stays inside its own pack, so no module reads another one\'s files', () => {
  const found = sources.flatMap(file => {
    const text = readFileSync(file, 'utf8')
    return findAll(/new URL\(\s*(['"`])((?:(?!\1).)*)\1\s*,\s*import\.meta\.url\s*\)/g, text).flatMap(({ match, line }) => {
      const target = resolve(dirname(file), (match[2] ?? '').split('${')[0] ?? '')
      if (inside(SRC, target) && packOf(join(target, 'x')) === packOf(file)) return []
      if (FILE_URLS_OUTSIDE_PACK[repo(file)] === repo(target)) return []
      return [`${repo(file)}:${line} points at ${repo(target)}`]
    })
  })
  assert.deepEqual(found, [], 'Read another pack\'s files through its public interface, not by path.')
})

const platform = await testPlatform()
after(() => platform.close())

test('each module serves only the paths it owns', () => {
  const handles = startModules(modules, platform)
  assert.deepEqual(Object.keys(OWNED_PATHS), modules.map(module => module.name))
  const found = handles.flatMap((handle, i) => {
    const name = modules[i]?.name ?? ''
    const api = new Hono<Env>()
    handle.routes?.(api)
    const owned = OWNED_PATHS[name] ?? []
    return api.routes
      .filter(route => !owned.some(prefix => route.path === prefix || route.path.startsWith(`${prefix}/`)))
      .map(route => `${name} serves ${route.method} /api${route.path}`)
  })
  assert.deepEqual(found, [], 'Serve a path from the module that owns its behaviour, and record a new prefix in OWNED_PATHS and docs/LEGAN-BETA-ARCHITECTURE.md.')
})
