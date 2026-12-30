import { contrastRatio, MIN_TEXT_CONTRAST, textSurfaces } from '../src/design-system/tokens/contrast.ts'

const names = /var\(\s*(--[a-z0-9-]+)\s*(?=[,)])/gi
const declarations = /(--[a-z0-9-]+)\s*:\s*([^;}]+)/gi
const withoutComments = s => s.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))

export function inspectTokens(file, source) {
  const css = file.endsWith('.css')
  const text = css ? withoutComments(source) : source
  const defined = []
  if (css) {
    for (const m of text.matchAll(declarations)) defined.push(m[1])
  } else if (/\.[jt]sx?$/.test(file)) {
    for (const m of text.matchAll(/['"](--[a-z0-9-]+)['"]\s*:|\.setProperty\(\s*['"](--[a-z0-9-]+)['"]\s*,/gi)) defined.push(m[1] || m[2])
  }
  const used = []
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(names)) used.push({ name: m[1], file, line: i + 1 })
  })
  return { defined, used }
}

export function readThemes(css) {
  const roles = { light: new Map(), dark: new Map() }
  const shared = new Map()
  const problems = []
  for (const [, block] of withoutComments(css).matchAll(/\{([^{}]*)\}/g)) {
    const scheme = block.match(/\bcolor-scheme:\s*(light|dark)\b/)?.[1]
    const target = roles[scheme] || shared
    for (const [, token, value] of block.matchAll(declarations)) {
      if (target.has(token)) problems.push(`Duplicate ${token} in ${scheme || 'shared tokens'}`)
      target.set(token, value.trim())
    }
  }
  return { roles, shared, problems }
}

export function checkThemes(css) {
  const { roles, shared, problems } = readThemes(css)
  const keys = new Set([...roles.light.keys(), ...roles.dark.keys()])
  for (const [theme, values] of Object.entries(roles)) {
    if (!values.size) problems.push('No role declarations for ' + theme)
    for (const name of keys) if (!values.has(name)) problems.push(`Missing ${name} in ${theme} theme`)
    const tokens = new Map([...shared, ...values])
    const seen = new Set()
    function resolve(name, path) {
      if (path.includes(name)) {
        problems.push(`Circular reference in ${theme}: ${[...path, name].join(' → ')}`)
        return
      }
      if (seen.has(name)) return
      seen.add(name)
      for (const match of tokens.get(name)?.matchAll(names) || []) {
        if (!tokens.has(match[1])) problems.push(`${name} refers to unknown ${match[1]} in ${theme}`)
        else resolve(match[1], [...path, name])
      }
    }
    for (const name of tokens.keys()) resolve(name, [])
  }
  return { problems, roleCount: keys.size }
}

function composite(front, back, color) {
  const tint = front?.match(/^color-mix\(in srgb, var\((--[\w-]+)\), var\((--[\w-]+)\) (\d+)%\)$/)
  if (tint) return blend(color(tint[2]), color(tint[1]), Number(tint[3]) / 100)
  const mix = front?.match(/^color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, transparent\)$/)
  return mix ? blend(color(mix[1]), back, Number(mix[2]) / 100) : front
}

function blend(ink, back, share) {
  if (share > 1 || !/^#[\da-f]{6}$/i.test(ink) || !/^#[\da-f]{6}$/i.test(back)) return
  return '#' + ink.slice(1).match(/../g).map((byte, i) => {
    const ground = parseInt(back.slice(1 + i * 2, 3 + i * 2), 16)
    return Math.round(parseInt(byte, 16) * share + ground * (1 - share)).toString(16).padStart(2, '0')
  }).join('')
}

export function checkContrast(css, pairs = textSurfaces, minimum = MIN_TEXT_CONTRAST) {
  const { roles, shared } = readThemes(css)
  const problems = []
  let count = 0
  for (const [theme, values] of Object.entries(roles)) {
    const tokens = new Map([...shared, ...values])
    function color(name, seen = new Set()) {
      if (seen.has(name)) return
      seen.add(name)
      const value = tokens.get(name)
      const alias = value?.match(/^var\(\s*(--[\w-]+)\s*\)$/)
      return alias ? color(alias[1], seen) : value
    }
    for (const [foreground, surfaces] of Object.entries(pairs)) {
      for (const background of surfaces) {
        const back = composite(color(background), undefined, color)
        const ratio = contrastRatio(composite(color(foreground), back, color), back)
        const pair = `${theme} ${foreground} on ${background}`
        if (ratio == null) problems.push(`${pair} needs two opaque, six-digit color values`)
        else if (ratio < minimum) problems.push(`${pair} has ${ratio.toFixed(3)}:1 contrast, below ${minimum}:1`)
        count++
      }
    }
  }
  return { count, problems }
}

export function laidOver(css, lookCss) {
  const base = readThemes(css), look = readThemes(lookCss)
  const block = (scheme, ...maps) => `{${scheme ? `color-scheme: ${scheme};` : ''}${[...new Map(maps.flatMap(map => [...map]))].map(([name, value]) => `${name}: ${value};`).join('')}}`
  return [block('', base.shared, look.shared), ...['light', 'dark'].map(theme => block(theme, base.roles[theme], look.shared, look.roles[theme]))].join('')
}

export function unusedTokens(tokenCss, sources, dynamic = []) {
  const text = sources.join('\n')
  return tokenCss.flatMap(css => [...new Set(inspectTokens('tokens.css', css).defined)])
    .filter(name => !dynamic.some(prefix => name.startsWith(prefix)))
    .filter(name => !new RegExp(`(?<![\\w-])${name}(?![\\w-])(?!\\s*:)`).test(text))
    .map(name => `${name} is defined and never used; delete it, or use it outside the docs and stories`)
}

const kebab = key => key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())

export function checkMotionMirror(css, { DURATION, EASE }) {
  const { shared } = readThemes(css)
  const problems = []
  const expect = (token, value) => {
    if (!shared.has(token)) problems.push(`motion.js names ${token}, which tokens.css does not define`)
    else if (shared.get(token) !== value) problems.push(`motion.js has ${token} = ${value}, tokens.css has ${shared.get(token)}`)
  }
  for (const [key, ms] of Object.entries(DURATION)) expect('--duration-' + kebab(key), ms + 'ms')
  for (const [key, curve] of Object.entries(EASE)) expect('--ease-' + kebab(key), curve)
  return problems
}
