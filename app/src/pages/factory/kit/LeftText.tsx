import { Button, Callout, copyWithToast, toast } from '../../../design-system/index.ts'
import { FACTORY_START } from '../frame/paths.ts'
import { navigate } from '../../../lib/router.ts'
import type { LeftText as Left } from './useEdits.ts'
import './kit.css'
import './leftText.css'

export function LeftText({ id, left }: { id: string; left: Left }) {
  const remove = () => {
    const undo = left.remove()
    toast('Text deleted', { action: 'Undo', onAction: undo })
  }
  return (
    <div className="fac-left">
      <Callout tone="pending" icon="pencil" title={`${id} can’t be opened`}>
        <p>What you typed there wasn’t saved:</p>
        {left.words.split('\n').map((line, i) => <p key={i} dir="auto">{line}</p>)}
        <div className="fac-callout-acts">
          <Button onClick={() => void copyWithToast(left.words)}>Copy text</Button>
          <Button onClick={remove}>Delete text</Button>
        </div>
      </Callout>
      <Button kind="primary" onClick={() => navigate(FACTORY_START)}>Back to the Factory</Button>
    </div>
  )
}
