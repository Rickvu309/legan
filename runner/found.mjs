import { git } from './git.mjs'

const LOCKS = [
  ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'],
]
const INSTALL = { pnpm: 'pnpm install --frozen-lockfile', yarn: 'yarn install --frozen-lockfile', bun: 'bun install --frozen-lockfile', npm: 'npm ci' }
const SCRIPTS = ['test', 'lint', 'typecheck', 'build']
const UNWRITTEN = /no test specified/

function read(text) {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const runs = (manager, script) => {
  if (manager === 'bun') return `bun run ${script}`
  if (script === 'test') return `${manager} test`
  return `${manager} run ${script}`
}

export async function foundIn(path) {
  const files = (await git(['ls-tree', '--name-only', 'HEAD'], { cwd: path })).stdout.split('\n')
  const named = files.includes('package.json') ? read((await git(['show', 'HEAD:package.json'], { cwd: path })).stdout) : null
  if (!named) return { checks: [] }
  const [lock, locked] = LOCKS.find(([file]) => files.includes(file)) ?? []
  const manager = locked ?? Object.keys(INSTALL).find(one => String(named.packageManager).startsWith(`${one}@`)) ?? 'npm'
  const berry = manager === 'yarn' && files.includes('.yarnrc.yml')
  return {
    checks: SCRIPTS.filter(script => typeof named.scripts?.[script] === 'string' && !UNWRITTEN.test(named.scripts[script])).map(script => runs(manager, script)),
    ...(lock && { lock, install: berry ? 'yarn install --immutable' : INSTALL[manager] }),
    unlocked: !lock && ['dependencies', 'devDependencies'].some(list => Object.keys(named[list] ?? {}).length > 0),
  }
}
