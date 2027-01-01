export function readJsonLines(input, take) {
  let rest = ''
  input.setEncoding('utf8')
  input.on('data', text => {
    let start = 0
    for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n', start)) {
      const line = rest + text.slice(start, end)
      rest = ''
      start = end + 1
      take(line.endsWith('\r') ? line.slice(0, -1) : line)
    }
    rest += text.slice(start)
  })
  input.once('end', () => { if (rest) take(rest) })
}
