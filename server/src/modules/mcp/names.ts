import { cut } from '../../platform/index.ts'

const BREAKS = /(?:[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}\s|]|<<|>>)+/gu

export const oneLine = (text: string, most = 200): string => cut(text.replace(BREAKS, ' ').trim(), most)

export const named = (name: string): string => JSON.stringify(oneLine(name, 80))
