import type { SpecProposal } from '../../../../../shared/index.ts'
import { RevisionDialog } from '../../workspace/documents/index.ts'
import { reviewApi } from './reviewApi.ts'

const load = (of: string) => async (n: number, signal: AbortSignal) => {
  const { title, body, criteria } = await reviewApi().revision(of, n, { signal })
  return { title, body, criteria }
}

export function ProposalDialog({ proposal, name, at, onClose }: { proposal: SpecProposal; name: string; at: string; onClose: () => void }) {
  const { of, from, title, body, criteria } = proposal
  return <RevisionDialog title={`Your change to ${name}`} revisions={[{ n: from, at, note: 'Used by this attempt' }]} approved={null} now={{ title, body, criteria }} nowName={{ name: 'Your change', note: proposal.state === 'accepted' ? 'Accepted' : 'Not accepted yet' }} load={load(of)} onClose={onClose} />
}
