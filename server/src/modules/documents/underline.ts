import { setextUnderline } from 'micromark-core-commonmark'

const underline: typeof setextUnderline = {
  ...setextUnderline,
  resolveTo(events, context) {
    const start = events.findLastIndex(([step, token]) => step === 'enter' && token.type === 'content')
    const last = events.splice(Math.max(start, 0))
    for (const event of setextUnderline.resolveTo?.(last, context) ?? last) events.push(event)
    return events
  },
}

export const underlinedHeadings = { flow: { ['-'.charCodeAt(0)]: underline, ['='.charCodeAt(0)]: underline } }
