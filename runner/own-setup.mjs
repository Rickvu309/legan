import { readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const MANIFEST = join('.claude-plugin', 'plugin.json')
const DEEPEST = 3

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value)

function foldersIn(folder) {
  try {
    return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory() || entry.isSymbolicLink()).map(({ name }) => join(folder, name))
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return []
    throw error
  }
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null
    throw error
  }
}

function pluginsUnder(folder, levels) {
  return foldersIn(folder).flatMap(one => {
    const name = readJson(join(one, MANIFEST))?.name
    if (typeof name === 'string') return [name]
    return levels > 1 ? pluginsUnder(one, levels - 1) : []
  })
}

export function ownPlugins(env = process.env) {
  const root = env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  try {
    const settings = readJson(join(root, 'settings.json')) ?? {}
    const named = settings.enabledPlugins ?? {}
    if (!isObject(settings) || !isObject(named)) return null
    return [...new Set([
      ...Object.keys(named),
      ...pluginsUnder(join(root, 'skills'), 1).map(name => `${name}@skills-dir`),
      ...pluginsUnder(join(root, 'plugins', 'synced'), DEEPEST).map(name => `${name}@synced`),
    ])]
  } catch {
    return null
  }
}

const isBuiltIn = plugin => plugin?.path === 'builtin' && String(plugin.source).endsWith('@builtin')

export const hasOwnPlugins = plugins => Array.isArray(plugins) && !plugins.every(isBuiltIn)
