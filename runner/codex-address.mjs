import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { profilesOf } from './source.mjs'

export const RULES_QUESTION = ['configRequirements/read']
export const ADDRESS_QUESTIONS = [['config/read', { includeLayers: true }], RULES_QUESTION]

const OPENAI = new Set(['api.openai.com', 'chatgpt.com'])
const LOCAL_PORTS = { ollama: 11434, lmstudio: 1234 }
const CLOUDS = new Set(['amazon-bedrock', 'amazon-bedrock-runtime', 'gcp'])
const PERSONAL = 'user'
const LAYERS = new Set([PERSONAL, 'mdm', 'system', 'enterpriseManaged', 'project', 'sessionFlags', 'legacyManagedConfigTomlFromFile', 'legacyManagedConfigTomlFromMdm'])

const own = (table, name) => (table && typeof table === 'object' && Object.hasOwn(table, name) ? table[name] ?? undefined : undefined)
const entries = table => Object.entries(table && typeof table === 'object' ? table : {})

function placeOf(address) {
  const url = typeof address === 'string' ? URL.parse(address) : null
  if (!url || !/^https?:$/.test(url.protocol)) return undefined
  return url.protocol === 'https:' && OPENAI.has(url.host) ? null : { host: url.host, custom: false }
}

function localPlace(id, env) {
  const [address, port] = ['CODEX_OSS_BASE_URL', 'CODEX_OSS_PORT'].map(name => env[name]?.trim())
  const usable = /^\+?\d+$/.test(port ?? '') && Number(port) <= 65535
  return placeOf(address || `http://localhost:${usable ? Number(port) : LOCAL_PORTS[id]}/v1`)
}

function decided(config, env) {
  const id = own(config, 'model_provider') ?? 'openai'
  if (id === 'openai') return own(config, 'openai_base_url') ? placeOf(config.openai_base_url) : null
  if (Object.hasOwn(LOCAL_PORTS, id)) return localPlace(id, env)
  const provider = own(own(config, 'model_providers'), id)
  const address = own(provider, 'base_url')
  if (address !== undefined) return placeOf(address)
  return provider && !CLOUDS.has(id) ? null : undefined
}

function merged(layers) {
  const providers = new Map()
  const config = {}
  for (const { config: layer } of layers.toReversed()) {
    for (const name of ['model_provider', 'openai_base_url']) if (own(layer, name) !== undefined) config[name] = layer[name]
    for (const [id, provider] of entries(own(layer, 'model_providers'))) providers.set(id, { base_url: own(provider, 'base_url') ?? providers.get(id)?.base_url })
  }
  return { ...config, model_providers: Object.fromEntries(providers) }
}

function withRules(config, rules) {
  const allowed = own(rules, 'allowedModelProviders')
  const required = Object.fromEntries(entries(own(rules, 'modelProviders')))
  if (!allowed) return { ...config, model_providers: { ...config.model_providers, ...required } }
  if (!Array.isArray(allowed)) return null
  const wanted = own(rules, 'modelProvider')
  const id = config.model_provider ?? wanted ?? allowed[0]
  const refused = !allowed.includes(id) || (wanted && wanted !== id)
  return refused ? null : { model_provider: id, model_providers: required }
}

const UNKNOWN_QUESTION = -32601
const isUnknown = ({ code, message }) => code === UNKNOWN_QUESTION || (typeof message === 'string' && message.startsWith(`Invalid request: unknown variant \`${RULES_QUESTION[0]}\``))

export function codexRules(reply) {
  if (reply?.error) return isUnknown(reply.error) ? false : undefined
  const { requirements } = reply?.result ?? {}
  if (requirements === null) return false
  if (typeof requirements !== 'object' || Array.isArray(requirements)) return undefined
  const { modelProvider = null, allowedModelProviders = null } = requirements
  if (modelProvider !== null && typeof modelProvider !== 'string') return undefined
  if (allowedModelProviders !== null && !(Array.isArray(allowedModelProviders) && allowedModelProviders.every(id => typeof id === 'string'))) return undefined
  return modelProvider !== null || allowedModelProviders !== null
}

export function codexAddress([read, rules] = [], env = process.env) {
  const { config, layers } = read ?? {}
  if (!config || !Array.isArray(layers) || !rules || !Object.hasOwn(rules, 'requirements') || own(config, 'experimental_thread_config_endpoint')) return undefined
  if (!layers.every(layer => LAYERS.has(layer?.name?.type))) return undefined
  const loaded = layers.filter(layer => !layer.disabledReason && layer.name.type !== 'project')
  const [documents, builds] = [loaded, loaded.filter(layer => layer.name.type !== PERSONAL)].map(some => {
    const found = withRules(merged(some), rules.requirements)
    return found ? decided(found, env) : undefined
  })
  if (!isDeepStrictEqual(documents, decided(config, env))) return undefined
  return documents || builds || (documents === null && builds === null ? null : undefined)
}

const COMPANY = process.platform === 'win32' ? join(process.env.ProgramData || 'C:\\ProgramData', 'OpenAI', 'Codex') : '/etc/codex'

export function settingsStamp({ company = COMPANY, own = process.env.CODEX_HOME || join(homedir(), '.codex') } = {}) {
  const files = [...['config.toml', 'managed_config.toml'].map(name => join(own, name)), ...['config.toml', 'managed_config.toml', 'requirements.toml'].map(name => join(company, name)), ...profilesOf('com.openai.codex')]
  return files.map(file => {
    try {
      const { mtimeMs, size } = statSync(file)
      return `${mtimeMs}/${size}`
    } catch {
      return ''
    }
  }).join(' ')
}
