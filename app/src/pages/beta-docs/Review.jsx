import { Button, LeganLogo, Spinner, Text } from '../../design-system'
import { StaticBlock } from './BlockEditor.jsx'
import { decideAll, decideChange, stopLegan } from './docActions.js'
import { listNumbers } from './docModel.js'

const KIND = { replace: 'Rewrite', insert: 'Addition', remove: 'Removal' }

function Change({ docId, change, original, index, total, showAuthors }) {
  return (
    <div className="bd-change" role="group" aria-label={`Change ${index} of ${total}`}>
      {original && <StaticBlock b={original} className="bd-del" showAuthors={false} />}
      {change.kind !== 'remove' && <StaticBlock b={change.block} className="bd-add" showAuthors={showAuthors} />}
      <div className="bd-change-bar">
        <LeganLogo size={14} />
        <Text variant="caption" tone="muted">{KIND[change.kind]} by Legan</Text>
        <span className="spacer" />
        <Button kind="ghost" size="sm" onClick={() => decideChange(docId, change.id, false)}>Reject</Button>
        <Button size="sm" onClick={() => decideChange(docId, change.id, true)}>Accept</Button>
      </div>
    </div>
  )
}

// The document with Legan's pending changes in place, each with its own Accept and Reject.
export function ReviewBlocks({ doc, showAuthors }) {
  const changes = doc.review.changes
  const numbers = listNumbers(doc.blocks)
  const at = c => changes.indexOf(c) + 1
  const props = c => ({ docId: doc.id, change: c, index: at(c), total: changes.length, showAuthors })
  return (
    <div className="bd-editor is-review">
      {doc.blocks.map((b, i) => {
        const before = changes.filter(c => c.kind === 'insert' && c.before === b.id)
        const after = changes.filter(c => c.kind === 'insert' && c.after === b.id)
        const own = changes.find(c => c.target === b.id)
        return (
          <div key={b.id}>
            {before.map(c => <Change key={c.id} {...props(c)} />)}
            {own ? <Change {...props(own)} original={b} /> : <StaticBlock b={b} number={numbers[i]} showAuthors={showAuthors} />}
            {after.map(c => <Change key={c.id} {...props(c)} />)}
          </div>
        )
      })}
    </div>
  )
}

const scopeLabel = review => review.scope === 'selection' ? 'the selection' : 'the whole document'

// The bar above the document while Legan works or waits for review.
export function ReviewBar({ doc }) {
  const review = doc.review
  if (review.status === 'working') {
    return (
      <div className="bd-bar" role="status">
        <Spinner size="sm" label="Legan is editing" />
        <span className="bd-bar-text">
          <Text weight="medium" tone="heading">Legan is editing {scopeLabel(review)}</Text>
          <Text variant="caption" tone="muted" className="bd-clamp">“{review.prompt}”</Text>
        </span>
        <Button kind="ghost" size="sm" onClick={() => stopLegan(doc.id)}>Stop</Button>
      </div>
    )
  }
  const n = review.changes.length
  return (
    <div className="bd-bar is-review" role="region" aria-label="Legan’s changes">
      <LeganLogo size={18} />
      <span className="bd-bar-text">
        <Text weight="medium" tone="heading">Legan suggested {n} {n === 1 ? 'change' : 'changes'}{review.source ? ` from ${review.source}` : ''}</Text>
        <Text variant="caption" tone="muted" className="bd-clamp">“{review.prompt}”</Text>
      </span>
      <Button kind="ghost" size="sm" onClick={() => decideAll(doc.id, false)}>Reject all</Button>
      <Button kind="primary" size="sm" onClick={() => decideAll(doc.id, true)}>Accept all</Button>
    </div>
  )
}
