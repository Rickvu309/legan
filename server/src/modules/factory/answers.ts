import type { WorkAnswer } from '../../../../shared/index.ts'

const MOST_CHARS = 40_000
const QUESTION_CHARS = 2_000
const ANSWER_CHARS = 10_000
const ABOVE_CHARS = 4_000

const REPLIED_TO = /^> \*\*[^\n]+\*\*\n(?:>[^\n]*\n)*\n/

const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most).trimEnd()} […]` : text)

const lastPart = (text: string): string => (text.length > ABOVE_CHARS ? `[…] ${text.slice(4 - ABOVE_CHARS).replace(/^[\uDC00-\uDFFF]/, '')}` : text)

export function allAnswers(sent: readonly WorkAnswer[], before: readonly WorkAnswer[], unsent: WorkAnswer | null): WorkAnswer[] {
  const kept = [...before.filter(({ withNextBuild }) => withNextBuild), ...(unsent ? [unsent] : [])]
  return [...sent, ...kept].toSorted((a, b) => a.attempt - b.attempt)
}

export function answersToPass(answers: readonly WorkAnswer[]): WorkAnswer[] {
  const passed: WorkAnswer[] = []
  let left = MOST_CHARS
  for (const { attempt, question, answer, above, withNextBuild } of answers.toReversed()) {
    const said = cut(answer.replace(REPLIED_TO, '').trim(), ANSWER_CHARS)
    if (!said) continue
    const asked = cut(question.trim(), QUESTION_CHARS)
    if (asked.length + said.length > left) break
    left -= asked.length + said.length
    passed.push({ attempt, question: asked, answer: said, ...(above && { above: lastPart(above) }), ...(withNextBuild && { withNextBuild }) })
  }
  return passed.map(({ above, ...item }) => {
    if (!above || above.length > left) return item
    left -= above.length
    return { ...item, above }
  }).toReversed()
}
