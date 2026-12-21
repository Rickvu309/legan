type KeyPress = {
  key: string
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  isComposing?: boolean
  nativeEvent?: { isComposing: boolean }
  preventDefault: () => void
}

export const oneLine = (value: string) => value.replace(/\r?\n/g, ' ')

const composing = (e: KeyPress) => (e.nativeEvent ?? e).isComposing

export function enterAddsNoLine(e: KeyPress) {
  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !composing(e)) e.preventDefault()
}

export const bareEnter = (e: KeyPress) => e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !composing(e)
