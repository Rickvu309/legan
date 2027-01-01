import { stripVTControlCharacters } from 'node:util'
import { firstPart } from './cut.mjs'
import { redact } from './redact.mjs'

export function terminalText(raw) {
  const text = String(raw ?? '')
  let from = 0
  const parts = []
  for (let at = text.indexOf('\x1B]'); at >= 0; at = text.indexOf('\x1B]', from)) {
    parts.push(text.slice(from, at))
    from = at + 2
    while (from < text.length && !'\x1B\x07\x9C\r\n'.includes(text[from])) from++
    if (text.startsWith('\x1B\\', from)) from += 2
    else if (text[from] === '\x07' || text[from] === '\x9C') from++
  }
  return stripVTControlCharacters(parts.join('') + text.slice(from))
}

const MARKUP = /^ {0,3}(`{3,}|~{3,})|`+|<!--|--!?>|<(\/)?(script|style|iframe)(?=[\s/>])[^<>]*>/gim
const INVISIBLE = /(?!\n|\u200c|\u200d|\ufe0e|\ufe0f)[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu
const JOINED = /\u200c|\u200d|\ufe0e|\ufe0f/gu
const EMOJI_JOIN = /(?<=\p{Extended_Pictographic}[\ufe0e\ufe0f]?\p{Emoji_Modifier}?)\u200d(?=\p{Extended_Pictographic})/uy
const SCRIPT_JOIN = /(?<=[\p{L}\p{M}])(?<![a-zA-Z])[\u200c\u200d](?=[\p{L}\p{M}])/uy
const VARIANT = /(?<=\p{Emoji})[\ufe0e\ufe0f]/uy

function readable(text) {
  return text.replace(JOINED, (mark, at) => {
    for (const allowed of [EMOJI_JOIN, SCRIPT_JOIN, VARIANT]) {
      allowed.lastIndex = at
      if (allowed.test(text)) return mark
    }
    return ''
  })
}

export const visible = text => readable(text.replace(INVISIBLE, ''))

export function hideHtml(text) {
  const lastTick = new Map()
  for (const match of text.matchAll(/`+/g)) lastTick.set(match[0].length, match.index)
  const pieces = []
  let start = 0
  let hidden = null
  let code = ''
  let fence = ''
  for (const match of text.matchAll(MARKUP)) {
    const [token, marker, closing, tag] = match
    const at = match.index
    const end = at + token.length
    const name = tag?.toLowerCase()
    if (hidden) {
      if (hidden.name === 'comment' ? !token.startsWith('--') : !closing || hidden.name !== name || !/^<\/\w+\s*>$/.test(token)) continue
      let before = hidden.at
      while (before > start && text[before - 1] === ' ') before--
      pieces.push(text.slice(start, before))
      start = end
      while (text[start] === ' ') start++
      if (before !== hidden.at || start !== end) pieces.push(' ')
      hidden = null
    } else if (fence) {
      if (marker?.startsWith(fence) && /^[ \t]*(?:\n|$)/.test(text.slice(end))) fence = ''
    } else if (code) {
      if ((marker ?? token) === code) code = ''
    } else if (marker) fence = marker
    else if (token.startsWith('`') && lastTick.get(token.length) > at) code = token
    else if (token === '<!--') hidden = { name: 'comment', at }
    else if (name && !closing) hidden = { name, at }
  }
  pieces.push(text.slice(start))
  if (pieces.length === 1) return text
  const joined = pieces.join('')
  const boundaries = new Set()
  let at = 0
  for (const piece of pieces) boundaries.add(at += piece.length)
  return joined.replace(/<!--|<(?:script|style|iframe)\b/gi, (tag, start) => {
    for (let n = 1; n < tag.length; n++) if (boundaries.has(start + n)) return '&lt;' + tag.slice(1)
    return tag
  })
}

export function safeText(text, secrets) {
  const flat = text.replace(JOINED, '')
  const checked = redact(flat, secrets.map(secret => secret.replace(JOINED, '')))
  const safe = redact(text.replace(/(?<=[\w-])[\ufe0e\ufe0f](?=[\w-])/gu, ''), secrets)
  return checked === flat || safe.replace(JOINED, '') === checked ? safe : checked
}

export function clean(raw, secrets, limit, { html = true, reportChanges = true } = {}) {
  const original = String(raw ?? '')
  const plain = visible(terminalText(original.slice(0, 100_000)).replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n').replace(/\t/g, '  '))
  const all = safeText(html ? hideHtml(plain) : plain, secrets).trim()
  const text = firstPart(all, limit)
  return { text, cut: original.length > 100_000 || text !== (reportChanges ? original.trim() : all) }
}
