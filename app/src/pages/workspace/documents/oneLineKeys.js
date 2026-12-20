export const oneLine = value => value.replace(/\r?\n/g, ' ')

const composing = e => (e.nativeEvent ?? e).isComposing

export function enterAddsNoLine(e) {
  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !composing(e)) e.preventDefault()
}

export const bareEnter = e => e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !composing(e)
