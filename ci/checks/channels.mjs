import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const REGISTRY = 'server/src/modules/channels/registry.ts'
const CHANNELS_DIR = 'server/src/modules/channels/'

export const summary = 'server code outside a channel\'s own folder never compares a channel or source kind to a channel id, nor retypes the list of channels'
export const fix = `ask the channel's adapter or descriptor through ${REGISTRY} (channels.of(id).adapter or .descriptor), and keep code that is about one channel in ${CHANNELS_DIR}<id>/. A new channel is one entry in ${REGISTRY}.`

export function channelIds(source) {
  const body = source.match(/export const CHANNELS = \{([\s\S]*?)\}/)?.[1] ?? ''
  return [...body.matchAll(/^\s*'?([a-z][a-z0-9-]*)'?\s*[:,]/gm)].map(m => m[1])
}

const quote = `['"\`]`
const escape = id => id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')

function rules(ids) {
  const id = `(${ids.map(escape).join('|')})`
  const subject = '\\b(?:channel|kind)\\b'
  return [
    { what: 'compares a channel or source kind to', re: new RegExp(`${subject}\\s*[!=]==?\\s*${quote}${id}${quote}`) },
    { what: 'compares a channel or source kind to', re: new RegExp(`${quote}${id}${quote}\\s*[!=]==?\\s*[\\w.?\\[\\]'"]*${subject}`) },
    { what: 'filters SQL rows by', re: new RegExp(`\\bchannel\\s*(?:=|<>|!=)\\s*'${id}'`) },
    { what: 'retypes the channel list with', re: new RegExp(`${quote}${id}${quote}\\s*\\|\\s*${quote}[a-z]`) },
    { what: 'retypes the channel list with', re: new RegExp(`${quote}[a-z][a-z0-9-]*${quote}\\s*\\|\\s*${quote}${id}${quote}`) },
  ]
}

const ownFolder = (path, id) => path.startsWith(`${CHANNELS_DIR}${id}/`)

export const inScope = path => /^server\/src\/.+\.(?:ts|mts|cts|js|mjs|cjs)$/.test(path) && !/\.test\.[cm]?[jt]s$/.test(path) && !path.includes('/testing/') && path !== REGISTRY

export function findChannelNames({ ids, files }) {
  const list = rules(ids)
  const found = []
  for (const { path, text } of files) {
    if (!inScope(path)) continue
    text.split('\n').forEach((line, index) => {
      for (const rule of list) {
        const match = rule.re.exec(line)
        if (!match) continue
        const named = match.slice(1).find(Boolean)
        if (ownFolder(path, named)) continue
        found.push(`${path}:${index + 1}  ${rule.what} the channel id '${named}'. Use ${REGISTRY}.`)
        break
      }
    })
  }
  return found
}

export function check({ root }) {
  let ids
  try {
    ids = channelIds(readFileSync(join(root, REGISTRY), 'utf8'))
  } catch {
    return [`${REGISTRY} is missing, so the channel ids cannot be read.`]
  }
  if (ids.length < 2) return [`${REGISTRY} lists ${ids.length} channel ids where at least email and telegram are expected. Keep CHANNELS an object literal with one key per channel.`]
  const paths = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', 'server/src'], { cwd: root, encoding: 'utf8' }).split('\0').filter(inScope)
  const files = paths.flatMap(path => {
    try {
      return [{ path, text: readFileSync(join(root, path), 'utf8') }]
    } catch {
      return []
    }
  })
  return findChannelNames({ ids, files })
}
