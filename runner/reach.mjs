import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { OWN_KEY, SHARED_KEY } from './account-keys.mjs'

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
const SECRET_WORDS = new Set(['KEY', 'KEYS', 'PAT', 'AUTH', 'PASS', 'PASSPHRASE', 'PASSCODE', 'PWD', 'DSN', 'CREDS', 'JWT'])
const SECRET_ADDRESS = /(?:^|_)(?:DATABASE|DB|PG|POSTGRES|POSTGRESQL|MYSQL|MARIADB|MONGO|MONGODB|REDIS|AMQP|RABBITMQ|WEBHOOK)(?:_[A-Z0-9]+)*_(?:URL|URI)$|(?:^|_)CONNECTION_?STRING$/
const FOLDERS = new Set(['PWD', 'OLDPWD'])
const OPEN_NAMES = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR', 'TMP', 'TEMP',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NIX_SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE',
  ...Object.keys(TOOL_HOMES), 'JAVA_HOME', 'ANDROID_HOME', 'ANDROID_SDK_ROOT', 'DOTNET_ROOT', 'GOROOT', 'GOTOOLCHAIN', 'PNPM_HOME', 'BUN_INSTALL', 'HOMEBREW_PREFIX',
  'SDKROOT', 'DEVELOPER_DIR', 'MACOSX_DEPLOYMENT_TARGET',
])
const NAME = /^[a-z_][a-z0-9_]{0,99}$/i

export function nameProblem(name) {
  if (!NAME.test(name)) return 'it isn’t the name of a variable'
  const parts = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()
  if (SECRET_NAME.test(name) || (!FOLDERS.has(name) && parts.split('_').some(part => SECRET_WORDS.has(part.replace(/\d+$/, ''))))) return 'its name looks like a password, a key or a token'
  return SECRET_ADDRESS.test(parts) ? 'an address with such a name often holds a password' : null
}
export const namedEnv = env => Object.fromEntries(Object.entries(env).filter(([name]) => NAME.test(name)))
export const openNames = (added = [], env = process.env) => Object.keys(env).filter(name => OPEN_NAMES.has(name) || /^LC_[A-Z]+$/.test(name) || added.includes(name))
export const openEnv = (added, env = process.env) => Object.fromEntries(openNames(added, env).map(name => [name, env[name]]))
export const closedNames = (added, env = process.env) => {
  const open = new Set(openNames(added, env))
  return Object.keys(namedEnv(env)).filter(name => !open.has(name))
}

export const MAC_PERL = '/System/Library/Perl'
export const CODEX_SYSTEM = ['/usr', '/opt', '/nix', MAC_PERL]
export const SYSTEM = [...CODEX_SYSTEM, '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/etc']
export const HIDDEN_ON_MAC = ['/Users', '/Volumes', '/private/tmp', '/private/var/tmp', '/private/var/folders', '/private/var/root']

export const real = path => { try { return realpathSync(path) } catch { return null } }
export const holds = (outer, inner) => outer === '/' || inner === outer || inner.startsWith(`${outer}/`)

export const everyBuildReads = path => process.platform === 'darwin' ? !HIDDEN_ON_MAC.some(folder => holds(folder, path)) : SYSTEM.map(real).some(folder => folder && holds(folder, path))

const ownHome = () => resolve(process.env.LEGAN_HOME || join(homedir(), '.legan'))
const leganHomes = home => [join(home, '.legan'), ownHome()]

export function mayOpen(path) {
  const home = real(homedir())
  const folder = real(path)
  if (!folder || holds(folder, home)) return null
  const secrets = [...SECRET_PATHS.map(name => join(home, name)), ...leganHomes(home)].flatMap(name => [name, real(name)]).filter(Boolean)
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

const ORDINARY = new Set(['Library', '.config'])
const SECRET_INSIDE = [
  ...SECRET_PATHS.filter(path => !ORDINARY.has(path)), '.env', '.envs', '.secrets', '.password-store', '.htpasswd', '.dockercfg', '.dockerconfigjson', '_netrc', '.s3cfg', '.boto', '.my.cnf',
  ...['gh', 'hub', 'gcloud', 'doctl', 'rclone', 'op', 'stripe'].map(name => `.config/${name}`),
].map(path => `/${path.toLowerCase()}/`)
const BACKUP = /(?:~|#| copy| \(\d+\)|[._-](?:bak|backup|old|orig|original|save|saved|copy|swp|swo|tmp|enc|\d{1,14}))+$/
const KEY_FILE = /^(?:.*\.(?:pem|key|p8|p12|pfx|jks|jceks|bks|keystore|keytab|ppk|kdb|kdbx|agekey|ovpn)(?:\.txt)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:[._-].*)?)$/
const DATA = String.raw`\.(?:json|ya?ml|toml|ini|xml|properties|cfg|conf|csv|txt)`
const SETTINGS_FILE = [
  /^\.env(?:rc)?(?:[._-].*)?$|^\.dev\.vars(?:\..*)?$|^.+\.env$|^\.flaskenv$/,
  /\.tfstate(?:\..*)?$|\.tfvars(?:\.json)?$/,
  new RegExp(String.raw`^auth\.json$|^(?:.*[._-])?kubeconfig(?:[_-][a-z0-9_-]+)?(?:${DATA})?$`),
  new RegExp(String.raw`^(?:.*[._-])?(?:credentials?|secrets?|passwords|service[_-]?account)(?:[._-].*)?${DATA}$|^(?:credentials|secrets|passwords)$`),
  new RegExp(String.raw`^(?:.*[._-])?(?:private|access|root)[_-]?keys?${DATA}$|^key\.properties$|-firebase-adminsdk-.*\.json$`),
  /^(?:.*[._-])?password\.txt$|^\.(?:password|secret|vault[_-]pass(?:word)?)$|^secring\.gpg$|^\.mylogin\.cnf$|^pgpass\.conf$/,
]
const EXAMPLE = new RegExp(String.raw`^(?:example|sample|template)\.(?:env|tfvars)$|[._-](?:example|sample|template|dist)(?:${DATA}|\.env|\.tfvars)?$`)

const spelled = name => [name, name.replace(/([a-z0-9])([A-Z])/g, '$1-$2')].map(one => one.toLowerCase())

export function secretInRepository(path) {
  const lower = path.toLowerCase()
  const at = lower.lastIndexOf('/') + 1
  const name = lower.slice(at).replace(/^#/, '').replace(BACKUP, '')
  if (SECRET_INSIDE.some(secret => `/${lower.slice(0, at)}${name}/`.includes(secret))) return true
  if (KEY_FILE.test(name) && !name.endsWith('.pub')) return true
  const spellings = spelled(path.slice(at)).map(one => one.replace(/^#/, '').replace(BACKUP, ''))
  return spellings.some(one => SETTINGS_FILE.some(kind => kind.test(one))) && !spellings.some(one => EXAMPLE.test(one))
}

const OWN_FILES = ['runner.json', 'hub', 'hub-use.json', 'hub-sessions', 'sources', OWN_KEY, SHARED_KEY]
const LEFT_BEHIND = /\.\d+\.tmp$/
const leftIn = folder => { try { return readdirSync(folder).filter(name => LEFT_BEHIND.test(name) && OWN_FILES.includes(name.replace(LEFT_BEHIND, ''))) } catch { return [] } }

export function secretFiles() {
  const folders = [...new Set([ownHome(), real(ownHome())].filter(Boolean))]
  return [...SECRET_PATHS.map(path => `~/${path}`), ...folders.flatMap(folder => [...new Set([...OWN_FILES, ...leftIn(folder)])].map(name => join(folder, name)))]
}
