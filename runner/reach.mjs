import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'

export const SECRET_PATHS = [
  '.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker', '.okta', '.claude', '.claude.json', '.codex', '.netrc', '.npmrc', '.pypirc', '.pgpass',
  '.git-credentials', '.vault-token', '.terraformrc', '.terraform.d', '.config', '.cargo/credentials.toml', '.gem/credentials', '.local/share/keyrings', 'Library',
]
const TOOLS = [
  '.nvm', '.volta', '.fnm', '.local/share/fnm', '.asdf', '.local/share/mise/installs', '.local/share/mise/shims', '.pyenv', '.rbenv', '.rustup', '.cargo/bin', '.bun', '.deno',
  '.local/bin', '.local/share/uv/python', '.local/share/uv/tools', '.local/share/pipx/venvs', '.local/share/pnpm',
]
const TOOL_HOMES = { NVM_DIR: '.nvm', VOLTA_HOME: '.volta', ASDF_DATA_DIR: '.asdf', MISE_DATA_DIR: '.local/share/mise', PYENV_ROOT: '.pyenv', RBENV_ROOT: '.rbenv', RUSTUP_HOME: '.rustup' }
const SECRET_NAME = /token|secret|passw|credential|api_?key|private_?key|auth_sock|^(?:ANTHROPIC|OPENAI|CLAUDE|CODEX|LEGAN|AWS|DBUS)_/i
const PROXY_NAME = /^(?:https?|all|ftp)_proxy$/i

export const secretNames = (env = process.env) => Object.keys(env).filter(name => SECRET_NAME.test(name))
export const quietEnv = env => Object.fromEntries(Object.entries(env).filter(([name]) => !SECRET_NAME.test(name) && !PROXY_NAME.test(name)))

export const real = path => { try { return realpathSync(path) } catch { return null } }
const holds = (outer, inner) => outer === '/' || inner === outer || inner.startsWith(`${outer}/`)

export function mayOpen(path) {
  const home = real(homedir())
  const folder = real(path)
  if (!folder || holds(folder, home)) return null
  const secrets = SECRET_PATHS.map(name => join(home, name)).flatMap(name => [name, real(name)]).filter(Boolean)
  return secrets.some(secret => holds(secret, folder) || holds(folder, secret)) ? null : folder
}

export function toolFolders(added = []) {
  const places = [...TOOLS.map(name => join(homedir(), name)), ...added]
  return [...new Set(places.filter(mayOpen))]
}

export function installOf(command) {
  const places = isAbsolute(command) ? [command] : [...(process.env.PATH ?? '').split(delimiter).filter(Boolean), join(homedir(), '.local/bin')].map(folder => join(folder, command))
  const file = places.map(real).find(Boolean)
  if (!file) return []
  const [, scope] = /^(.*\/node_modules\/@[^/]+)\//.exec(file) ?? []
  const packages = real(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'packages'))
  if (packages && dirname(file) !== packages && holds(packages, file)) return [dirname(file)]
  return [scope ?? dirname(file)].filter(mayOpen)
}

export const toolHomes = () => Object.fromEntries(Object.entries(TOOL_HOMES).map(([name, folder]) => [name, join(homedir(), folder)]).filter(([, folder]) => existsSync(folder)))

export const secretFiles = () => [...SECRET_PATHS.map(path => `~/${path}`), ...['runner.json', 'hub', 'hub-use.json', 'hub-sessions', 'sources'].map(name => resolve(process.env.LEGAN_HOME || join(homedir(), '.legan'), name))]
