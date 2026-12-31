import { accessSync, closeSync, constants, existsSync, mkdirSync, openSync, readSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { OWN_KEY, SHARED_KEY } from './account-keys.mjs'

export const SECRET_PATHS = [
  '.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker', '.okta', '.claude', '.claude.json', '.codex', '.grok', '.netrc', '.npmrc', '.pypirc', '.pgpass',
  '.git-credentials', '.vault-token', '.terraformrc', '.terraform.d', '.config', '.cargo/credentials.toml', '.gem/credentials', '.local/share/keyrings', 'Library',
]
const SECRET_FILES = new Set(['.claude.json', '.netrc', '.npmrc', '.pypirc', '.pgpass', '.git-credentials', '.vault-token', '.terraformrc', '.cargo/credentials.toml', '.gem/credentials'])
const TOOLS = [
  '.nvm', '.volta', '.fnm', '.local/share/fnm', '.asdf', '.local/share/mise/installs', '.local/share/mise/shims', '.pyenv', '.rbenv', '.rustup', '.cargo/bin', '.bun', '.deno',
  '.local/bin', '.local/share/uv/python', '.local/share/uv/tools', '.local/share/pipx/venvs', '.local/share/pnpm',
]
const TOOL_HOMES = { NVM_DIR: '.nvm', VOLTA_HOME: '.volta', ASDF_DATA_DIR: '.asdf', MISE_DATA_DIR: '.local/share/mise', PYENV_ROOT: '.pyenv', RBENV_ROOT: '.rbenv', RUSTUP_HOME: '.rustup' }
const SECRET_NAME = /token|secret|passw|credential|api_?key|private_?key|auth_sock|^(?:ANTHROPIC|OPENAI|CLAUDE|CODEX|GROK|XAI|LEGAN|AWS|DBUS)_/i
const SECRET_WORDS = new Set(['KEY', 'KEYS', 'PAT', 'AUTH', 'PASS', 'PASSPHRASE', 'PASSCODE', 'PWD', 'DSN', 'CREDS', 'JWT', 'BEARER', 'PEM', 'PFX', 'PGPASS', 'DBPASS'])
const COOKIE = /(?:^|_)COOKIES?\d*(?:_(?:VALUE|HEADER|JAR))?$/
const ADDRESSED = [
  'DATABASE', 'DB', 'PG', 'POSTGRES', 'POSTGRESQL', 'MYSQL', 'MARIADB', 'MSSQL', 'SQLSERVER', 'CLICKHOUSE', 'COCKROACHDB', 'NEO4J', 'MONGO', 'MONGODB', 'REDIS', 'VALKEY',
  'JDBC', 'R2DBC', 'ODBC', 'DATASOURCE', 'DATA_SOURCE', 'BROKER', 'AMQP', 'CLOUDAMQP', 'RABBITMQ', 'SMTP', 'MAILER', 'WEBHOOK',
]
const SECRET_ADDRESS = new RegExp(String.raw`(?:^|_)(?:${ADDRESSED.join('|')})\d*(?:_[A-Z0-9]+)*_UR[LI]S?\d*(?:_|$)|CONN(?:ECTION)?_?STR(?:ING)?S?\d*(?:_|$)|(?:^|_)(?:WEBHOOKS?\d*|RESULT_BACKEND)$`)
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
  if (SECRET_NAME.test(name) || COOKIE.test(parts) || (!FOLDERS.has(name) && parts.split('_').some(part => SECRET_WORDS.has(part.replace(/\d+$/, ''))))) return 'its name looks like a password, a key or a token'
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
export const CODEX_ALWAYS = ['/usr', '/etc', '/bin', '/sbin', '/lib', '/lib64', '/nix/store', '/run/current-system/sw']
export const SYSTEM = [...CODEX_SYSTEM, '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/etc']
export const SHARED_ON_MAC = ['/private/tmp', '/private/var/tmp']
export const HIDDEN_ON_MAC = ['/Users', '/Volumes', ...SHARED_ON_MAC, '/private/var/folders', '/private/var/root']

export const real = path => { try { return process.platform === 'darwin' ? realpathSync.native(path) : realpathSync(path) } catch { return null } }
const linkOf = path => { try { return readlinkSync(path) } catch { return null } }
export function landing(path, links = 40) {
  const at = real(path)
  if (at || dirname(path) === path) return at ?? path
  const above = landing(dirname(path), links)
  const to = links > 0 && linkOf(path)
  return to ? landing(resolve(above, to), links - 1) : join(above, basename(path))
}
const inOneCase = path => process.platform === 'darwin' ? path.toLowerCase() : path
export const holds = (outer, inner) => outer === '/' || inOneCase(`${inner}/`).startsWith(inOneCase(`${outer}/`))

export const everyBuildReads = path => process.platform === 'darwin' ? !HIDDEN_ON_MAC.some(folder => holds(folder, path)) : SYSTEM.map(real).some(folder => folder && holds(folder, path))

const ownHome = () => resolve(process.env.LEGAN_HOME || join(homedir(), '.legan'))
const both = paths => [...new Set(paths.flatMap(path => [path, landing(path)]))]
export const sharedTemp = () => process.platform === 'darwin' ? SHARED_ON_MAC : []
export function tempForRuns() {
  const usual = tmpdir()
  if (!sharedTemp().some(folder => holds(folder, real(usual) ?? resolve(usual)))) return usual
  const own = join(ownHome(), 'tmp')
  mkdirSync(own, { recursive: true, mode: 0o700 })
  return own
}
export const leganHomes = () => both([ownHome(), join(homedir(), '.legan')])
export const grokHomes = () => both([join(homedir(), '.grok'), ...(process.env.GROK_HOME ? [resolve(process.env.GROK_HOME)] : [])])
export const grokSignIn = (env = process.env) => resolve(env.GROK_AUTH_PATH || join(env.GROK_HOME || join(homedir(), '.grok'), 'auth.json'))
const besideGrok = path => [path, `${path}.lock`, `${path}.commit.lock`]
const signIns = () => both([
  ...SECRET_PATHS.map(name => join(homedir(), name)), ...[process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME, process.env.GROK_HOME].filter(Boolean).map(path => resolve(path)),
  ...(process.env.GROK_AUTH_PATH ? [grokSignIn(), landing(grokSignIn())].flatMap(besideGrok) : []),
])
export const closedPlaces = () => [...signIns(), ...leganHomes()]

export function mayOpen(path) {
  const folder = real(path)
  if (!folder || holds(folder, real(homedir()) ?? homedir())) return null
  return closedPlaces().some(place => holds(place, folder) || holds(folder, place)) ? null : folder
}

export function toolFolders(added = []) {
  const places = [...TOOLS.map(name => join(homedir(), name)), ...added]
  return [...new Set(places.filter(mayOpen))]
}

const placesOf = (command, own = ['.local/bin']) => isAbsolute(command) ? [command] : [...(process.env.PATH ?? '').split(delimiter).filter(Boolean), ...own.map(folder => join(homedir(), folder))].map(folder => join(folder, command))
export const programFile = command => placesOf(command).map(real).find(Boolean)
const GROK_PLACES = ['.local/bin', '.grok/bin']
const canStart = path => { try { accessSync(path, constants.X_OK); return statSync(path).isFile() } catch { return false } }
export const grokFile = command => placesOf(command.includes('/') ? resolve(command) : command, GROK_PLACES).map(real).find(path => path && canStart(path)) ?? null

export function installOf(command) {
  const file = programFile(command)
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
const BACKUP_BACKWARDS = /^(?:~|#|ypoc |\)\d+\( |(?:kab|pukcab|dlo|giro|lanigiro|evas|devas|ypoc|pws|ows|pmt|cne|\d{1,14})[._-])+/
const withoutBackup = name => name.slice(0, name.length - (BACKUP_BACKWARDS.exec(name.split('').toReversed().join(''))?.[0].length ?? 0))
const plainName = name => withoutBackup(name.replace(/^#/, ''))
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

const settingsIn = file => {
  const spellings = spelled(file).map(plainName)
  return spellings.some(one => SETTINGS_FILE.some(kind => kind.test(one))) && !spellings.some(one => EXAMPLE.test(one))
}

const LONGEST_NAME = 255
export function secretInRepository(path) {
  const at = path.lastIndexOf('/') + 1
  if (path.length - at > LONGEST_NAME) return true
  const lower = path.toLowerCase()
  const lowerAt = lower.lastIndexOf('/') + 1
  const name = plainName(lower.slice(lowerAt))
  if (SECRET_INSIDE.some(secret => `/${lower.slice(0, lowerAt)}${name}/`.includes(secret))) return true
  if (KEY_FILE.test(name) && !name.endsWith('.pub')) return true
  return [...new Set([at, lowerAt])].some(start => settingsIn(path.slice(start)))
}

const KEEPS = [['LEGAN_HOME', null, 'Legan'], ['CLAUDE_CONFIG_DIR', 'claude', 'Claude Code'], ['CODEX_HOME', 'codex', 'Codex'], ['GROK_HOME', 'grok', 'Grok Build']]
export const folderSaid = (name, agent, label, holding) => `${name} on this computer is set to ${holding}. Legan can't close it to the work it starts, so it starts ${agent ? `none with ${label}` : 'no work'} here. ${name === 'LEGAN_HOME' ? 'Set it to a new folder, then run a fresh command from Add computer in Legan (Router) in the same terminal. After that, remove the old computer in Legan (Router).' : 'Set it to a folder of its own, then restart Legan on this computer.'}`
export function folderProblem(asked = null) {
  if (process.platform === 'win32') return null
  const home = real(homedir()) ?? homedir()
  for (const [name, agent, label] of KEEPS) {
    const set = process.env[name] && resolve(process.env[name])
    const at = set && (real(set) ?? set)
    if (!at) continue
    if (SYSTEM.some(path => holds(at, real(path) ?? path))) return { problem: 'system_folder', error: folderSaid(name, null, label, 'a system folder, or to a folder that holds one') }
    if (holds(at, home) && (!agent || agent === asked)) return { problem: agent ? 'own_folder' : 'legan_folder', error: folderSaid(name, agent, label, at === home ? 'your home folder' : 'a folder that holds your home folder') }
  }
  return null
}

export function settingOf(path) {
  const setTo = name => process.env[name] && holds(landing(resolve(process.env[name])), landing(path))
  return KEEPS.map(([name]) => name).find(setTo) ?? null
}

export function linkAt(path) {
  const place = [...SECRET_PATHS, '.legan'].find(name => both([join(homedir(), name)]).includes(path))
  return place ? { place: `~/${place}`, isFolder: !SECRET_FILES.has(place) && Boolean(linkOf(join(homedir(), place))) } : null
}

const OWN_FILES = ['runner.json', 'grok', 'hub', 'hub-use.json', 'hub-sessions', 'sources', 'unsent', 'runner-state.json', 'runner-runs', 'runner-left', 'accounts.json', 'repos.json', OWN_KEY, SHARED_KEY]
const LEFT_BEHIND = /\.\d+\.tmp$/
const leftIn = folder => { try { return readdirSync(folder).filter(name => LEFT_BEHIND.test(name) && OWN_FILES.includes(name.replace(LEFT_BEHIND, ''))) } catch { return [] } }

const filesOf = folder => [...new Set([...OWN_FILES, ...leftIn(folder)])].map(name => join(folder, name))

export const holdingWork = agent => KEEPS.slice(1).toSorted(([, one], [, other]) => (other === agent) - (one === agent)).find(([name]) => process.env[name] && workOf().some(work => holds(real(process.env[name]) ?? process.env[name], work))) ?? KEEPS.find(([, owner]) => owner === agent)
const workOf = () => leganHomes().flatMap(folder => [join(folder, 'work'), join(folder, 'tasks')])
const SIGN_IN_FILES = ['.credentials.json', '.claude.json', 'settings.json', 'auth.json', 'auth.json.lock', 'auth.json.commit.lock', 'mcp_credentials.json', 'config.toml']
const entries = folder => { try { return readdirSync(folder) } catch { return [] } }
function allBut(open, folder, shut, named = []) {
  const listed = shut && holds(shut, folder) ? open.filter(kept => kept !== folder && holds(folder, kept)).map(kept => kept.slice(folder.length + 1).split('/')[0]) : entries(folder)
  return [...new Set([...named, ...listed])].map(name => join(folder, name)).flatMap(path => {
    if (open.some(kept => holds(kept, path))) return []
    return open.some(kept => holds(path, kept)) ? allBut(open, path, shut) : [path]
  })
}
const closing = (place, open, shut) => open.some(kept => holds(place, kept)) ? allBut(open, place, shut, SIGN_IN_FILES) : [place]

export function secretFiles() {
  const usual = SECRET_PATHS.map(name => join(homedir(), name))
  const moved = signIns().filter(path => !usual.some(place => `${path}/`.startsWith(`${place}/`)))
  return [...SECRET_PATHS.map(path => `~/${path}`), ...moved.flatMap(path => closing(path, workOf(), homedir())), ...leganHomes().flatMap(filesOf)]
}

export const workClosedIn = () => secretFiles().find(place => holds(landing(place.replace(/^~(?=\/)/, homedir())), landing(join(ownHome(), 'work')))) ?? null

const within = (places, opened, inReach = () => true) => {
  const found = [...new Set(places.map(place => real(place) ?? place).filter(place => everyBuildReads(place) || opened.some(open => holds(open, place))).filter(inReach))]
  return found.filter(place => !found.some(other => other !== place && holds(other, place)))
}
export const closedWithin = (opened = []) => within(closedPlaces(), opened)
const alwaysAround = path => CODEX_ALWAYS.find(place => holds(real(place) ?? place, path))

const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46])
function isProgram(path) {
  let at
  try {
    if (!statSync(path).isFile()) return false
    at = openSync(path, 'r')
    const head = Buffer.alloc(ELF.length)
    return readSync(at, head, 0, head.length, 0) === head.length && head.equals(ELF)
  } catch {
    return false
  } finally {
    if (at !== undefined) closeSync(at)
  }
}

export function lentPlace(command) {
  const asBefore = { reads: [], closesHome: true, usual: true }
  const file = process.platform === 'linux' && command ? programFile(command) : null
  if (!file) return asBefore
  const home = real(homedir()) ?? homedir()
  const inHome = holds(home, file)
  if (alwaysAround(file)) return { ...asBefore, usual: !inHome }
  const codexHome = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'))
  const packages = real(join(codexHome, 'packages'))
  const release = packages && dirname(file) !== packages && holds(packages, file) ? dirname(file) : null
  const npm = /^(.*\/node_modules\/@openai)\//.exec(file)?.[1]
  const program = release ?? npm ?? file
  const around = release ? both([codexHome]) : []
  const mixed = holds(program, home) || closedPlaces().some(place => holds(program, place) || (holds(place, program) && !around.includes(place)))
  if (mixed || (inHome && alwaysAround(home)) || (program === file && !isProgram(file))) return { ...asBefore, usual: false }
  return { reads: [program], closesHome: !inHome, usual: !!(release ?? npm) }
}
export const leganInCodexPlace = () => process.platform === 'linux' ? leganHomes().map(alwaysAround).find(Boolean) ?? null : null

function besideLegan(folder, top = folder) {
  return entries(folder).flatMap(name => {
    const path = join(folder, name)
    const at = real(path)
    if (!at || leganHomes().some(home => holds(home, at))) return []
    const around = leganHomes().some(home => holds(at, home))
    if (at !== path) return holds(top, at) && !around ? [path] : []
    return around ? besideLegan(path, top) : [path]
  })
}
export const openedToCodex = () => CODEX_SYSTEM.filter(path => existsSync(path)).flatMap(place => {
  const at = real(place)
  return process.platform === 'linux' && !alwaysAround(at) && leganHomes().some(home => holds(at, home)) ? besideLegan(at) : [place]
})

export function closedToCodex(kept, { opens = null } = {}) {
  const opened = kept.map(real).filter(Boolean)
  const inReachOf = folders => place => process.platform !== 'linux' || Boolean(alwaysAround(place)) || folders.some(open => holds(open, place))
  const own = within(leganHomes(), opened, inReachOf(opens ?? opened))
  return [...new Set([...within(signIns(), opened, opens ? inReachOf(opens) : undefined).flatMap(place => closing(place, [...opened, ...leganHomes()])), ...own, ...sharedTemp()])]
}
