import { isDeepStrictEqual } from 'node:util'
import type { AgentStep, TextAuthor } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Actor } from './actor.ts'
import type { SpecText } from './suggestions.ts'

type Data = Readonly<Record<string, unknown>>

export const stepOf = (records: Pick<WorkspaceHandle, 'signatureOf'>, { person, agent }: Actor): AgentStep | undefined =>
  ({ by: person, agent: agent ?? { id: "page", name: "Page" } })

export const storedJson = (value: object | undefined): string | null => (value ? JSON.stringify(value) : null)

export const versionTextOf = (data: Partial<SpecText>): SpecText => ({
  title: typeof data.title === 'string' ? data.title : '',
  body: data.body ?? [],
  criteria: data.criteria ?? [],
})

export function editedSince(before: Data | null, next: Data): { textBy?: TextAuthor } {
  const textBy = next['textBy'] as TextAuthor | undefined
  if (!textBy || textBy.edited || !before || isDeepStrictEqual(versionTextOf(before), versionTextOf(next))) return {}
  return { textBy: { ...textBy, edited: true } }
}
