import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const FACTORY = 'app/src/design-system/tokens/factory-parts.css'
export const PHONE_FIELDS = ':root[data-look="factory"] :is(input, textarea:not(.type-title))'

export const summary = 'a selector with [data-look] sets custom properties and nothing else, so a look is values the parts read'
export const fix = `let the part read a value with today's look as the default, such as height: var(--segment-height, 28px), and set that value in ${FACTORY}. A class only one app draws is styled in that app's own file without [data-look].`

const squash = text => text.replace(/\s+/g, ' ').trim()

export function declarations(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, found => found.replace(/[^\n]/g, ' '))
  const found = []
  const open = []
  let start = 0
  let quote = ''
  let depth = 0
  const take = end => {
    const words = squash(text.slice(start, end))
    if (words && open.length) found.push({ selectors: [...open], text: words, line: text.slice(0, start + text.slice(start).search(/\S/)).split('\n').length })
  }
  for (let at = 0; at < text.length; at++) {
    const char = text[at]
    if (char === '\\') { at++; continue }
    if (quote) { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") quote = char
    else if (char === '(') depth++
    else if (char === ')') depth--
    else if (depth) continue
    else if (char === '{') { open.push(squash(text.slice(start, at))); start = at + 1 }
    else if (char === '}') { take(at); open.pop(); start = at + 1 }
    else if (char === ';') { take(at); start = at + 1 }
  }
  return found
}

export function findLookRules({ path, text }) {
  if (!text.includes('data-look')) return []
  return declarations(text).flatMap(({ selectors, text: said, line }) => {
    const selector = selectors.findLast(one => !one.startsWith('@') && /\[data-look[\]~|^$*= ]/.test(one))
    if (!selector || /^(--|color-scheme:)/.test(said)) return []
    if (path === FACTORY && selector === PHONE_FIELDS && said === 'font-size: 16px') return []
    return [`${path}:${line}  ${selector} sets ${said.split(':')[0]}.`]
  })
}

export function check({ root }) {
  const paths = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', 'app/*.css'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
  return paths.flatMap(path => {
    try {
      return findLookRules({ path, text: readFileSync(join(root, path), 'utf8') })
    } catch {
      return []
    }
  })
}
