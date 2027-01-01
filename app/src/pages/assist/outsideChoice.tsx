import type { WorkKind } from '../../../../shared/index.ts'
import { Text, breakable } from '../../design-system/index.ts'
import { useAccounts } from '../../lib/accounts/accounts.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { useStore } from '../../lib/store.ts'
import { byHand, type Touched } from './pick.ts'
import { placeLine } from './placeLine.ts'
import { outsideWork, type placeFor } from './work/sendReason.ts'

type Picked = Touched & { source: string }
type Take = (pick: Picked) => void

export function useOutsideChoice(reason: string | null | undefined, kind: WorkKind = 'chat', previous?: string | null) {
  const listed = useAccounts()
  const usual = useStore(s => kind === 'delivery' || kind === 'checks' ? null : s.computer?.routes?.[kind]?.source)
  const action = outsideWork(reason, listed, kind, previous, usual)
  const account = action?.account
  const choose = (take: Take) => {
    if (account) beforePick(account.hub, () => take({ agent: account.agent, source: account.source, model: null, ...byHand(account.agent) }), account)
  }
  const outside = action && { ...action, choose }
  return { listed, outside }
}

export function OutsidePlace({ place }: { place: ReturnType<typeof placeFor> }) {
  if (!place) return null
  const { label, description } = placeLine(place)
  return <Text variant="caption" tone="muted">{breakable(label)}{description && <> <span>{breakable(description)}</span></>}</Text>
}
