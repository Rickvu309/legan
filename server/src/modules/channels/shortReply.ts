import type { Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Channels, Standard } from './channel.ts'
import type { InboundClaim } from './queue.ts'

export type Settled = { is: 'thanks' } | { is: 'how_far'; run: string | null }

const UNDER_WAY = new Set(['queued', 'running', 'stopping'])

export function createShortReplies({ conversation, channels, work }: { conversation: Pick<BotHandle, 'shortReply'>; channels: Channels; work: Pick<RunsHandle, 'latestForIssue'> }) {
  function meantBy(claim: InboundClaim, m: Standard<unknown>): ReturnType<BotHandle['shortReply']> {
    const { adapter } = channels.of(claim.channel)
    if (claim.kind === 'step' || claim.album.length || m.attachments.length || m.tooLarge || (adapter.chats && m.origin !== 'own')) return null
    if (!conversation.shortReply(m.text.split('\n').find(line => line.trim()) ?? '')) return null
    return conversation.shortReply(adapter.ownWords(claim.payload))
  }

  async function settle(tx: Tx, claim: InboundClaim, m: Standard<unknown>, itemId: string): Promise<Settled | null> {
    const meant = meantBy(claim, m)
    if (meant !== 'thanks' && meant !== 'how_far') return null
    const { rows: [own] } = await tx.query<{ begun: boolean }>('select run_id is not null or waits_for is not null as begun from channels_inbound where id = $1', [claim.id])
    if (own?.begun) return null
    const latest = await work.latestForIssue(claim.accountId, itemId, { tx })
    if (latest?.state === 'waiting_input') return null
    if (meant === 'thanks') return { is: 'thanks' }
    if (UNDER_WAY.has(String(latest?.state))) return { is: 'how_far', run: latest?.runId ?? null }
    const { rowCount } = await tx.query("select 1 from channels_inbound where account_id = $1 and waits_for = $2 and not wordless and status <> 'failed' limit 1", [claim.accountId, itemId])
    return rowCount ? { is: 'how_far', run: null } : null
  }

  return { meantBy, settle }
}
