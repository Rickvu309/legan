import type { WorkAnswer } from '../../../../shared/index.ts'
import { firstPart } from './firstPart.ts'

const MOST_CHARS = 40_000
const QUESTION_CHARS = 2_000
const ANSWER_CHARS = 10_000

const REPLIED_TO = /^> \*\*[^\n]+\*\*\n(?:>[^\n]*\n)*\n/

const cut = (text: string, most: number): string => (text.length > most ? `${firstPart(text, most).trimEnd()} […]` : text)

export function allAnswers(sent: readonly WorkAnswer[], before: readonly WorkAnswer[], unsent: WorkAnswer | null): WorkAnswer[] {
  const kept = [...before.filter(({ withNextBuild }) => withNextBuild), ...(unsent ? [unsent] : [])]
  return [...sent, ...kept].toSorted((a, b) => a.attempt - b.attempt)
}

export function answersToPass(answers: readonly WorkAnswer[]): WorkAnswer[] {
  const passed: WorkAnswer[] = []
  let left = MOST_CHARS
  for (const { attempt, question, answer, withNextBuild, agent } of answers.toReversed()) {
    const said = cut(answer.replace(REPLIED_TO, '').trim(), ANSWER_CHARS)
    if (!said) continue
    const asked = cut(question.trim(), QUESTION_CHARS)
    left -= asked.length + said.length
    if (left < 0) break
    passed.unshift({ attempt, question: asked, answer: said, ...(withNextBuild && { withNextBuild }), ...(agent && { agent }) })
  }
  return passed
}
