export type Reason = { key: string; text: string }
type Now = { run: string; live: boolean; line: string; end: string; reasons: readonly Reason[]; answered: boolean }

export const END_HEARD_MS = 3000

export const reasonsIn = (activities: readonly { id: string; about?: 'result' | undefined; body?: string | undefined }[]): Reason[] =>
  activities.flatMap(({ id, about, body }) => (about && body ? [{ key: `${id}\n${body}`, text: body.split('\n').map(line => line.replace(/^- /, '')).join(' ') }] : []))

export function threadVoice({ live, line, reasons, answered }: Pick<Now, 'live' | 'line' | 'reasons' | 'answered'>, say: (text: string) => void, told: Set<string> = new Set()) {
  const there = new Set(reasons.map(reason => reason.key))
  let watching = live
  let current = answered
  let wanted = line
  let said: string | null = line
  let waiting: readonly Reason[] = []
  let heard: readonly Reason[] = []
  let stands = there as ReadonlySet<string>
  let keeps = false
  let hold: ReturnType<typeof setTimeout> | undefined

  const isTrue = ({ key }: Reason) => stands.has(key)

  const catchUp = () => {
    const changed = wanted !== said
    waiting = waiting.filter(isTrue)
    const words = [changed ? wanted : '', ...waiting.map(({ text }) => text)].filter(Boolean)
    if (words.length || (changed && !keeps) || !heard.every(isTrue)) {
      say(words.join(' '))
      keeps = waiting.length > 0
      heard = waiting
    }
    said = wanted
    waiting = []
  }

  return {
    next(now: Now) {
      const ended = watching && !now.live && !told.has(now.run)
      const starts = now.live && !watching
      watching = now.live
      wanted = now.line
      stands = new Set(now.reasons.map(({ key }) => key))
      for (const { key, text } of now.reasons) {
        if (there.has(key)) continue
        there.add(key)
        if (!current || told.has(key)) continue
        told.add(key)
        waiting = [...waiting, { key, text }]
      }
      current ||= now.answered
      if (now.live) {
        told.delete(now.run)
        clearTimeout(hold)
        hold = undefined
      }
      if (starts) {
        said = null
        keeps = false
      }
      if (ended) {
        told.add(now.run)
        say([now.end, wanted, ...waiting.map(({ text }) => text)].filter(Boolean).join(' '))
        said = wanted
        keeps = waiting.length > 0
        heard = waiting
        waiting = []
        hold = setTimeout(() => {
          hold = undefined
          catchUp()
        }, END_HEARD_MS)
      } else if (hold === undefined) catchUp()
    },
    stop() {
      clearTimeout(hold)
      hold = undefined
    },
  }
}
