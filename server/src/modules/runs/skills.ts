import type { RunSpec } from '../machines/index.ts'
import { typedIn } from './ownWords.ts'
import type { RunRow } from './store.ts'

const NAMED = /\$([\w:-]+)/g
const SKIPPED = new Set(['PATH', 'HOME', 'USER', 'SHELL', 'PWD', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'TERM', 'XDG_CONFIG_HOME'])
const MOST_SAID = 20
const LONGEST = 200

export const skillNamesIn = (text: string): string[] => [...text.matchAll(NAMED)].map(([, name = '']) => name).filter(name => !SKIPPED.has(name.toUpperCase()))

function onlyTheirs(prompt: string, message: string, typed: readonly string[]): boolean {
  if (!prompt.includes(message.trim())) return false
  const left = new Map<string, number>()
  for (const name of typed) left.set(name, (left.get(name) ?? 0) + 1)
  return skillNamesIn(prompt).every(name => {
    const more = left.get(name) ?? 0
    left.set(name, more - 1)
    return more > 0
  })
}

export function skillsFor(row: Pick<RunRow, 'ask' | 'work' | 'mode' | 'factory' | 'written_by' | 'message'>, prompt: string, later: readonly string[] = []): Pick<RunSpec, 'noSkills'> {
  if (row.work) return { noSkills: [] }
  const own = !row.ask && !row.written_by
  const typed = own ? [row.message, ...later].flatMap(text => skillNamesIn(typedIn(text))) : []
  if (own && row.mode === 'work' && !row.factory && onlyTheirs(prompt, row.message, typed)) return { noSkills: false }
  return { noSkills: [...new Set(typed)].filter(name => name.length <= LONGEST).slice(0, MOST_SAID) }
}
