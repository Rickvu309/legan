import type { FactoryComment } from '../../../../../shared/index.ts'

const lastAt = ({ messages, createdAt }: FactoryComment): string => messages.at(-1)?.at ?? createdAt

export const newestOf = (comments: readonly FactoryComment[]): string | null =>
  comments.reduce<FactoryComment | null>((newest, one) => newest && lastAt(newest) >= lastAt(one) ? newest : one, null)?.id ?? null

export const writesIn = (drafts: Readonly<Record<string, string>>, thread: string): boolean =>
  Object.keys(drafts).some(key => key === `factory:reply:${thread}` || key.startsWith(`factory:comment-edit:${thread}:`))
