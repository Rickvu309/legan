import { useRef } from 'react'
import type { Doc } from '../../../../../shared/index.ts'
import { ActionMenu, Button, DocumentCard, DocumentCardGrid, EmptyChord } from '../../../design-system/index.ts'
import { DefaultOffer } from '../../../lib/defaultAgent/DefaultOffer.tsx'
import { documentMark } from '../../../lib/documentMark.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { ConnectComputer } from '../../settings/lists.tsx'
import { useDocumentView } from '../documents/index.ts'
import { HomeSection } from './Section.tsx'

const START = 'home:start'

export function useStart() {
  const unused = useStore(s => !s.agentSessions.length && !s.runs?.length)
  const [{ startHidden }, set] = useDocumentView(START, { startHidden: false })
  return { showing: unused && !startHidden, hidden: unused && !!startHidden, hide: () => set({ startHidden: true }), show: () => set({ startHidden: false }) }
}

const DECK = { format: 'PowerPoint, 5 slides', says: 'Open the second kitchen: it pays for itself in about 19 months' }

const firstWords = (doc: Doc): string | undefined => doc.body?.find(block => block.type === 'p')?.text

function SampleCard({ doc }: { doc: Doc }) {
  const deck = doc.kind === 'deck'
  return <DocumentCard className="pinned-card" href={hrefTo('/document/' + doc.id)} title={doc.title} icon={documentMark(doc)} badge="Sample" lines={3}
    subtitle={deck ? DECK.format : 'Word, 1 page'} preview={deck ? DECK.says : firstWords(doc)} />
}

export function Start({ onHide }: { onHide: () => void }) {
  const heading = useRef<HTMLButtonElement>(null)
  const documents = useStore(s => s.documents)
  const samples = documents.filter(doc => doc.sample).toSorted((a, b) => Number(a.kind === 'deck') - Number(b.kind === 'deck'))
  return (
    <HomeSection title="Get started" headingRef={heading} actions={<ActionMenu label="Open menu" size="md" align="end" width={180} items={[{ id: 'hide', label: 'Hide section', icon: 'homeHide', onSelect: onHide }]} />}>
      {!!samples.length && (
        <div className="home-start-part">
          <h3>See what Legan makes</h3>
          <p>Open or download these samples now. They need no computer.</p>
          <DocumentCardGrid plain label="Samples" className="home-pins">{samples.map(doc => <SampleCard key={doc.id} doc={doc} />)}</DocumentCardGrid>
        </div>
      )}
      <ConnectComputer>{(connected, computer) => <>
        <div className="home-start-part home-start-computer">
          <h3>{connected ? 'Your computer' : 'Connect your computer'}</h3>
          {computer}
          <DefaultOffer focusAfter={heading} />
        </div>
        {connected && (
          <div className="home-start-part">
            <h3>Put Legan to work</h3>
            <p>Create an issue, choose a tool and attach your files.</p>
            <Button kind="primary" onClick={() => actions.newIssue?.()}>New issue<EmptyChord keys={['C']} /></Button>
          </div>
        )}
      </>}</ConnectComputer>
    </HomeSection>
  )
}
