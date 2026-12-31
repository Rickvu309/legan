const BLOCKS = /<<<TEXT_FROM_OUTSIDE id="([a-f0-9]{16})">>>\n([\s\S]*?)\n\s*<<<END_TEXT_FROM_OUTSIDE id="\1">>>/g
export const blocksOf = (prompt: string): (string | undefined)[] => [...prompt.matchAll(BLOCKS)].map(found => found[2]?.trim())
export const withoutBlocks = (prompt: string): string => prompt.replace(BLOCKS, '')
