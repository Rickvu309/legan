export type CodeEdit = { text: string; start: number; end: number }

export function replaceText(text: string, start: number, end: number, added: string): CodeEdit {
  const before = text.slice(0, start)
  const at = before.length + added.length
  return { text: before + added + text.slice(end), start: at, end: at }
}

export function indentLines(text: string, start: number, end: number, outdent: boolean): CodeEdit {
  let next = 0, from = start, to = end
  const lines = text.split('\n').map(line => {
    const head = next, tail = head + line.length
    next = tail + 1
    if (tail < start || (start === end ? head > end : head >= end) || (!outdent && !line.trim())) return line
    const moved = outdent ? line.replace(/^(?:\t| {1,2})/, '') : '  ' + line
    const by = moved.length - line.length
    if (start > head) from += Math.max(by, head - start)
    if (end > head) to += Math.max(by, head - end)
    return moved
  })
  return { text: lines.join('\n'), start: from, end: to }
}
