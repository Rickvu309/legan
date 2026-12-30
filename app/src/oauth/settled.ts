const SETTLES_MS = 500

type Listens = Pick<Window, 'addEventListener' | 'removeEventListener'>
type Page = Listens & { document: Pick<Document, 'visibilityState' | 'hasFocus'> & Listens; performance: Pick<Performance, 'now'> }

export type Settled = { takes: (pressedAt: number) => boolean; stop: () => void }

export function whenSettled(page: Page = window): Settled {
  let since = Infinity
  const start = () => {
    since = page.document.visibilityState === 'visible' && page.document.hasFocus() ? page.performance.now() : Infinity
  }
  const each = (act: 'addEventListener' | 'removeEventListener') => {
    for (const event of ['focus', 'blur']) page[act](event, start)
    page.document[act]('visibilitychange', start)
  }
  start()
  each('addEventListener')
  return {
    takes(pressedAt) {
      if (pressedAt - since >= SETTLES_MS) return true
      since = since === Infinity ? pressedAt : Math.max(since, pressedAt)
      return false
    },
    stop: () => each('removeEventListener'),
  }
}
