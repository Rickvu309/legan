import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { Hono } from 'hono'
import { startModules, type Env, type ModuleHandle } from './platform/index.ts'
import { testPlatform } from './platform/testing/index.ts'
import { modules } from './modules.ts'

const SRC = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(SRC, '../..')
const SHARED_TYPES = join(ROOT, 'shared')
const inside = (dir: string, path: string) => path === dir || path.startsWith(`${dir}/`)
const CODE = /\.(ts|mts|cts|js|mjs|cjs)$/

const OWNED_PATHS: Record<string, readonly string[]> = {
  identity: ['/auth', '/members'],
  workspace: ['/issues', '/sync'],
  grants: ['/grants'],
  files: ['/files'],
  machines: ['/hub-plan', '/machines', '/runner/accounts', '/runner/checks', '/runner/code', '/runner/connections', '/runner/grants', '/runner/hub', '/runner/me', '/runner/pair', '/runner/poll'],
  runs: ['/runs', '/runner/runs'],
  decks: ['/decks'],
  documents: ['/documents'],
  factory: ['/factory'],
  subagents: ['/subagents'],
  needs: ['/needs'],
  bot: ['/bot'],
  mcp: ['/grants/connections', '/mcp'],
  channels: ['/channels'],
}

const OWNED_DIRECT: Record<string, readonly string[]> = {
  grants: ['/.well-known', '/oauth'],
  mcp: ['/mcp'],
}

const FILE_URLS_OUTSIDE_PACK: Record<string, string> = {
  'server/src/platform/config.ts': 'server/package.json',
  'server/src/platform/testing/ends-with-test.ts': 'runner/test/only-made-up.cjs',
  'server/src/runnerRefusal.test.ts': 'runner/api.mjs',
  'server/src/modules/runs/toolsOff.test.ts': 'runner/tools.mjs',
  'server/src/modules/runs/real-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/runs/hub-guest-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/runs/hub-heard-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/runs/insideTurn-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/runs/testing/grokDesk.ts': 'runner/cli.mjs',
  'server/src/modules/documents/real-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/accounts-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/heldAgents.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/hub-requests-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/network-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/real-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/tailscale-sign-in-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/channels/real-runner.test.ts': 'runner/cli.mjs',
  'server/src/modules/factory/keyShapes.test.ts': 'runner/fixtures/key-samples.json',
  'server/src/modules/factory/keyPatterns.test.ts': 'runner/redact.mjs',
  'server/src/modules/factory/proxied-build.test.ts': 'runner/cli.mjs',
  'server/src/modules/machines/machines.test.ts': 'runner/package.json',
  'server/src/modules/machines/hubCosts.test.ts': 'runner/hub.mjs',
  'server/src/modules/mcp/guide.test.ts': 'docs-site/content/docs/connect-an-agent/levels-and-limits.mdx',
  'server/src/modules/decks/demoDecks.test.ts': 'app/src/pages/workspace/documents/demoDecks.json',
  'server/src/modules/runs/skills.test.ts': 'runner/fixtures/skill-names.json',
  'server/src/modules/runs/tokens.test.ts': 'runner/fixtures/events.json',
  'server/src/modules/runs/work.test.ts': 'runner/fixtures/short-results.json',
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

const startsRunner = Object.entries(FILE_URLS_OUTSIDE_PACK).filter(([, target]) => target === 'runner/cli.mjs').map(([file]) => file)

test('every test that starts the runner gives it a home folder of its own', () => {
  const without = startsRunner.filter(file => !/\bHOME: [a-z]/.test(readFileSync(join(ROOT, file), 'utf8')))
  assert.deepEqual(without, [], 'Add HOME, set to a folder this test made, to the variables the runner starts with.')
})

test('every test that starts the runner says which Grok Build it has, so none looks for the one of the computer', () => {
  const without = startsRunner.filter(file => !/\bLEGAN_GROK: [a-z]|`LEGAN_\$\{name\.toUpperCase\(\)\}`/.test(readFileSync(join(ROOT, file), 'utf8')))
  assert.deepEqual(without, [], 'Add LEGAN_GROK, set to a program this test made or to a file that isn’t there, to the variables the runner starts with.')
})

const platform = await testPlatform()
after(() => platform.close())

function strays(name: string, handle: ModuleHandle): string[] {
  const served = (add: ((app: Hono<Env>) => void) | undefined, owned: readonly string[] = [], before = '') => {
    const app = new Hono<Env>()
    add?.(app)
    return app.routes
      .filter(route => !owned.some(prefix => route.path === prefix || route.path.startsWith(`${prefix}/`)))
      .map(route => `${name} serves ${route.method} ${before}${route.path}`)
  }
  return [...served(handle.routes?.bind(handle), OWNED_PATHS[name], '/api'), ...served(handle.direct?.bind(handle), OWNED_DIRECT[name], 'MCP_HOST')]
}

test('each module serves only the paths it owns', () => {
  const handles = startModules(modules, platform)
  assert.deepEqual(Object.keys(OWNED_PATHS), modules.map(module => module.name))
  const found = handles.flatMap((handle, i) => strays(modules[i]?.name ?? '', handle))
  assert.deepEqual(found, [], 'Serve a path from the module that owns its behaviour, and record a new prefix in OWNED_PATHS, or in OWNED_DIRECT for one at MCP_HOST.')
})

test('a stray path is found at both names, whichever way a module adds it', () => {
  const handle: ModuleHandle = {
    routes: app => void app.get('/grants/list', c => c.body(null)).get('/oauth/token', c => c.body(null)),
    direct: app => void app.post('/oauth/token', c => c.body(null)).get('/issues/stolen', c => c.body(null)).get('/grants/list', c => c.body(null)),
  }
  assert.deepEqual(strays('grants', handle), ['grants serves GET /api/oauth/token', 'grants serves GET MCP_HOST/issues/stolen', 'grants serves GET MCP_HOST/grants/list'])
  assert.deepEqual(strays('workspace', { direct: app => void app.get('/issues/stolen', c => c.body(null)) }), ['workspace serves GET MCP_HOST/issues/stolen'])
})

test('server has no pack_todo.yml files and no enforce_*: false in pack.yml', () => {
  const allFiles = readdirSync(resolve(SRC, '..'), { recursive: true, encoding: 'utf8' })
    .filter(path => !path.split('/').includes('node_modules'))
  const todos = allFiles.filter(path => path === 'pack_todo.yml' || path.endsWith('/pack_todo.yml'))
  assert.deepEqual(todos, [], 'Fix server boundary violations instead of recording them in pack_todo.yml.')
  const disabled = allFiles
    .filter(path => path === 'pack.yml' || path.endsWith('/pack.yml'))
    .flatMap(path => {
      const text = readFileSync(resolve(SRC, '..', path), 'utf8')
      return findAll(/^\s*enforce_\w+\s*:\s*false\b/gm, text).map(({ line }) => `server/${path}:${line}`)
    })
  assert.deepEqual(disabled, [], 'Keep every packwerk check enabled under server/.')
})

test('server tests never mock modules with mock.module', () => {
  const found = sources
    .filter(file => /\.test\.[cm]?[jt]s$/.test(file))
    .flatMap(file => findAll(/\bmock\.module\s*\(/g, readFileSync(file, 'utf8')).map(({ line }) => `${repo(file)}:${line}`))
  assert.deepEqual(found, [], 'Test server modules through index.ts or HTTP with real Postgres; do not mock own modules.')
})

function forbidProxy<T extends object>(cap: string, allow: Record<string, unknown> = {}): T {
  return new Proxy(allow as T, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && prop in target) return Reflect.get(target, prop, receiver)
      return () => { throw new Error(`${cap}.${String(prop)} was called during module start()`) }
    },
  })
}

test('module start() performs no I/O', () => {
  const noIoPlatform = {
    ...platform,
    outbox: forbidProxy<typeof platform.outbox>('outbox', { on() {}, atMost() {} }),
    db: forbidProxy<typeof platform.db>('db'),
    mail: forbidProxy<typeof platform.mail>('mail'),
    files: forbidProxy<typeof platform.files>('files'),
  }
  assert.doesNotThrow(() => startModules(modules, noIoPlatform))
})

const CONTEXT_ALLOWED = new Set(['identity:confirmedLately', 'identity:connection', 'identity:requireAccount', 'identity:requireReader', 'machines:requireMachine'])

function handleContextViolations(modName: string, fileLabel: string, text: string): string[] {
  const handleMatch = /export type \w+Handle\s*=\s*\{([\s\S]*?)^\}/m.exec(text)
  if (!handleMatch) return []
  const body = handleMatch[1] ?? ''
  const baseIndex = handleMatch.index + handleMatch[0].indexOf('{') + 1
  const out: string[] = []
  let i = 0
  while (i < body.length) {
    const m = /^\s*(\w+)\s*\(/.exec(body.slice(i))
    if (!m) {
      const nl = body.indexOf('\n', i)
      i = nl < 0 ? body.length : nl + 1
      continue
    }
    const method = m[1] ?? ''
    const open = i + m[0].length - 1
    let depth = 1
    let j = open + 1
    while (j < body.length && depth > 0) {
      if (body[j] === '(') depth++
      else if (body[j] === ')') depth--
      j++
    }
    const params = body.slice(open + 1, j - 1)
    if (/\bContext\b/.test(params) && !CONTEXT_ALLOWED.has(`${modName}:${method}`)) {
      out.push(`${fileLabel}:${lineOf(text, baseIndex + i + (m[0].search(/\w/) || 0))} ${modName}.${method} takes Hono Context`)
    }
    const sep = body.slice(j).search(/[;\n]/)
    i = sep < 0 ? body.length : j + sep + 1
  }
  return out
}

test('module handle methods take typed ids, never a Hono Context outside auth guards', () => {
  const found = modules.flatMap(mod => {
    const file = join(SRC, 'modules', mod.name, 'index.ts')
    return handleContextViolations(mod.name, repo(file), readFileSync(file, 'utf8'))
  })
  assert.deepEqual(found, [], 'Module handles take typed ids and return typed values; only auth guards accept Hono Context.')
  const multiline = 'export type DemoHandle = {\n  bad(\n    done: () => void,\n    c: Context<Env>,\n  ): Promise<void>\n  ok(): void; alsoBad(c: Context<Env>): void\n}\n'
  assert.deepEqual(handleContextViolations('demo', 'demo/index.ts', multiline), [
    'demo/index.ts:2 demo.bad takes Hono Context',
    'demo/index.ts:6 demo.alsoBad takes Hono Context',
  ])
})

test('server modules do not use z.coerce.number() for query or body parsing', () => {
  const found = sources
    .filter(file => inside(join(SRC, 'modules'), file) && !/\.test\.[cm]?[jt]s$/.test(file))
    .flatMap(file => findAll(/\bz\.coerce\.number\s*\(/g, readFileSync(file, 'utf8')).map(({ line }) => `${repo(file)}:${line}`))
  assert.deepEqual(found, [], 'Do not use z.coerce.number() in server modules; it coerces empty strings to 0 and accepts whitespace or hex/scientific notation. Validate strict decimal strings or JSON numbers explicitly.')
})
