import type { ChangedFile, SaidCriterion, SaidPlace, WorkAttempt, WorkSaid } from '../../../../../shared/index.ts'

export const CLAIM: Record<SaidCriterion['claim'], string> = { done: 'Done', not_done: 'Not done', not_sure: 'Not sure' }

export const isNew = ({ evidence, said }: Pick<WorkAttempt, 'evidence' | 'said'>): boolean => !!said || evidence?.touched !== undefined

export const pathsOf = (files: readonly ChangedFile[]): ReadonlySet<string> => new Set(files.flatMap(({ path, from }) => from ? [path, from] : [path]))

export const oldNames = (files: readonly ChangedFile[]): ReadonlyMap<string, string> => new Map(files.flatMap(({ path, from }) => from ? [[path, from] as const] : []))

export const besideFile = ({ path, words = '' }: SaidPlace): string => (words.startsWith(path) ? words.slice(path.length) : words).replace(/^[\s:#>›,]+/, '')

export function unexplained(said: WorkSaid | undefined, files: readonly ChangedFile[]): ReadonlySet<string> {
  if (!said || said.short) return new Set()
  const { criteria, decisions, differs, notRun, missing, alsoFound } = said
  const named = new Set([...criteria.flatMap(one => one.places), ...decisions.flatMap(({ path }) => path ? [path] : [])].map(({ path }) => path))
  const text = [...differs, ...notRun, ...missing, ...alsoFound, ...decisions.flatMap(({ chose, instead, why }) => [chose, instead, why])].join('\n')
  return new Set(files.flatMap(({ path, from }) => named.has(path) || (from && named.has(from)) || text.includes(path) ? [] : [path]))
}
