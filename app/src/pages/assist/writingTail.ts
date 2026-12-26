const KEEP = 4096
const STEP = 2048
const FENCE_LINE = /^[ \t]*```.*$/gm

function tableHead(before: string): string {
  let top = before.length
  while (top > 0) {
    const start = before.lastIndexOf('\n', top - 2) + 1
    if (!before.slice(start, top).includes('|')) break
    top = start
  }
  return before.slice(top).split('\n').slice(0, 2).join('\n')
}

export function writingTail(text: string): string {
  if (text.length <= KEEP + STEP) return text
  const from = Math.floor((text.length - KEEP) / STEP) * STEP
  const line = text.indexOf('\n', from) + 1
  const cut = line > 0 && line < from + STEP ? line : from
  const before = text.slice(0, cut)
  const tail = text.slice(cut)
  const fences = before.match(FENCE_LINE) ?? []
  if (fences.length % 2) return fences.at(-1) + '\n' + tail
  if (cut !== line || !tail.slice(0, tail.indexOf('\n')).includes('|')) return tail
  const head = tableHead(before)
  return head ? head + '\n' + tail : tail
}

const JSON_FILE = /\.(\w*json\w*|ipynb)$/i

export const showsWriting = (label: string): boolean => !JSON_FILE.test(label)
