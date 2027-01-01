import type { AppState } from '../../lib/store.ts'
import type { actions } from '../../shell/actions.ts'

export type Typed = NonNullable<NonNullable<AppState['agentPanel']>['typed']>

type About = { item: boolean; type: string | undefined; quoted: boolean }

const OWN_WORK: readonly (string | undefined)[] = ['compose', 'document', 'project', 'new-project']

export const talkFor = ({ item, type, quoted }: About, conversation: AppState['conversation'], asks: boolean): 'on' | 'asking' | null => {
  if (item || quoted || OWN_WORK.includes(type) || conversation === false) return null
  return conversation ? 'on' : asks ? 'asking' : null
}

export const takesQuote = (open: Pick<NonNullable<AppState['agentPanel']>, 'path' | 'talk'>, path: string): boolean => open.path === path && !open.talk

export function withWords(draft: string | undefined, words: string, place: Pick<Typed, 'from' | 'to'> = { from: words.length, to: words.length }): Typed {
  const before = draft?.trimEnd() ?? ''
  if (!words.trim()) return { text: draft ?? '', from: draft?.length ?? 0, to: draft?.length ?? 0 }
  if (!before || before === words) return { text: words, ...place }
  const start = before.length + 1
  return { text: `${before}\n${words}`, from: start + place.from, to: start + place.to }
}

export function chatPlace(type: string | undefined, path: string, state: AppState, factory: Pick<NonNullable<typeof actions.factoryAgent>, 'place'> | null) {
  return type === 'new-project' ? null : factory?.place(path, state) ?? null
}
