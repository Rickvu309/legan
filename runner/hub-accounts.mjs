import { randomUUID } from 'node:crypto'
import { BlockList, isIP } from 'node:net'
import { MODEL } from './agents.mjs'
import { formsOf } from './hub-store.mjs'
import { SHORTEST_KEY } from './source.mjs'
import { onTailnet } from './tailscale.mjs'

export const FORMS = {
  anthropic: { words: 'Anthropic’s form', program: 'Claude Code', address: 'https://api.anthropic.com' },
  responses: { words: 'OpenAI’s Responses form', program: 'Codex', address: 'https://api.openai.com' },
  chat: { words: 'OpenAI’s chat form', program: 'many other tools', address: 'https://api.openai.com' },
}

const near = new BlockList()
near.addSubnet('127.0.0.0', 8, 'ipv4')
near.addSubnet('10.0.0.0', 8, 'ipv4')
near.addSubnet('172.16.0.0', 12, 'ipv4')
near.addSubnet('192.168.0.0', 16, 'ipv4')
near.addAddress('::1', 'ipv6')
near.addSubnet('fc00::', 7, 'ipv6')
const onNearby = host => host === 'localhost' || onTailnet(host) || (isIP(host) !== 0 && near.check(host, isIP(host) === 6 ? 'ipv6' : 'ipv4'))

const PLACE = /(?:\/v1(?:\/(?:messages|responses|models|chat\/completions))?)?\/*$/
const same = (a, b) => a.toLowerCase() === b.toLowerCase()

function readName(text) {
  const name = text.trim()
  if (!name) throw new Error('Type a name.')
  if (name.length > 60) throw new Error('Use at most 60 characters for the name.')
  if (/\p{Cc}/u.test(name)) throw new Error('Type the name on one line, without tabs.')
  if (/\p{Cf}/u.test(name)) throw new Error('This name contains an invisible character, such as the one that joins some emoji or letters. Legan can’t keep it. Choose a name without it.')
  return name
}

export function readLabel(text, accounts) {
  const label = readName(text)
  if (accounts.some(account => same(account.label, label))) throw new Error(`This hub already has an account named “${label}”. Choose another name.`)
  return label
}

export function readForm(text) {
  const form = { 1: 'anthropic', 2: 'responses', 3: 'chat', anthropic: 'anthropic', responses: 'responses', chat: 'chat' }[text.trim().toLowerCase()]
  if (!form) throw new Error('Type 1, 2 or 3.')
  return form
}

export function readYes(text) {
  const yes = { y: true, yes: true, n: false, no: false, '': false }[text.trim().toLowerCase()]
  if (yes === undefined) throw new Error('Type yes or no.')
  return yes
}

export function readPerson(text, taken = []) {
  const name = readName(text)
  if (taken.some(one => same(one, name))) throw new Error(`This hub already has a computer or an open invitation named “${name}”. Choose another name, such as “${name} 2”.`)
  return name
}

export function readAddress(text, { hub = null } = {}) {
  const typed = text.trim()
  const url = URL.canParse(typed) ? new URL(typed) : null
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw new Error('Type a whole address, such as https://api.example.com or http://127.0.0.1:11434.')
  if (url.username || url.password || url.search || url.hash) throw new Error('Type the address without a sign-in, a “?” or a “#” in it.')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (/^::ffff:/i.test(host)) throw new Error('Type the address in its short form, such as 192.168.1.20.')
  if (hub?.own(host) && Number(url.port || (url.protocol === 'https:' ? 443 : 80)) === hub.port) throw new Error('That is the address of this hub. Type the address of the provider or the local model.')
  if (url.protocol === 'http:' && !onNearby(host)) throw new Error('An address that starts with http:// is not encrypted, so it must be localhost or the IP address of a computer on your own network or on Tailscale. For any other address, use https://.')
  return `${url.origin}${url.pathname.replace(PLACE, '')}`
}

export function readModels(text) {
  const models = [...new Set(text.split(',').map(name => name.trim()).filter(Boolean))]
  if (models.some(name => name.length > 200 || /[^\x21-\x7e]/.test(name))) throw new Error('Type the names of the models as the provider writes them, with a comma between two names.')
  return models.length ? models : null
}

export function readNamedModels(text) {
  const models = readModels(text)
  if (!models) throw new Error('Type the name of the model as the program that runs it writes it, such as qwen3:30b.')
  if (!models.every(name => MODEL.test(name))) throw new Error('That isn’t a model name that Legan can use.')
  return models
}

export function readKey(text) {
  const key = text.trim()
  if (!key) throw new Error('Paste the key.')
  if (key.length > 4096 || /[^\x21-\x7e]/.test(key)) throw new Error('That is not a key: it holds a space or a character that no key has. Copy it again.')
  if (key.length < SHORTEST_KEY) throw new Error(`That key is too short: Legan needs at least ${SHORTEST_KEY} characters to keep it out of what it shows. Copy it again.`)
  return key
}

export const newAccount = ({ kind, label, form, also = false, address, models, key = null }) => ({ id: randomUUID(), kind, label, form, ...(also && { also: ['chat'] }), address, key, models, on: true, addedAt: new Date().toISOString() })

export function named(accounts, name) {
  const found = accounts.find(account => same(account.label, name.trim())) ?? accounts.find(account => account.id === name.trim())
  if (!found) throw new Error(accounts.length ? `This hub has no account named “${name}”. It has: ${accounts.map(({ label }) => label).join(', ')}.` : 'This hub has no accounts yet.')
  return found
}

export const wordsOf = account => formsOf(account).map(form => FORMS[form]?.words ?? form).join(' and ')

export const switched = (accounts, { id }, on) => accounts.map(account => account.id === id ? { ...account, on } : account)
export const without = (accounts, { id }) => accounts.filter(account => account.id !== id)

export function hiddenBy(accounts, { id, form, models }) {
  const before = accounts.slice(0, accounts.findIndex(account => account.id === id))
  return before.find(account => account.on && formsOf(account).includes(form) && (!account.models || models?.every(model => account.models.includes(model)))) ?? null
}
