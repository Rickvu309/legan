import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { readThemes } from '../../../app/scripts/token-contract.mjs'
import { describeExpected, resolveRoles } from '../../../app/scripts/linear-roles.mjs'

export const CODE = ['*.js', '*.jsx', '*.mjs', '*.cjs', '*.ts', '*.tsx', '*.html']
export const STYLE = ['*.css']
export const STEPS = ['*.steps']
export const SOURCE = [...CODE, ...STYLE, ...STEPS, '*.sql', '*.yml']
const SKIP = [':!*bun.lock', ':!*package-lock.json', ':!*.min.js', ':!*/dist/*', ':!*/storybook-static/*']
const TOKENS = 'app/src/design-system/tokens/tokens.css'

export const isStory = file => /\.stories\.[cm]?[jt]sx?$/.test(file)
export const isTest = file => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || /(^|\/)(testing|test|fixtures)\//.test(file)
export const isSteps = file => file.endsWith('.steps')
export const isProduct = file => !isStory(file) && !isTest(file) && !isSteps(file) && /^(app\/src|server\/src|site\/(src|worker)|runner)\//.test(file)

export function repo(root, run = execFile) {
  const files = new Map()
  const lines = file => {
    if (!files.has(file)) files.set(file, existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8').split('\n') : [])
    return files.get(file)
  }

  let tryPcre = true
  const search = (args, paths, within, output) => new Promise(resolve => {
    const scope = within.length ? within.flatMap(w => paths.map(p => `:(glob)${w.replace(/\/$/, '')}/**/${p}`)) : paths
    const engine = args.indexOf('-E')
    const fast = tryPcre && engine >= 0 && !args.includes('-F')
    const flags = fast ? args.with(engine, '-P') : args
    run('git', ['grep', output, '-I', '--untracked', '--no-color', ...flags, '--', ...scope, ...SKIP], { cwd: root, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (fast && error && error.code !== 1) {
        tryPcre = false
        return resolve(search(args, paths, within, output))
      }
      if (output === '-q') return resolve(!error)
      resolve(error && error.code !== 1 ? [] : stdout.split('\n').filter(Boolean))
    })
  })

  const grep = async (args, paths = SOURCE, within = []) => {
    const rows = await search(args, paths, within, '-n')
    return rows.map(row => {
      const a = row.indexOf(':')
      const b = row.indexOf(':', a + 1)
      return { file: row.slice(0, a), line: Number(row.slice(a + 1, b)), text: row.slice(b + 1) }
    }).filter(hit => hit.line > 0)
  }
  const matches = (pattern, paths, within = []) => search(['--no-line-number', '--no-column', '-o', '-E', pattern], paths, within, '-h')
  const contains = (text, paths) => search(['-i', '-F', '-e', text], paths, [], '-q')

  let listed
  const listFiles = () => listed ??= new Promise(resolve => {
    run('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => resolve(error ? [] : stdout.split('\n').filter(Boolean)))
  })

  const owner = file => {
    for (let dir = posix.dirname(file); dir && dir !== '.'; dir = posix.dirname(dir)) {
      const yml = join(root, dir, 'pack.yml')
      if (!existsSync(yml)) continue
      const text = readFileSync(yml, 'utf8')
      return { pack: dir, purpose: text.match(/purpose:\s*(.+)/)?.[1]?.trim(), layer: text.match(/^layer:\s*(\S+)/m)?.[1] }
    }
    return { pack: file.split('/')[0], purpose: null, layer: null }
  }

  const tokens = () => {
    const path = join(root, TOKENS)
    if (!existsSync(path)) return []
    const { roles, shared } = readThemes(readFileSync(path, 'utf8'))
    const light = new Map([...shared, ...roles.light])
    const dark = new Map([...shared, ...roles.dark])
    const resolve = (value, map, depth = 0) => depth > 8 || !value ? value : value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (whole, name) => map.has(name) ? resolve(map.get(name), map, depth + 1) : whole)
    const names = [...new Set([...shared.keys(), ...roles.light.keys()])]
    return names.map(name => {
      const at = lines(TOKENS).findIndex(l => l.trimStart().startsWith(name + ':')) + 1
      const themed = roles.light.has(name)
      return {
        name,
        at,
        value: themed ? roles.light.get(name) : shared.get(name),
        dark: themed ? roles.dark.get(name) : null,
        resolved: resolve(themed ? roles.light.get(name) : shared.get(name), light),
        resolvedDark: themed ? resolve(roles.dark.get(name), dark) : null,
      }
    })
  }

  const parity = () => {
    const table = join(root, 'app/scripts/linear-roles.json')
    const spec = join(root, 'app/scripts/linear-spec.json')
    if (!existsSync(table) || !existsSync(spec)) return []
    try {
      return resolveRoles(JSON.parse(readFileSync(spec, 'utf8')), JSON.parse(readFileSync(table, 'utf8'))).map(role => ({ ...role, linear: describeExpected(role) }))
    } catch {
      return []
    }
  }

  return { root, grep, matches, contains, lines, owner, tokens, parity, files: listFiles, TOKENS }
}

export const rootOf = start => {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'ci/dev.mjs')) && existsSync(join(dir, 'app'))) return dir
    if (dirname(dir) === dir) return null
  }
}
