import type { SourcePick } from '../../../../../shared/index.ts'
import type { Choice } from './target.ts'

const clicks = new Map<string, string>()

export function heardPick(order: string, { account }: Partial<Choice>): void {
  if (account) clicks.set(order, account)
}

export const isClicked = (order: string, { account }: Pick<Choice, 'account'>): boolean => !!account && clicks.get(order) === account

export const sentPick = (source: string, { machine, model }: Pick<Choice, 'machine' | 'model'>, clicked: boolean): SourcePick => ({ source, machine, model, ...(clicked && { chosen: true, pickedAccount: true }) })
