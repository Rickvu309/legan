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

export function readSyntax(file, src, read) {
  const result = parse(file, src)
  try {
    return read(result)
  } finally {
    result.dispose?.()
  }
}
