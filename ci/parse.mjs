import { createRequire } from 'node:module'

const { parseSync, rawTransferSupported, experimentalGetLazyVisitor, Visitor } = createRequire(new URL('../app/package.json', import.meta.url))('oxc-parser')
let lazy = rawTransferSupported()

function parse(file, src, lang) {
  if (lazy) {
    try {
      return parseSync(file, src, { lang, experimentalLazy: true })
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      lazy = false
    }
  }
  return parseSync(file, src, { lang })
}

function readSyntax(file, src, read, lang) {
  const result = parse(file, src, lang)
  try {
    return read(result)
  } finally {
    result.dispose?.()
  }
}

export function commentSpans(file, src) {
  if (!src.includes('//') && !src.includes('/*') && !src.includes('<!--') && !src.includes('-->') && !src.includes('#!')) return []
  return readSyntax(file, src, ({ comments }) => comments
    .filter(c => !(c.start === 0 && src.startsWith('#!')))
    .map(({ start, end }) => ({ start, end })))
}

const literal = text => /^(['"`])([^'"`$]*)\1$/.exec(text.trim())?.[2]

export function specifiers(file, src) {
  return readSyntax(file, src, ({ module }) => [
    ...module.staticImports.map(i => i.moduleRequest),
    ...module.staticExports.flatMap(e => e.entries.map(x => x.moduleRequest).filter(Boolean)),
    ...module.dynamicImports.map(d => ({ start: d.moduleRequest.start, value: literal(src.slice(d.moduleRequest.start, d.moduleRequest.end)) })),
  ].filter(r => r.value).map(({ start, value }) => ({ start, value })))
}

export function regexLiterals(file, src, lang) {
  if (!src.includes('/')) return []
  return readSyntax(file, src, result => {
    const literals = []
    if (result.visit) {
      const LazyVisitor = experimentalGetLazyVisitor()
      result.visit(new LazyVisitor({
        RegExpLiteral({ start, raw }) {
          const end = raw.lastIndexOf('/')
          literals.push({ start, pattern: raw.slice(1, end), flags: raw.slice(end + 1).split('').sort().join('') })
        },
      }))
    } else {
      new Visitor({
        Literal({ start, regex }) {
          if (regex) literals.push({ start, pattern: regex.pattern, flags: regex.flags })
        },
      }).visit(result.program)
    }
    return literals
  }, lang)
}
