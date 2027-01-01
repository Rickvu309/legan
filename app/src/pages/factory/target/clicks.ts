import type { SourcePick } from '../../../../../shared/index.ts'
import { pickOf, type Clicked } from '../../../lib/order/order.ts'
import type { Choice, TargetState } from './target.ts'

const clicks = new Map<string, Clicked>()

export const sourceOf = ({ account }: Pick<TargetState, 'account'>, choice: Pick<Choice, 'account'>): string | null => account?.account.source ?? choice.account

export function heardPick(order: string, source: string | null): void {
  if (source) clicks.set(order, { source })
}

export const clickOn = (order: string): Clicked | null => clicks.get(order) ?? null

export function sentPick(source: string, { machine, model }: Pick<Choice, 'machine' | 'model'>, clicked: Clicked | null, isUsual = false): SourcePick {
  const pick = pickOf({ source }, clicked)
  return { ...pick, machine, model, ...(model && isUsual && { usualModel: true as const }), ...(pick.pickedAccount && { chosen: true }) }
}
