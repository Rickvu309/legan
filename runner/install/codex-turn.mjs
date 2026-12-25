const textOf = output => typeof output === 'string' ? output : (output ?? []).map(({ text = '' }) => text).join('')

export function codexTurn(input = [], shell) {
  const parts = input.filter(({ type }) => type === 'function_call_output').map(({ output }) => {
    const [, head, said] = /^((?:[^\n]*\n)*?)Output:(?:\n([^]*))?$/.exec(textOf(output)) ?? [null, '', textOf(output)]
    return { head: head || '', said: said ?? '', open: /^Process running with session ID (\d+)$/m.exec(head)?.[1] }
  })
  const open = parts.at(-1)?.open
  const call = (name, words) => ({ type: 'function_call', id: `f${parts.length + 1}`, call_id: `c${parts.length + 1}`, name, arguments: JSON.stringify(words) })
  return {
    said: parts.map(({ said }) => said).join(''),
    heads: parts.map(({ head }) => head).join(''),
    next: !parts.length ? call('exec_command', { cmd: shell }) : open ? call('write_stdin', { session_id: Number(open), chars: '' }) : null,
  }
}

export const plainWords = (text, names = []) => names.filter(Boolean).reduce((plain, name) => plain.replaceAll(name, '<name>'), text.replace(/[~/][^\s"'`:;,()<>]+/g, '<path>')).trim()
