import type { KeyboardEvent } from 'react'

export const composing = (event: KeyboardEvent): boolean => event.nativeEvent.isComposing || event.keyCode === 229
