import { createRequire } from 'node:module'

const { parseSync, rawTransferSupported } = createRequire(new URL('../app/package.json', import.meta.url))('oxc-parser')
let lazy = rawTransferSupported()

function parse(file, src) {
  if (lazy) {
    try {
      return parseSync(file, src, { experimentalLazy: true })
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      lazy = false
    }
  }
  return parseSync(file, src)
}

function readSyntax(file, src, read) {
  const result = parse(file, src)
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
